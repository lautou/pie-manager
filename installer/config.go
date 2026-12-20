// SPDX-License-Identifier: AGPL-3.0-or-later

// The install directory's own files: .env (port), VERSION, compose and HAProxy config.

package main

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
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

// envEntry is one KEY=value line of the install dir's .env file.
type envEntry struct{ key, value string }

// setEnvValues returns .env content with each entry's key set to its value: the first line for
// that key is replaced in place, any later duplicate dropped, and a missing key appended. Every
// other line (APP_BIND, custom POSTGRES_* credentials, comments) is kept as is.
func setEnvValues(content string, values ...envEntry) string {
	lines := strings.Split(strings.TrimSuffix(content, "\n"), "\n")
	if content == "" {
		lines = nil
	}
	for _, e := range values {
		prefix, found := e.key+"=", false
		kept := lines[:0:0]
		for _, line := range lines {
			if !strings.HasPrefix(line, prefix) {
				kept = append(kept, line)
			} else if !found {
				kept = append(kept, prefix+e.value)
				found = true
			}
		}
		if !found {
			kept = append(kept, prefix+e.value)
		}
		lines = kept
	}
	return strings.Join(lines, "\n") + "\n"
}

// updateEnvFile sets values in the install dir's .env file, keeping every other line.
func updateEnvFile(target string, values ...envEntry) error {
	path := filepath.Join(target, ".env")
	data, _ := os.ReadFile(path)
	return os.WriteFile(path, []byte(setEnvValues(string(data), values...)), 0644)
}

// updateEnvPort rewrites APP_PORT in the install dir's .env file.
func updateEnvPort(target string, port int) {
	updateEnvFile(target, envEntry{"APP_PORT", strconv.Itoa(port)}) //nolint:errcheck
}

// installedAppVersion is the application version the compose stack starts (.env's APP_VERSION),
// which is not this binary's Version after an upgrade whose image pull failed.
func installedAppVersion(target string) string {
	data, _ := os.ReadFile(filepath.Join(target, ".env"))
	return envValue(string(data), "APP_VERSION", Version)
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
// the installer's own .env keys (port auto-selected on first install, kept as-is on an update;
// every other .env line, e.g. APP_BIND or custom POSTGRES_* credentials, is kept).
//
// containerVersion differs from Version only when an upgrade's image pull failed (pullImages):
// the embedded compose file and HAProxy config then reference images that were never pulled, so
// the installed ones and VERSION stay, and the next run retries the upgrade.
func writeInstallConfig(target, containerVersion string) error {
	if err := os.MkdirAll(target, 0755); err != nil {
		return err
	}
	upgradeImages := containerVersion == Version
	if upgradeImages {
		if err := os.WriteFile(filepath.Join(target, "compose-prod.yaml"), composeProd, 0644); err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(target, "VERSION"), []byte(Version+"\n"), 0644); err != nil {
			return err
		}
	}

	if err := updateEnvFile(target,
		envEntry{"APP_VERSION", containerVersion},
		envEntry{"INSTALLER_VERSION", Version},
		envEntry{"APP_PORT", strconv.Itoa(installPort(target))},
	); err != nil {
		return fmt.Errorf("writing .env: %w", err)
	}

	if upgradeImages {
		if err := os.WriteFile(filepath.Join(target, "haproxy.cfg"), haproxyCfg, 0644); err != nil {
			return fmt.Errorf("writing haproxy.cfg: %w", err)
		}
	}
	return nil
}
