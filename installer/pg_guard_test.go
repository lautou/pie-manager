//go:build linux

// SPDX-License-Identifier: AGPL-3.0-or-later

// Tests of pg_guard.go.

package main

import "testing"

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

// --- checkPostgresUpgradeCompatibility ---

func TestCheckPostgresUpgradeCompatibility_FreshInstallIsNoop(t *testing.T) {
	if err := checkPostgresUpgradeCompatibility(""); err != nil {
		t.Errorf("expected nil for a fresh install, got %v", err)
	}
}

func TestCheckPostgresUpgradeCompatibility_SameVersionIsNoop(t *testing.T) {
	if err := checkPostgresUpgradeCompatibility(Version); err != nil {
		t.Errorf("expected nil when existing version already matches current, got %v", err)
	}
}
