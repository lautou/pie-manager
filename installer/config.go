// SPDX-License-Identifier: AGPL-3.0-or-later

// The install directory's own files: .env (port), VERSION, compose and HAProxy config.

package main

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// findAvailablePort returns the first free TCP port starting from start.
func findAvailablePort(start int) int {
	for port := start; port < 65535; port++ {
		ln, err := net.Listen("tcp", fmt.Sprintf(":%d", port))
		if err == nil {
			ln.Close()
			return port
		}
	}
	return start
}

// envAppPort reads a valid APP_PORT from the install dir's .env file, reporting whether one
// was there.
func envAppPort(target string) (int, bool) {
	data, err := os.ReadFile(filepath.Join(target, ".env"))
	if err != nil {
		return 0, false
	}
	for _, line := range strings.Split(string(data), "\n") {
		if strings.HasPrefix(line, "APP_PORT=") {
			val := strings.TrimSpace(strings.TrimPrefix(line, "APP_PORT="))
			if p, err := strconv.Atoi(val); err == nil && p > 0 {
				return p, true
			}
		}
	}
	return 0, false
}

// readAppPort reads APP_PORT from the install dir's .env file, falling back to defaultPort.
func readAppPort(target string) int {
	if port, ok := envAppPort(target); ok {
		return port
	}
	return defaultPort
}

// installPort is the port to write into .env: the one already chosen when there is one, so an
// upgrade never moves the app while it holds that port itself (issue #320); otherwise the first
// free port from defaultPort. A port taken by something else later is handled at start time
// (performStart).
func installPort(target string) int {
	if port, ok := envAppPort(target); ok {
		return port
	}
	port := findAvailablePort(defaultPort)
	if port != defaultPort {
		fmt.Printf("  Port %d in use, using %d instead.\n", defaultPort, port)
	}
	return port
}

// updateEnvPort rewrites APP_PORT in the install dir's .env file.
func updateEnvPort(target string, port int) {
	path := filepath.Join(target, ".env")
	data, _ := os.ReadFile(path)
	re := regexp.MustCompile(`(?m)^APP_PORT=.*$`)
	updated := re.ReplaceAllString(string(data), fmt.Sprintf("APP_PORT=%d", port))
	if !strings.Contains(updated, "APP_PORT=") {
		updated += fmt.Sprintf("\nAPP_PORT=%d\n", port)
	}
	os.WriteFile(path, []byte(updated), 0644) //nolint:errcheck
}

// readInstalledVersion reads the VERSION file from a previous install, if any.
func readInstalledVersion(target string) string {
	data, err := os.ReadFile(filepath.Join(target, "VERSION"))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}

// writeInstallConfig creates the install directory (if needed) and writes every config file
// the compose stack depends on: compose-prod.yaml/haproxy.cfg (embedded assets), VERSION, and
// a freshly resolved .env (port auto-selected on first install, kept as-is on an update).
func writeInstallConfig(target, containerVersion string) error {
	if err := os.MkdirAll(target, 0755); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(target, "compose-prod.yaml"), composeProd, 0644); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(target, "VERSION"), []byte(Version+"\n"), 0644); err != nil {
		return err
	}

	envContent := fmt.Sprintf("APP_VERSION=%s\nINSTALLER_VERSION=%s\nAPP_PORT=%d\n",
		containerVersion, Version, installPort(target))
	if err := os.WriteFile(filepath.Join(target, ".env"), []byte(envContent), 0644); err != nil {
		return fmt.Errorf("writing .env: %w", err)
	}

	if err := os.WriteFile(filepath.Join(target, "haproxy.cfg"), haproxyCfg, 0644); err != nil {
		return fmt.Errorf("writing haproxy.cfg: %w", err)
	}
	return nil
}
