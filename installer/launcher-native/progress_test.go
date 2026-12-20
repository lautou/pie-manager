// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeClock is a settable clock for startupProgress.
type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time          { return c.t }
func (c *fakeClock) advance(d time.Duration) { c.t = c.t.Add(d) }

// newTestProgress returns a startupProgress recording every script it would run.
func newTestProgress(plan []stepKey) (*startupProgress, *fakeClock, *[]string) {
	clock := &fakeClock{t: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)}
	var scripts []string
	p := newStartupProgress(func(js string) { scripts = append(scripts, js) }, clock.now, plan)
	return p, clock, &scripts
}

func TestPlannedSteps(t *testing.T) {
	regular := []stepKey{stepDataDirs, stepPreviousSession, stepStageFiles, stepPgCompat,
		stepStartDB, stepCreateDB, stepMigrations, stepBackend, stepWorker}
	if got := plannedSteps(false); !reflect.DeepEqual(got, regular) {
		t.Errorf("plannedSteps(false) = %v, want %v", got, regular)
	}
	firstRun := []stepKey{stepDataDirs, stepPreviousSession, stepStageFiles, stepPgCompat,
		stepInitDB, stepStartDB, stepCreateDB, stepMigrations, stepBackend, stepWorker}
	if got := plannedSteps(true); !reflect.DeepEqual(got, firstRun) {
		t.Errorf("plannedSteps(true) = %v, want %v", got, firstRun)
	}
	for _, key := range firstRun {
		if stepLabels[key] == "" {
			t.Errorf("step %q has no label", key)
		}
	}
}

func TestStartupProgress_BeginShowsStepPositionLabelAndStart(t *testing.T) {
	p, clock, scripts := newTestProgress(plannedSteps(false))

	p.begin(stepStageFiles)

	want := `window.pieProgress && window.pieProgress.step(3, 9, "Preparing application files…", ` +
		strconv.FormatInt(clock.t.UnixMilli(), 10) + `)`
	if len(*scripts) != 1 || (*scripts)[0] != want {
		t.Errorf("scripts = %q, want [%q]", *scripts, want)
	}
}

func TestStartupProgress_BeginAppendsAStepMissingFromThePlan(t *testing.T) {
	p, _, scripts := newTestProgress([]stepKey{stepDataDirs})

	p.begin(stepWorker)

	if !strings.Contains((*scripts)[0], "step(2, 2, ") {
		t.Errorf("expected the unplanned step to show as 2 of 2, got %q", (*scripts)[0])
	}
}

func TestStartupProgress_RecordsEachStepDuration(t *testing.T) {
	p, clock, _ := newTestProgress(plannedSteps(false))

	p.begin(stepDataDirs)
	clock.advance(2 * time.Second)
	p.begin(stepStageFiles)
	clock.advance(90 * time.Second)
	timings := p.finish()

	want := []stepTiming{
		{Label: stepLabels[stepDataDirs], Duration: 2 * time.Second},
		{Label: stepLabels[stepStageFiles], Duration: 90 * time.Second},
	}
	if !reflect.DeepEqual(timings, want) {
		t.Errorf("timings = %v, want %v", timings, want)
	}
	clock.advance(time.Minute)
	if again := p.finish(); !reflect.DeepEqual(again, want) {
		t.Errorf("a second finish changed the timings: %v", again)
	}
}

func TestStartupProgress_DetailIsThrottledAndResetByANewStep(t *testing.T) {
	p, clock, scripts := newTestProgress(plannedSteps(false))

	p.detail("before any step")
	p.begin(stepStageFiles)
	p.detail("1 / 10 files")
	clock.advance(detailInterval / 2)
	p.detail("2 / 10 files") // too soon: dropped
	clock.advance(detailInterval / 2)
	p.detail("3 / 10 files")
	p.begin(stepPgCompat)
	p.detail("Upgrading") // a new step shows its first detail at once

	var details []string
	for _, js := range (*scripts)[1:] {
		if strings.Contains(js, ".detail(") {
			details = append(details, js)
		}
	}
	want := []string{
		`window.pieProgress && window.pieProgress.detail("1 / 10 files")`,
		`window.pieProgress && window.pieProgress.detail("3 / 10 files")`,
		`window.pieProgress && window.pieProgress.detail("Upgrading")`,
	}
	if !reflect.DeepEqual(details, want) {
		t.Errorf("details = %q, want %q", details, want)
	}
}

func TestStartupProgress_FileProgress(t *testing.T) {
	p, _, scripts := newTestProgress(plannedSteps(false))
	p.begin(stepStageFiles)

	p.fileProgress(42, 1234)

	if got := (*scripts)[1]; !strings.Contains(got, `detail("42 / 1234 files")`) {
		t.Errorf("fileProgress script = %q", got)
	}
}

func TestStartupProgress_SetPlanShowsTheCurrentStepWithTheNewTotal(t *testing.T) {
	p, _, scripts := newTestProgress(plannedSteps(false))

	p.setPlan(plannedSteps(true)) // no step yet: nothing to show
	if len(*scripts) != 0 {
		t.Fatalf("setPlan before any step ran a script: %q", *scripts)
	}

	p.setPlan(plannedSteps(false))
	p.begin(stepPgCompat)
	p.setPlan(plannedSteps(true))

	if got := (*scripts)[1]; !strings.Contains(got, "step(4, 10, ") {
		t.Errorf("expected step 4 of 10 after the first-run plan, got %q", got)
	}
}

func TestStartupProgress_IgnoresEverythingAfterFinish(t *testing.T) {
	p, _, scripts := newTestProgress(plannedSteps(false))
	p.begin(stepDataDirs)
	p.finish()
	before := len(*scripts)

	p.begin(stepWorker)
	p.detail("late log line")
	p.setPlan(plannedSteps(true))

	if len(*scripts) != before {
		t.Errorf("scripts ran after finish: %q", (*scripts)[before:])
	}
	if timings := p.finish(); len(timings) != 1 {
		t.Errorf("timings changed after finish: %v", timings)
	}
}

func TestStartupProgress_SafeForConcurrentDetails(t *testing.T) {
	var mu sync.Mutex
	count := 0
	p := newStartupProgress(func(string) { mu.Lock(); count++; mu.Unlock() }, time.Now, plannedSteps(false))
	p.begin(stepMigrations)

	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 50 {
				p.detail("line")
			}
		}()
	}
	wg.Wait()
	if count < 1 {
		t.Error("expected at least the step script")
	}
}

func TestJSString_EscapesQuotesAndScriptTags(t *testing.T) {
	got := jsString(`a "quoted" </script> & line`)
	want := `"a \"quoted\" \u003c/script\u003e \u0026 line"`
	if got != want {
		t.Errorf("jsString = %s, want %s", got, want)
	}
}

func TestLineWriter_SplitsLinesAcrossWritesAndKeepsTheLog(t *testing.T) {
	var log bytes.Buffer
	var lines []string
	w := newLineWriter(&log, func(l string) { lines = append(lines, l) })

	for _, chunk := range []string{"INFO  first", " line\n\n  ", "second\r\nthird (no newline yet)"} {
		if _, err := w.Write([]byte(chunk)); err != nil {
			t.Fatal(err)
		}
	}

	if want := []string{"INFO  first line", "second"}; !reflect.DeepEqual(lines, want) {
		t.Errorf("lines = %q, want %q", lines, want)
	}
	if want := "INFO  first line\n\n  second\r\nthird (no newline yet)"; log.String() != want {
		t.Errorf("log = %q, want %q", log.String(), want)
	}
}

func TestLineWriter_WithoutCallbackIsTheWriterItself(t *testing.T) {
	var log bytes.Buffer
	if w := newLineWriter(&log, nil); w != &log {
		t.Errorf("newLineWriter(w, nil) = %v, want w itself", w)
	}
}

// failingWriter accepts the first n bytes, then fails.
type failingWriter struct{ n int }

func (f failingWriter) Write(b []byte) (int, error) {
	return min(f.n, len(b)), errors.New("disk full")
}

func TestLineWriter_PassesThroughAPartialWriteAndItsError(t *testing.T) {
	var lines []string
	w := newLineWriter(failingWriter{n: 4}, func(l string) { lines = append(lines, l) })

	n, err := w.Write([]byte("ab\ncd\n"))

	if n != 4 || err == nil {
		t.Errorf("Write = %d, %v; want 4 and the writer's error", n, err)
	}
	if want := []string{"ab"}; !reflect.DeepEqual(lines, want) {
		t.Errorf("lines = %q, want only the line actually written %q", lines, want)
	}
}

func TestLastLogLine(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "backend.log")

	if got := lastLogLine(path); got != "" {
		t.Errorf("missing file: %q, want empty", got)
	}
	writeTestFile(t, path, "")
	if got := lastLogLine(path); got != "" {
		t.Errorf("empty file: %q, want empty", got)
	}
	writeTestFile(t, path, "INFO: Started server process\n  INFO: Waiting for application startup.  \n\n")
	if got := lastLogLine(path); got != "INFO: Waiting for application startup." {
		t.Errorf("lastLogLine = %q", got)
	}
}

func TestFollowLogFile_ReportsEachNewLastLineUntilStopped(t *testing.T) {
	path := filepath.Join(t.TempDir(), "backend.log")
	lines := make(chan string, 10)
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		followLogFile(path, 5*time.Millisecond, stop, func(l string) { lines <- l })
		close(done)
	}()

	writeTestFile(t, path, "first\n")
	if got := <-lines; got != "first" {
		t.Errorf("first line = %q", got)
	}
	writeTestFile(t, path, "first\nsecond\n")
	if got := <-lines; got != "second" {
		t.Errorf("second line = %q", got)
	}
	close(stop)
	<-done
	select {
	case extra := <-lines:
		t.Errorf("an unchanged last line was reported again: %q", extra)
	default:
	}
}

func TestFormatTimings(t *testing.T) {
	at := time.Date(2026, 12, 19, 18, 30, 0, 0, time.UTC)
	got := formatTimings("1.10.2", at, []stepTiming{
		{Label: stepLabels[stepStageFiles], Duration: 118400 * time.Millisecond},
		{Label: stepLabels[stepMigrations], Duration: 61 * time.Second},
	})
	want := "2026-12-19T18:30:00Z v1.10.2 total 179.4s | Preparing application files 118.4s | Updating local database 61.0s"
	if got != want {
		t.Errorf("formatTimings =\n%q, want\n%q", got, want)
	}
}

func TestAppendTimingsLine_CreatesAppendsAndKeepsTheLastLines(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs", "startup-timings.log")

	for _, line := range []string{"one", "two", "three"} {
		if err := appendTimingsLine(path, line, 2); err != nil {
			t.Fatal(err)
		}
	}

	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "two\nthree\n" {
		t.Errorf("log = %q, want the last two lines", string(got))
	}
}

func TestAppendTimingsLine_Errors(t *testing.T) {
	dir := t.TempDir()
	// The path is a directory: reading it fails with something other than "not exist".
	if err := appendTimingsLine(dir, "line", 2); err == nil {
		t.Error("expected an error when the log path is a directory")
	}

	// A read-only parent: the log directory can't be created.
	readOnly := filepath.Join(dir, "read-only")
	if err := os.MkdirAll(readOnly, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(readOnly, 0o755) })
	if err := appendTimingsLine(filepath.Join(readOnly, "logs", "startup-timings.log"), "line", 2); err == nil {
		t.Error("expected an error when the log directory can't be created")
	}

	// A read-only log file: it reads, but can't be rewritten.
	logFile := filepath.Join(dir, "startup-timings.log")
	writeTestFile(t, logFile, "old\n")
	if err := os.Chmod(logFile, 0o444); err != nil {
		t.Fatal(err)
	}
	if err := appendTimingsLine(logFile, "line", 2); err == nil {
		t.Error("expected an error when the log file can't be written")
	}
}

func TestStartupTimingsLogPath(t *testing.T) {
	if got, want := startupTimingsLogPath("/home/u"), filepath.Join(logDir("/home/u"), "startup-timings.log"); got != want {
		t.Errorf("startupTimingsLogPath = %q, want %q", got, want)
	}
}
