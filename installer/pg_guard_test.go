//go:build linux

// SPDX-License-Identifier: AGPL-3.0-or-later

// Tests of pg_guard.go.

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// --- composePostgresMajor ---

func TestComposePostgresMajor_ExtractsVersion(t *testing.T) {
	compose := []byte("services:\n  postgres:\n    image: docker.io/library/postgres:18-alpine\n")
	if got := composePostgresMajor(compose); got != "18" {
		t.Errorf("got %q, want %q", got, "18")
	}
}

func TestComposePostgresMajor_NoMatchReturnsEmpty(t *testing.T) {
	compose := []byte("services:\n  postgres:\n    image: docker.io/library/haproxy:alpine\n")
	if got := composePostgresMajor(compose); got != "" {
		t.Errorf("got %q, want empty", got)
	}
}

// --- postgresMajorMismatch ---

func TestPostgresMajorMismatch(t *testing.T) {
	cases := []struct {
		name             string
		existing, target string
		want             bool
	}{
		{"both empty", "", "", false},
		{"existing empty (fresh install)", "", "18", false},
		{"target empty (unparseable compose)", "16", "", false},
		{"equal versions", "18", "18", false},
		{"real mismatch", "16", "18", true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := postgresMajorMismatch(c.existing, c.target); got != c.want {
				t.Errorf("postgresMajorMismatch(%q, %q) = %v, want %v", c.existing, c.target, got, c.want)
			}
		})
	}
}

// --- confirmUpgrade ---

// confirmUpgrade only prompts on a real upgrade; these two cases must return without reading stdin.
func TestConfirmUpgrade_FreshInstallAndSameVersionDontPrompt(t *testing.T) {
	confirmUpgrade("")
	confirmUpgrade(Version)
}

// TestMenuLabelsMatchTheApp: each menu label the installer names is "English [French]", both
// taken from the app's own translations, so a renamed menu entry fails here.
func TestMenuLabelsMatchTheApp(t *testing.T) {
	locales := filepath.Join("..", "frontend", "src", "i18n", "locales")
	en, errEn := os.ReadFile(filepath.Join(locales, "en.json"))
	fr, errFr := os.ReadFile(filepath.Join(locales, "fr.json"))
	if errEn != nil || errFr != nil {
		t.Skipf("frontend translations not available: %v %v", errEn, errFr)
	}
	for _, label := range []string{menuSystemAdmin, menuDownloadBackup, menuRestoreBackup} {
		english, french, ok := strings.Cut(strings.TrimSuffix(label, "]"), " [")
		if !ok {
			t.Errorf("%q is not \"English [French]\"", label)
			continue
		}
		if !strings.Contains(string(en), `"`+english+`"`) {
			t.Errorf("%q is not an English label of the app", english)
		}
		if !strings.Contains(string(fr), `"`+french+`"`) {
			t.Errorf("%q is not a French label of the app", french)
		}
	}
}

// --- pgVersionMajor ---

func TestPgVersionMajor_NothingToReadReturnsEmpty(t *testing.T) {
	for _, args := range [][2]string{{"", "PG_VERSION"}, {"pie-manager_postgres19_data", ""}} {
		if got := pgVersionMajor(args[0], args[1]); got != "" {
			t.Errorf("pgVersionMajor(%q, %q) = %q, want empty", args[0], args[1], got)
		}
	}
}
