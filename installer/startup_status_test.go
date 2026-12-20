//go:build linux

// SPDX-License-Identifier: AGPL-3.0-or-later

// Tests of startup_status.go.

package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func readStatusFile(t *testing.T, path string) startupStatusJSON {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("reading the status file: %v", err)
	}
	var got startupStatusJSON
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatalf("status file is not valid JSON: %v", err)
	}
	return got
}

func TestStartupStatus_WritesEachStepAndDetailThenRemovesTheFile(t *testing.T) {
	path := startupStatusPath(t.TempDir())
	clock := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	var out bytes.Buffer
	s := newStartupStatus(path, []string{"Starting Podman…", "Starting containers…"}, &out, func() time.Time { return clock })

	s.next()
	if got, want := readStatusFile(t, path), (startupStatusJSON{
		Index: 1, Total: 2, Label: "Starting Podman…", StartedAtMs: clock.UnixMilli(),
	}); got != want {
		t.Errorf("after the first step: %+v, want %+v", got, want)
	}

	clock = clock.Add(3 * time.Second)
	s.next()
	s.detail("INFO  [alembic] Running upgrade a -> b")
	s.detail("INFO  [alembic] Running upgrade a -> b") // unchanged: not printed again
	s.detail("")                                       // nothing to show: ignored
	if got := readStatusFile(t, path); got.Index != 2 || got.Detail != "INFO  [alembic] Running upgrade a -> b" ||
		got.StartedAtMs != clock.UnixMilli() {
		t.Errorf("after the second step and its detail: %+v", got)
	}

	clock = clock.Add(2 * time.Second)
	if elapsed := s.finish(); elapsed != 5*time.Second {
		t.Errorf("finish = %v, want 5s", elapsed)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Errorf("expected the status file to be removed, stat error = %v", err)
	}

	want := "[1/2] Starting Podman…\n[2/2] Starting containers…\n      INFO  [alembic] Running upgrade a -> b\n"
	if out.String() != want {
		t.Errorf("terminal output =\n%q, want\n%q", out.String(), want)
	}
}

func TestStartupStatus_NextClearsThePreviousDetail(t *testing.T) {
	path := startupStatusPath(t.TempDir())
	s := newStartupStatus(path, []string{"a", "b"}, &bytes.Buffer{}, time.Now)
	s.next()
	s.detail("Pulling image")
	s.next()
	if got := readStatusFile(t, path); got.Detail != "" {
		t.Errorf("detail after a new step = %q, want empty", got.Detail)
	}
}

func TestStartupStatus_AnUnwritableDirectoryNeverFailsTheStart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "missing-dir", startupStatusFile)
	var out bytes.Buffer
	s := newStartupStatus(path, []string{"a"}, &out, time.Now)

	s.next()
	s.finish()

	if out.String() != "[1/1] a\n" {
		t.Errorf("terminal output = %q", out.String())
	}
}

func TestLastNonBlankLine(t *testing.T) {
	for text, want := range map[string]string{
		"":                       "",
		"\n  \n":                 "",
		"one\n  two  \n\n":       "two",
		"backend_1 | INFO: done": "backend_1 | INFO: done",
	} {
		if got := lastNonBlankLine(text); got != want {
			t.Errorf("lastNonBlankLine(%q) = %q, want %q", text, got, want)
		}
	}
}

// TestFirstNonBlankLine: `xdotool search` prints one window id per line, and windowactivate
// takes a single one.
func TestFirstNonBlankLine(t *testing.T) {
	for text, want := range map[string]string{
		"":                   "",
		"\n  \n":             "",
		"\n 41943041 \n52\n": "41943041",
		"41943041":           "41943041",
	} {
		if got := firstNonBlankLine(text); got != want {
			t.Errorf("firstNonBlankLine(%q) = %q, want %q", text, got, want)
		}
	}
}
