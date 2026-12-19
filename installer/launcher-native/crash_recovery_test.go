// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestReadPidFromFile(t *testing.T) {
	cases := []struct {
		name    string
		content *string
		wantPid int
		wantOK  bool
	}{
		{"missing file", nil, 0, false},
		{"postmaster.pid layout", ptr("12345\n/some/pgdata\n5432\n"), 12345, true},
		{"malformed first line", ptr("not-a-pid\n"), 0, false},
		{"empty file", ptr(""), 0, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "postmaster.pid")
			if c.content != nil {
				if err := os.WriteFile(path, []byte(*c.content), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			pid, ok := readPidFromFile(path)
			if pid != c.wantPid || ok != c.wantOK {
				t.Errorf("readPidFromFile() = (%d, %v), want (%d, %v)", pid, ok, c.wantPid, c.wantOK)
			}
		})
	}
}

func ptr(s string) *string { return &s }

func TestWritePidRecord_RoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "backend.pid")

	if err := writePidRecord(path, 4242, 123456789); err != nil {
		t.Fatalf("writePidRecord failed: %v", err)
	}

	pid, startTime, ok := readPidRecord(path)
	if !ok {
		t.Fatal("expected ok=true reading back a record writePidRecord just wrote")
	}
	if pid != 4242 {
		t.Errorf("pid = %d, want 4242", pid)
	}
	if startTime != 123456789 {
		t.Errorf("startTime = %d, want 123456789", startTime)
	}
}

func TestWritePidRecord_ErrorWhenDirectoryMissing(t *testing.T) {
	// os.WriteFile doesn't create missing parent directories.
	path := filepath.Join(t.TempDir(), "no-such-dir", "backend.pid")
	if err := writePidRecord(path, 1, 1); err == nil {
		t.Error("expected an error when the parent directory doesn't exist")
	}
}

func TestReadPidRecord_MissingFile(t *testing.T) {
	_, _, ok := readPidRecord(filepath.Join(t.TempDir(), "does-not-exist"))
	if ok {
		t.Error("expected ok=false when the record file does not exist")
	}
}

func TestReadPidRecord_WrongLineCount(t *testing.T) {
	for name, content := range map[string]string{
		"single line":      "4242\n",
		"three lines":      "4242\n123456789\nextra\n",
		"no newline":       "4242",
		"completely empty": "",
	} {
		t.Run(name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "record.pid")
			if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
				t.Fatal(err)
			}
			_, _, ok := readPidRecord(path)
			if ok {
				t.Errorf("expected ok=false for content %q", content)
			}
		})
	}
}

func TestReadPidRecord_MalformedPid(t *testing.T) {
	path := filepath.Join(t.TempDir(), "record.pid")
	if err := os.WriteFile(path, []byte("not-a-pid\n123456789\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, _, ok := readPidRecord(path)
	if ok {
		t.Error("expected ok=false for a malformed pid field")
	}
}

func TestReadPidRecord_MalformedStartTime(t *testing.T) {
	path := filepath.Join(t.TempDir(), "record.pid")
	if err := os.WriteFile(path, []byte("4242\nnot-a-time\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, _, ok := readPidRecord(path)
	if ok {
		t.Error("expected ok=false for a malformed start-time field")
	}
}

func TestRecoverOrphanedPythonProcess_NoRecord(t *testing.T) {
	if err := recoverOrphanedPythonProcess(filepath.Join(t.TempDir(), "backend.pid")); err != nil {
		t.Errorf("expected no error when the pid record does not exist, got %v", err)
	}
}

func TestRecoverFromPreviousSession_NothingToRecover(t *testing.T) {
	home := t.TempDir()
	if err := recoverFromPreviousSession(home); err != nil {
		t.Errorf("expected no error when nothing was left running, got %v", err)
	}
}
