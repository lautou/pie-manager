//go:build linux

// SPDX-License-Identifier: AGPL-3.0-or-later

// Tests of images.go.

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// --- composeImageRef ---

func TestComposeImageRef(t *testing.T) {
	compose := []byte(`services:
  postgres:
    image: docker.io/library/postgres:18-alpine@sha256:aaa
  exporter:
    image: docker.io/library/postgres-exporter:1.0
  haproxy:
    image: "docker.io/library/haproxy:3.4-alpine@sha256:bbb"
`)
	cases := []struct {
		repo, want string
	}{
		{"postgres", "docker.io/library/postgres:18-alpine@sha256:aaa"},
		{"haproxy", "docker.io/library/haproxy:3.4-alpine@sha256:bbb"}, // stops at the quote
		{"redis", ""},
	}
	for _, c := range cases {
		if got := composeImageRef(compose, c.repo); got != c.want {
			t.Errorf("composeImageRef(%q) = %q, want %q", c.repo, got, c.want)
		}
	}
}

// The real compose-prod.yaml must give pullImages a digest-pinned reference for each image
// it pre-pulls, and keep HAProxy off the floating `alpine` tag.
func TestComposeImageRef_RealComposeProdIsPinned(t *testing.T) {
	compose, err := os.ReadFile(filepath.Join("..", "compose-prod.yaml"))
	if err != nil {
		t.Fatalf("reading compose-prod.yaml: %v", err)
	}
	for _, repo := range []string{"postgres", "haproxy"} {
		if ref := composeImageRef(compose, repo); !strings.Contains(ref, "@sha256:") {
			t.Errorf("%s: got %q, want a digest-pinned reference", repo, ref)
		}
	}
	if ref := composeImageRef(compose, "haproxy"); strings.HasPrefix(ref, "docker.io/library/haproxy:alpine") {
		t.Errorf("haproxy still on the floating alpine tag: %q", ref)
	}
}

// --- shouldRemoveImageTag ---

func TestShouldRemoveImageTag(t *testing.T) {
	cases := []struct {
		name    string
		tag     string
		current string
		want    bool
	}{
		{"current version is kept", "1.4.7", "1.4.7", false},
		{"latest is kept", "latest", "1.4.7", false},
		{"blank tag is kept", "", "1.4.7", false},
		{"old version is removed", "1.4.6", "1.4.7", true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := shouldRemoveImageTag(c.tag, c.current); got != c.want {
				t.Errorf("shouldRemoveImageTag(%q, %q) = %v, want %v", c.tag, c.current, got, c.want)
			}
		})
	}
}

// --- detectComposeCmd ---

func TestDetectComposeCmd_ValidCommand(t *testing.T) {
	cmd := detectComposeCmd()
	if cmd != "podman-compose" && cmd != "podman compose" {
		t.Errorf("unexpected compose command %q — must be podman-compose or podman compose", cmd)
	}
}

func TestDetectComposeCmd_FindsPodmanCompose(t *testing.T) {
	// Create a fake podman-compose in a temp dir and prepend it to PATH
	dir := t.TempDir()
	fake := filepath.Join(dir, "podman-compose")
	os.WriteFile(fake, []byte("#!/bin/sh\n"), 0755)

	origPath := os.Getenv("PATH")
	os.Setenv("PATH", dir+":"+origPath)
	defer os.Setenv("PATH", origPath)

	if cmd := detectComposeCmd(); cmd != "podman-compose" {
		t.Errorf("expected podman-compose, got %q", cmd)
	}
}

// --- composeCommand ---

func TestComposeCommand(t *testing.T) {
	for composeCmd, wantArgs := range map[string][]string{
		"podman-compose": {"podman-compose", "-f", "/opt/pie/compose-prod.yaml", "logs", "--tail", "1"},
		"podman compose": {"podman", "compose", "-f", "/opt/pie/compose-prod.yaml", "logs", "--tail", "1"},
	} {
		cmd := composeCommand(composeCmd, "/opt/pie/compose-prod.yaml", "logs", "--tail", "1")
		if strings.Join(cmd.Args, " ") != strings.Join(wantArgs, " ") {
			t.Errorf("%s: args = %q, want %q", composeCmd, cmd.Args, wantArgs)
		}
		if cmd.Dir != "/opt/pie" {
			t.Errorf("%s: dir = %q, want the compose file's directory", composeCmd, cmd.Dir)
		}
	}
}

func TestVersionedImages(t *testing.T) {
	got := strings.Join(versionedImages("1.0.0"), " ")
	want := backendImageRepo + ":1.0.0 " + frontendImageRepo + ":1.0.0"
	if got != want {
		t.Errorf("versionedImages = %q, want %q", got, want)
	}
}
