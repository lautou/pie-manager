//go:build linux

// SPDX-License-Identifier: AGPL-3.0-or-later

// Tests of config.go.

package main

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// --- writeInstallConfig ---

func withTestAssets(t *testing.T, compose, haproxy []byte) {
	t.Helper()
	origCompose, origHaproxy := composeProd, haproxyCfg
	composeProd, haproxyCfg = compose, haproxy
	t.Cleanup(func() { composeProd, haproxyCfg = origCompose, origHaproxy })
}

// holdDefaultPort keeps defaultPort busy for the rest of the test, the way a running install
// does, or skips the test when something else already holds it.
func holdDefaultPort(t *testing.T) {
	t.Helper()
	ln, err := net.Listen("tcp", fmt.Sprintf(":%d", defaultPort))
	if err != nil {
		t.Skip("default port already in use — skipping")
	}
	t.Cleanup(func() { ln.Close() })
}

func TestWriteInstallConfig_WritesAllFiles(t *testing.T) {
	withTestAssets(t, []byte("services:\n  postgres:\n    image: docker.io/library/postgres:18-alpine\n"), []byte("# haproxy config\n"))

	dir := t.TempDir()
	target := filepath.Join(dir, "install-target") // also exercises the MkdirAll branch
	if err := writeInstallConfig(target, Version); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	compose, _ := os.ReadFile(filepath.Join(target, "compose-prod.yaml"))
	if string(compose) != string(composeProd) {
		t.Error("compose-prod.yaml not written correctly")
	}
	haproxy, _ := os.ReadFile(filepath.Join(target, "haproxy.cfg"))
	if string(haproxy) != string(haproxyCfg) {
		t.Error("haproxy.cfg not written correctly")
	}
	version, _ := os.ReadFile(filepath.Join(target, "VERSION"))
	if strings.TrimSpace(string(version)) != Version {
		t.Errorf("VERSION not written correctly, got %q", string(version))
	}
	env, _ := os.ReadFile(filepath.Join(target, ".env"))
	if !strings.Contains(string(env), "APP_VERSION="+Version) {
		t.Errorf("expected .env to contain APP_VERSION=%s, got %q", Version, string(env))
	}
	if !strings.Contains(string(env), "APP_PORT=") {
		t.Error("expected .env to contain an APP_PORT")
	}
}

func TestWriteInstallConfig_PicksFallbackPortWhenDefaultIsBusy(t *testing.T) {
	withTestAssets(t, []byte("compose"), []byte("haproxy"))

	holdDefaultPort(t)

	dir := t.TempDir()
	if err := writeInstallConfig(dir, Version); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	env, _ := os.ReadFile(filepath.Join(dir, ".env"))
	if strings.Contains(string(env), fmt.Sprintf("APP_PORT=%d", defaultPort)) {
		t.Errorf("expected a fallback port, got default port in .env: %q", string(env))
	}
}

// TestWriteInstallConfig_UpgradeKeepsItsPortWhileHoldingIt: on an upgrade the running app holds
// its own port; the installer must keep it rather than move to the next free one (issue #320).
func TestWriteInstallConfig_UpgradeKeepsItsPortWhileHoldingIt(t *testing.T) {
	withTestAssets(t, []byte("compose"), []byte("haproxy"))

	holdDefaultPort(t)

	dir := t.TempDir()
	existing := fmt.Sprintf("APP_VERSION=1.0.0\nINSTALLER_VERSION=1.0.0\nAPP_PORT=%d\n", defaultPort)
	if err := os.WriteFile(filepath.Join(dir, ".env"), []byte(existing), 0644); err != nil {
		t.Fatal(err)
	}
	if err := writeInstallConfig(dir, Version); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p := readAppPort(dir); p != defaultPort {
		t.Errorf("upgrade moved the app from %d to %d", defaultPort, p)
	}
}

func TestWriteInstallConfig_MkdirError(t *testing.T) {
	dir := t.TempDir()
	blocker := filepath.Join(dir, "blocker")
	os.WriteFile(blocker, []byte("x"), 0644)
	target := filepath.Join(blocker, "subdir") // MkdirAll under a file, not a dir -> error

	if err := writeInstallConfig(target, Version); err == nil {
		t.Error("expected error when target's parent path is a file")
	}
}

func TestWriteInstallConfig_ComposeWriteError(t *testing.T) {
	withTestAssets(t, []byte("compose"), []byte("haproxy"))
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "compose-prod.yaml"), 0755)

	if err := writeInstallConfig(dir, Version); err == nil {
		t.Error("expected error when compose-prod.yaml path is a directory")
	}
}

func TestWriteInstallConfig_VersionWriteError(t *testing.T) {
	withTestAssets(t, []byte("compose"), []byte("haproxy"))
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "VERSION"), 0755)

	if err := writeInstallConfig(dir, Version); err == nil {
		t.Error("expected error when VERSION path is a directory")
	}
}

func TestWriteInstallConfig_EnvWriteError(t *testing.T) {
	withTestAssets(t, []byte("compose"), []byte("haproxy"))
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, ".env"), 0755)

	err := writeInstallConfig(dir, Version)
	if err == nil || !strings.Contains(err.Error(), "writing .env") {
		t.Errorf("expected a wrapped .env write error, got %v", err)
	}
}

func TestWriteInstallConfig_HaproxyWriteError(t *testing.T) {
	withTestAssets(t, []byte("compose"), []byte("haproxy"))
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "haproxy.cfg"), 0755)

	err := writeInstallConfig(dir, Version)
	if err == nil || !strings.Contains(err.Error(), "writing haproxy.cfg") {
		t.Errorf("expected a wrapped haproxy.cfg write error, got %v", err)
	}
}

// --- findAvailablePort ---

func TestFindAvailablePort_ReturnsDefault(t *testing.T) {
	p := findAvailablePort(14943)
	if p < 14943 || p > 65534 {
		t.Errorf("expected port in [14943, 65534], got %d", p)
	}
}

func TestFindAvailablePort_SkipsBusyPort(t *testing.T) {
	// Occupy port 14943 so the function must pick the next one
	ln, err := net.Listen("tcp", ":14943")
	if err != nil {
		t.Skip("port 14943 already in use — skipping")
	}
	defer ln.Close()

	p := findAvailablePort(14943)
	if p == 14943 {
		t.Error("expected a port other than 14943 (it is busy)")
	}
	if p < 14944 {
		t.Errorf("expected port >= 14944, got %d", p)
	}
}

// --- readInstalledVersion ---

func TestReadInstalledVersion_Missing(t *testing.T) {
	dir := t.TempDir()
	if v := readInstalledVersion(dir); v != "" {
		t.Errorf("expected empty string for missing VERSION, got %q", v)
	}
}

func TestReadInstalledVersion_Present(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "VERSION"), []byte("1.0.0\n"), 0644)
	if v := readInstalledVersion(dir); v != "1.0.0" {
		t.Errorf("expected 1.0.0, got %q", v)
	}
}

func TestReadInstalledVersion_TrimsWhitespace(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "VERSION"), []byte("  1.2.3  \n"), 0644)
	if v := readInstalledVersion(dir); v != "1.2.3" {
		t.Errorf("expected trimmed version, got %q", v)
	}
}

// --- readAppPort / updateEnvPort ---

func TestReadAppPort_DefaultWhenMissing(t *testing.T) {
	dir := t.TempDir()
	if p := readAppPort(dir); p != defaultPort {
		t.Errorf("expected defaultPort %d, got %d", defaultPort, p)
	}
}

func TestReadAppPort_ParsesFromEnv(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, ".env"), []byte("APP_VERSION=1.0.0\nAPP_PORT=15000\n"), 0644)
	if p := readAppPort(dir); p != 15000 {
		t.Errorf("expected 15000, got %d", p)
	}
}

func TestReadAppPort_DefaultOnInvalidValue(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, ".env"), []byte("APP_PORT=notanumber\n"), 0644)
	if p := readAppPort(dir); p != defaultPort {
		t.Errorf("expected defaultPort on invalid value, got %d", p)
	}
}

func TestUpdateEnvPort_WritesNewPort(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, ".env"), []byte("APP_VERSION=1.0.0\nAPP_PORT=14943\n"), 0644)
	updateEnvPort(dir, 15001)
	if p := readAppPort(dir); p != 15001 {
		t.Errorf("expected 15001 after update, got %d", p)
	}
}

func TestUpdateEnvPort_AddsWhenMissing(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, ".env"), []byte("APP_VERSION=1.0.0\n"), 0644)
	updateEnvPort(dir, 15002)
	if p := readAppPort(dir); p != 15002 {
		t.Errorf("expected 15002 after adding APP_PORT, got %d", p)
	}
}

func TestUpdateEnvPort_PreservesOtherVars(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, ".env"), []byte("APP_VERSION=1.0.0\nAPP_PORT=14943\n"), 0644)
	updateEnvPort(dir, 15003)
	data, _ := os.ReadFile(filepath.Join(dir, ".env"))
	content := string(data)
	if !strings.Contains(content, "APP_VERSION=1.0.0") {
		t.Error("APP_VERSION was lost after updateEnvPort")
	}
}

func TestFindAvailablePort_FallbackWhenBusy(t *testing.T) {
	// Bind 65534 so the loop starts there, fails, increments to 65535 which
	// exits the loop condition (port < 65535), exercising the fallback return.
	ln, err := net.Listen("tcp", ":65534")
	if err != nil {
		t.Skip("port 65534 already in use — skipping fallback test")
	}
	defer ln.Close()
	p := findAvailablePort(65534)
	if p != 65534 {
		t.Errorf("expected fallback to start=65534, got %d", p)
	}
}

// TestWriteInstallConfig_UpdateKeepsUnmanagedEnvKeys: an update rewrites only the keys the
// installer owns; APP_BIND (docs/INSTALLATION.md) and custom POSTGRES_* survive it.
func TestWriteInstallConfig_UpdateKeepsUnmanagedEnvKeys(t *testing.T) {
	withTestAssets(t, []byte("compose"), []byte("haproxy"))
	dir := t.TempDir()
	existing := "APP_VERSION=1.0.0\nINSTALLER_VERSION=1.0.0\nAPP_PORT=15123\n" +
		"APP_BIND=0.0.0.0\nPOSTGRES_PASSWORD=invented-secret\n"
	if err := os.WriteFile(filepath.Join(dir, ".env"), []byte(existing), 0644); err != nil {
		t.Fatal(err)
	}
	if err := writeInstallConfig(dir, Version); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	data, _ := os.ReadFile(filepath.Join(dir, ".env"))
	env := string(data)
	for key, want := range map[string]string{
		"APP_VERSION":       Version,
		"INSTALLER_VERSION": Version,
		"APP_PORT":          "15123",
		"APP_BIND":          "0.0.0.0",
		"POSTGRES_PASSWORD": "invented-secret",
	} {
		if got := envValue(env, key, ""); got != want {
			t.Errorf("%s = %q, want %q (.env: %q)", key, got, want, env)
		}
	}
	if n := strings.Count(env, "APP_VERSION="); n != 1 {
		t.Errorf("expected one APP_VERSION line, got %d in %q", n, env)
	}
}

// TestWriteInstallConfig_PullFallbackKeepsTheInstalledStack: when the new images couldn't be
// pulled (containerVersion is the installed one), the new compose file and HAProxy config would
// reference images that were never pulled, so the installed files and VERSION stay as they are.
func TestWriteInstallConfig_PullFallbackKeepsTheInstalledStack(t *testing.T) {
	withTestAssets(t, []byte("new compose"), []byte("new haproxy"))
	dir := t.TempDir()
	for name, content := range map[string]string{
		"compose-prod.yaml": "old compose",
		"haproxy.cfg":       "old haproxy",
		"VERSION":           "1.0.0\n",
		".env":              "APP_VERSION=1.0.0\nAPP_PORT=15124\n",
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if err := writeInstallConfig(dir, "1.0.0"); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	for name, want := range map[string]string{
		"compose-prod.yaml": "old compose",
		"haproxy.cfg":       "old haproxy",
		"VERSION":           "1.0.0\n",
	} {
		if got, _ := os.ReadFile(filepath.Join(dir, name)); string(got) != want {
			t.Errorf("%s = %q, want the installed %q", name, got, want)
		}
	}
	data, _ := os.ReadFile(filepath.Join(dir, ".env"))
	if got := envValue(string(data), "APP_VERSION", ""); got != "1.0.0" {
		t.Errorf("APP_VERSION = %q, want the installed 1.0.0", got)
	}
}

func TestSetEnvValues(t *testing.T) {
	cases := []struct {
		name, content, want string
		values              []envEntry
	}{
		{"empty file", "", "A=1\nB=2\n", []envEntry{{"A", "1"}, {"B", "2"}}},
		{"replaces in place and keeps the rest", "X=keep\nA=old\n# comment\n", "X=keep\nA=1\n# comment\n", []envEntry{{"A", "1"}}},
		{"appends a missing key after content with no final newline", "X=keep", "X=keep\nA=1\n", []envEntry{{"A", "1"}}},
		{"replaces duplicates once", "A=old\nA=older\n", "A=1\n", []envEntry{{"A", "1"}}},
		{"does not match a key prefix", "APP_PORT_X=9\n", "APP_PORT_X=9\nAPP_PORT=1\n", []envEntry{{"APP_PORT", "1"}}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := setEnvValues(c.content, c.values...); got != c.want {
				t.Errorf("got %q, want %q", got, c.want)
			}
		})
	}
}

func TestInstalledAppVersion(t *testing.T) {
	dir := t.TempDir()
	if got := installedAppVersion(dir); got != Version {
		t.Errorf("without .env: got %q, want %q", got, Version)
	}
	os.WriteFile(filepath.Join(dir, ".env"), []byte("APP_VERSION=0.9.0\nAPP_PORT=1\n"), 0644)
	if got := installedAppVersion(dir); got != "0.9.0" {
		t.Errorf("got %q, want the .env's 0.9.0", got)
	}
}
