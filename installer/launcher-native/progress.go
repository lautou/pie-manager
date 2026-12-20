// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// stepKey names one phase of startupSequence. The loading screen shows its label, its position
// in the plan ("Step 3 of 9") and how long it has been running, so a slow step (staging the
// bundled files while Windows Defender scans them, a cold Python start before the migrations)
// never looks like a frozen window.
type stepKey string

const (
	stepDataDirs        stepKey = "data-dirs"
	stepPreviousSession stepKey = "previous-session"
	stepStageFiles      stepKey = "stage-files"
	stepPgCompat        stepKey = "pg-compat"
	stepInitDB          stepKey = "initdb"
	stepStartDB         stepKey = "start-db"
	stepCreateDB        stepKey = "create-db"
	stepMigrations      stepKey = "migrations"
	stepBackend         stepKey = "backend"
	stepWorker          stepKey = "worker"
)

var stepLabels = map[stepKey]string{
	stepDataDirs:        "Preparing data directories…",
	stepPreviousSession: "Checking for a previous session…",
	stepStageFiles:      "Preparing application files…",
	stepPgCompat:        "Checking database compatibility…",
	stepInitDB:          "Setting up local database (first run)…",
	stepStartDB:         "Starting local database…",
	stepCreateDB:        "Preparing application database…",
	stepMigrations:      "Updating local database…",
	stepBackend:         "Starting backend service…",
	stepWorker:          "Starting background worker…",
}

// plannedSteps lists the steps startupSequence runs, in order. A first run adds initdb. The
// application database step runs on every launch: a first launch interrupted after initdb must
// still get its database on the next one (pgCluster.ensureAppDatabase).
func plannedSteps(firstRun bool) []stepKey {
	steps := []stepKey{stepDataDirs, stepPreviousSession, stepStageFiles, stepPgCompat}
	if firstRun {
		steps = append(steps, stepInitDB)
	}
	return append(steps, stepStartDB, stepCreateDB, stepMigrations, stepBackend, stepWorker)
}

// detailInterval throttles detail updates: a copy reports every file and a process every log
// line, far more often than anyone can read, and each update is a WebView2 script call.
const detailInterval = 150 * time.Millisecond

// stepTiming records how long one step took, for the startup timings log.
type stepTiming struct {
	Label    string
	Duration time.Duration
}

// startupProgress turns startupSequence's steps and details into calls to the loading screen's
// pieProgress script (main.go's loadingHTMLTpl), and records each step's duration. Safe for
// concurrent use: details come from the goroutines copying a child process's output. Every
// call after finish is ignored, since by then the window shows the app, not the loading screen.
type startupProgress struct {
	mu         sync.Mutex
	eval       func(js string)
	now        func() time.Time
	plan       []stepKey
	current    int
	stepStart  time.Time
	lastDetail time.Time
	timings    []stepTiming
	finished   bool
}

func newStartupProgress(eval func(js string), now func() time.Time, plan []stepKey) *startupProgress {
	return &startupProgress{eval: eval, now: now, plan: plan, current: -1}
}

// setPlan replaces the plan once first-run detection knows the real one, and shows the current
// step again with the new total.
func (p *startupProgress) setPlan(plan []stepKey) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.finished {
		return
	}
	key := p.currentKey()
	p.plan = plan
	if key != "" {
		p.current = p.indexOf(key)
		p.showStep()
	}
}

// begin closes the running step's timing and shows key as the current step. A key missing from
// the plan is appended to it, so the counter never reads "Step 10 of 9".
func (p *startupProgress) begin(key stepKey) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.finished {
		return
	}
	p.closeStep()
	p.current = p.indexOf(key)
	p.stepStart = p.now()
	p.lastDetail = time.Time{}
	p.showStep()
}

// detail shows a line under the current step (files copied, a process's last log line), at
// most once per detailInterval.
func (p *startupProgress) detail(text string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.finished || p.current < 0 {
		return
	}
	now := p.now()
	if now.Sub(p.lastDetail) < detailInterval {
		return
	}
	p.lastDetail = now
	p.eval("window.pieProgress && window.pieProgress.detail(" + jsString(text) + ")")
}

// fileProgress reports a copy's progress as a detail line.
func (p *startupProgress) fileProgress(done, total int) {
	p.detail(fmt.Sprintf("%d / %d files", done, total))
}

// finish closes the running step and returns every step's timing. Later calls do nothing.
func (p *startupProgress) finish() []stepTiming {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.finished {
		p.closeStep()
		p.finished = true
	}
	return p.timings
}

func (p *startupProgress) currentKey() stepKey {
	if p.current < 0 {
		return ""
	}
	return p.plan[p.current]
}

func (p *startupProgress) indexOf(key stepKey) int {
	for i, k := range p.plan {
		if k == key {
			return i
		}
	}
	p.plan = append(p.plan, key)
	return len(p.plan) - 1
}

func (p *startupProgress) closeStep() {
	if key := p.currentKey(); key != "" {
		p.timings = append(p.timings, stepTiming{Label: stepLabels[key], Duration: p.now().Sub(p.stepStart)})
	}
}

func (p *startupProgress) showStep() {
	p.eval(fmt.Sprintf("window.pieProgress && window.pieProgress.step(%d, %d, %s, %d)",
		p.current+1, len(p.plan), jsString(stepLabels[p.currentKey()]), p.stepStart.UnixMilli()))
}

// jsString quotes s as a JavaScript string literal. JSON is a subset of JavaScript and
// json.Marshal escapes "<", ">" and "&", so a log line can never close the script.
func jsString(s string) string {
	b, _ := json.Marshal(s) // a string always marshals
	return string(b)
}

// lineWriter passes everything through to w and calls onLine with each complete, non-blank
// line, trimmed. It lets a child process's log file also feed the loading screen. exec.Cmd
// never calls Write concurrently when Stdout and Stderr are the same writer.
type lineWriter struct {
	w       io.Writer
	onLine  func(string)
	partial []byte
}

func newLineWriter(w io.Writer, onLine func(string)) io.Writer {
	if onLine == nil {
		return w
	}
	return &lineWriter{w: w, onLine: onLine}
}

func (l *lineWriter) Write(b []byte) (int, error) {
	n, err := l.w.Write(b)
	l.partial = append(l.partial, b[:n]...)
	for {
		i := bytes.IndexByte(l.partial, '\n')
		if i < 0 {
			break
		}
		if line := strings.TrimSpace(string(l.partial[:i])); line != "" {
			l.onLine(line)
		}
		l.partial = l.partial[i+1:]
	}
	return n, err
}

// lastLogLine returns the last non-blank line of the file at path, trimmed, or "" when the file
// is missing or empty. Reads the whole file: it follows backend.log, recreated on every launch
// and still small while the backend starts.
func lastLogLine(path string) string {
	data, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	lines := strings.Split(string(data), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if line := strings.TrimSpace(lines[i]); line != "" {
			return line
		}
	}
	return ""
}

// followLogFile calls onLine with the log file's last line whenever it changes, checking every
// interval, until stop is closed. It follows a long-lived process (the backend) through its log
// file rather than a pipe on its output, so the process never depends on the launcher to write.
func followLogFile(path string, interval time.Duration, stop <-chan struct{}, onLine func(string)) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	last := ""
	for {
		select {
		case <-stop:
			return
		case <-ticker.C:
			if line := lastLogLine(path); line != "" && line != last {
				last = line
				onLine(line)
			}
		}
	}
}

// maxTimingsLines caps startup-timings.log: enough launches to compare, never an ever-growing
// file.
const maxTimingsLines = 100

func startupTimingsLogPath(home string) string {
	return filepath.Join(logDir(home), "startup-timings.log")
}

// formatTimings renders one launch as a single log line: when, which version, the total, then
// each step.
func formatTimings(version string, at time.Time, timings []stepTiming) string {
	var total time.Duration
	parts := make([]string, 0, len(timings))
	for _, t := range timings {
		total += t.Duration
		parts = append(parts, fmt.Sprintf("%s %.1fs", strings.TrimSuffix(t.Label, "…"), t.Duration.Seconds()))
	}
	return fmt.Sprintf("%s v%s total %.1fs | %s",
		at.Format(time.RFC3339), version, total.Seconds(), strings.Join(parts, " | "))
}

// appendTimingsLine appends line to path, keeping only the last maxLines lines.
func appendTimingsLine(path, line string, maxLines int) error {
	existing, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	lines := strings.Split(strings.TrimRight(string(existing), "\n"), "\n")
	if lines[0] == "" {
		lines = nil
	}
	lines = append(lines, line)
	if len(lines) > maxLines {
		lines = lines[len(lines)-maxLines:]
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, []byte(strings.Join(lines, "\n")+"\n"), 0o644)
}
