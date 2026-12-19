// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"os"
	"testing"
)

func TestParsePostgresVersionOutput(t *testing.T) {
	cases := []struct {
		name    string
		output  string
		want    int
		wantErr bool
	}{
		{"pg18", "postgres (PostgreSQL) 18.4\n", 18, false},
		{"pg16", "postgres (PostgreSQL) 16.14\n", 16, false},
		{"pg9x_style", "postgres (PostgreSQL) 9.6.24\n", 9, false},
		{"garbage", "not a version string\n", 0, true},
		{"major_overflows_int", "postgres (PostgreSQL) 99999999999999999999.1\n", 0, true},
		{"empty", "", 0, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := parsePostgresVersionOutput(c.output)
			if c.wantErr {
				if err == nil {
					t.Fatalf("expected an error for %q, got major=%d", c.output, got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got != c.want {
				t.Errorf("got major=%d, want %d", got, c.want)
			}
		})
	}
}

func TestParsePgVersionFileContent(t *testing.T) {
	cases := []struct {
		name    string
		content string
		want    int
		wantErr bool
	}{
		{"plain", "18", 18, false},
		{"trailing_newline", "16\n", 16, false},
		{"trailing_whitespace", "  17  \n", 17, false},
		{"garbage", "not-a-number", 0, true},
		{"empty", "", 0, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := parsePgVersionFileContent(c.content)
			if c.wantErr {
				if err == nil {
					t.Fatalf("expected an error for %q, got major=%d", c.content, got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got != c.want {
				t.Errorf("got major=%d, want %d", got, c.want)
			}
		})
	}
}

func TestBundledPostgresMajorVersion_Success(t *testing.T) {
	home := t.TempDir()
	writeFakeExecutable(t, postgresExePath(home), `echo "postgres (PostgreSQL) 18.4"`)

	got, err := bundledPostgresMajorVersion(home)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != 18 {
		t.Errorf("got major=%d, want 18", got)
	}
}

func TestBundledPostgresMajorVersion_MissingExecutable(t *testing.T) {
	home := t.TempDir()
	if _, err := bundledPostgresMajorVersion(home); err == nil {
		t.Error("expected an error when postgres.exe does not exist")
	}
}

func TestBundledPostgresMajorVersion_UnparseableOutput(t *testing.T) {
	home := t.TempDir()
	writeFakeExecutable(t, postgresExePath(home), `echo "garbage"`)

	if _, err := bundledPostgresMajorVersion(home); err == nil {
		t.Error("expected an error when postgres.exe --version output can't be parsed")
	}
}

func TestExistingPgMajorVersion_Success(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(pgDataDir(home), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(pgVersionMarkerPath(home), []byte("16\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	got, err := existingPgMajorVersion(home)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != 16 {
		t.Errorf("got major=%d, want 16", got)
	}
}

func TestExistingPgMajorVersion_MissingFile(t *testing.T) {
	home := t.TempDir()
	if _, err := existingPgMajorVersion(home); err == nil {
		t.Error("expected an error when PG_VERSION does not exist")
	}
}
