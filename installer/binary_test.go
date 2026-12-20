//go:build linux

// SPDX-License-Identifier: AGPL-3.0-or-later

// Tests of binary.go.

package main

import (
	"os"
	"path/filepath"
	"testing"
)

// --- selfUpdateBinary ---

func TestSelfUpdateBinary_CopiesWhenPathsDiffer(t *testing.T) {
	dir := t.TempDir()
	self := filepath.Join(dir, "self")
	dest := filepath.Join(dir, "dest")
	os.WriteFile(self, []byte("new binary"), 0755)
	os.WriteFile(dest, []byte("old binary"), 0755)

	if err := selfUpdateBinary(self, dest); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	data, _ := os.ReadFile(dest)
	if string(data) != "new binary" {
		t.Errorf("expected dest to be overwritten, got %q", string(data))
	}
	if _, err := os.Stat(dest + ".old"); !os.IsNotExist(err) {
		t.Error("expected the .old temp file to be removed after a successful copy")
	}
}

func TestSelfUpdateBinary_NoopWhenAlreadyTheSameFile(t *testing.T) {
	dir := t.TempDir()
	self := filepath.Join(dir, "self")
	os.WriteFile(self, []byte("binary"), 0755)

	if err := selfUpdateBinary(self, self); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	data, _ := os.ReadFile(self)
	if string(data) != "binary" {
		t.Errorf("expected file left untouched, got %q", string(data))
	}
}

func TestSelfUpdateBinary_RollsBackOnCopyError(t *testing.T) {
	dir := t.TempDir()
	self := filepath.Join(dir, "missing-self") // copyFile fails: source doesn't exist
	dest := filepath.Join(dir, "dest")
	os.WriteFile(dest, []byte("old binary"), 0755)

	if err := selfUpdateBinary(self, dest); err == nil {
		t.Fatal("expected error when the source binary is missing")
	}
	data, _ := os.ReadFile(dest)
	if string(data) != "old binary" {
		t.Errorf("expected dest restored to its original content after rollback, got %q", string(data))
	}
}

func TestSelfUpdateBinary_FirstInstallHasNothingToMoveAside(t *testing.T) {
	dir := t.TempDir()
	self := filepath.Join(dir, "self")
	dest := filepath.Join(dir, "dest")
	os.WriteFile(self, []byte("new binary"), 0755)

	if err := selfUpdateBinary(self, dest); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if data, _ := os.ReadFile(dest); string(data) != "new binary" {
		t.Errorf("expected dest to be created, got %q", string(data))
	}
}

func TestSelfUpdateBinary_FailsWhenTheCurrentBinaryCannotBeMovedAside(t *testing.T) {
	dir := t.TempDir()
	self := filepath.Join(dir, "self")
	os.WriteFile(self, []byte("new binary"), 0755)
	notADir := filepath.Join(dir, "file")
	os.WriteFile(notADir, []byte("x"), 0644)
	dest := filepath.Join(notADir, "dest") // ENOTDIR, not "does not exist"

	if err := selfUpdateBinary(self, dest); err == nil {
		t.Fatal("expected an error when the current binary can't be moved aside")
	}
}

// --- copyFile ---

func TestCopyFile_CopiesContent(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "src.txt")
	dst := filepath.Join(dir, "dst.txt")
	os.WriteFile(src, []byte("hello pie-manager"), 0644)

	if err := copyFile(src, dst, 0644); err != nil {
		t.Fatalf("copyFile failed: %v", err)
	}
	data, _ := os.ReadFile(dst)
	if string(data) != "hello pie-manager" {
		t.Errorf("unexpected content: %q", string(data))
	}
}

func TestCopyFile_SetsPerm(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "src")
	dst := filepath.Join(dir, "dst")
	os.WriteFile(src, []byte("x"), 0644)

	if err := copyFile(src, dst, 0755); err != nil {
		t.Fatalf("copyFile failed: %v", err)
	}
	info, _ := os.Stat(dst)
	if info.Mode().Perm() != 0755 {
		t.Errorf("expected 0755, got %v", info.Mode().Perm())
	}
}

func TestCopyFile_ErrMissingSrc(t *testing.T) {
	dir := t.TempDir()
	err := copyFile(filepath.Join(dir, "missing"), filepath.Join(dir, "dst"), 0644)
	if err == nil {
		t.Error("expected error for missing source")
	}
}

func TestCopyFile_ErrDstIsDir(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "src")
	os.WriteFile(src, []byte("x"), 0644)
	// dst points to a directory — os.OpenFile for write fails with EISDIR
	err := copyFile(src, dir, 0644)
	if err == nil {
		t.Error("expected error when dst is a directory")
	}
}
