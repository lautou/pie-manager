// SPDX-License-Identifier: AGPL-3.0-or-later

// Progress of `pie-manager start`, shown in the terminal and in the Linux window.

package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// startupStatusFile is where `pie-manager start` writes its current step. wrapper.py reads it
// while the backend isn't answering yet and shows it on its loading screen: step, position, a
// running timer and a detail line (the backend's last log line). Removed once the start is over.
const startupStatusFile = "startup-status.json"

func startupStatusPath(target string) string { return filepath.Join(target, startupStatusFile) }

// startupStatusJSON is the file's content. wrapper.py reads these exact keys.
type startupStatusJSON struct {
	Index       int    `json:"index"`
	Total       int    `json:"total"`
	Label       string `json:"label"`
	Detail      string `json:"detail"`
	StartedAtMs int64  `json:"started_at_ms"`
}

// startupStatus walks through the start's steps: it prints each one in the terminal and keeps
// the status file current. Writing the file is best effort: a failure costs the window its
// progress display, never the start itself.
type startupStatus struct {
	path    string
	steps   []string
	out     io.Writer
	now     func() time.Time
	started time.Time
	state   startupStatusJSON
}

func newStartupStatus(path string, steps []string, out io.Writer, now func() time.Time) *startupStatus {
	return &startupStatus{
		path: path, steps: steps, out: out, now: now, started: now(),
		state: startupStatusJSON{Total: len(steps)},
	}
}

// next starts the next step of the list. Never called more times than there are steps.
func (s *startupStatus) next() {
	s.state.Index++
	s.state.Label = s.steps[s.state.Index-1]
	s.state.Detail = ""
	s.state.StartedAtMs = s.now().UnixMilli()
	fmt.Fprintf(s.out, "[%d/%d] %s\n", s.state.Index, s.state.Total, s.state.Label)
	s.write()
}

// detail shows a line under the current step, when it changed.
func (s *startupStatus) detail(text string) {
	if text == "" || text == s.state.Detail {
		return
	}
	s.state.Detail = text
	fmt.Fprintf(s.out, "      %s\n", text)
	s.write()
}

// finish removes the status file and returns how long the whole start took.
func (s *startupStatus) finish() time.Duration {
	_ = os.Remove(s.path)
	return s.now().Sub(s.started)
}

// write replaces the file through a rename, so the window never reads half a file.
func (s *startupStatus) write() {
	data, _ := json.Marshal(s.state) // plain strings and ints always marshal
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return
	}
	_ = os.Rename(tmp, s.path)
}

// lastNonBlankLine returns the last non-blank line of text, trimmed, or "".
func lastNonBlankLine(text string) string {
	lines := strings.Split(text, "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if line := strings.TrimSpace(lines[i]); line != "" {
			return line
		}
	}
	return ""
}

// firstNonBlankLine returns the first non-blank line of text, trimmed, or "".
func firstNonBlankLine(text string) string {
	for _, line := range strings.Split(text, "\n") {
		if line = strings.TrimSpace(line); line != "" {
			return line
		}
	}
	return ""
}
