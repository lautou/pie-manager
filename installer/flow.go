// SPDX-License-Identifier: AGPL-3.0-or-later

// The platform-independent install and start sequences, shared by Linux and macOS.

package main

import (
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

// maxStartupWaitSeconds bounds how long performStart polls the app's health endpoint after
// starting services before giving up and printing the URL anyway (the app usually keeps
// starting in the background regardless).
const maxStartupWaitSeconds = 90

// backendLogEverySeconds is how often performStart shows the backend's last log line while it
// waits: each read runs a compose command.
const backendLogEverySeconds = 2

// appHealthPath is the backend's own endpoint: HAProxy answers every other request itself, with a
// 503 while the backend or frontend is down, so only a 200 here means the app is up (the same
// endpoint wrapper.py and the Windows launcher poll).
const appHealthPath = "/api/admin/version"

// healthRequestTimeout bounds one readiness probe, so a backend that accepts the connection but
// never answers can't stall the wait loop past maxStartupWaitSeconds.
const healthRequestTimeout = 2 * time.Second

// newHealthClient is the HTTP client performStart probes the app with.
func newHealthClient() *http.Client {
	return &http.Client{Timeout: healthRequestTimeout}
}

// appReady reports whether the app behind baseURL answers its health endpoint with a 200.
func appReady(client *http.Client, baseURL string) bool {
	resp, err := client.Get(baseURL + appHealthPath)
	if err != nil {
		return false
	}
	resp.Body.Close()
	return resp.StatusCode == http.StatusOK
}

// startSteps are performStart's steps, in order, once it knows the app isn't already running.
var startSteps = []string{
	"Starting Podman…",
	"Checking container images…",
	"Starting containers…",
	"Starting the database and the backend (migrations included)…",
}

// performInstall runs the platform-independent core of the install flow shared by Linux's
// and macOS's own runInstall: resolve the install directory, confirm an upgrade, pull container
// images, migrate the database to a new PostgreSQL major version when needed (pg_migrate.go),
// write config files, self-copy the binary, start services, and clean up old image versions.
// `composeProd`/`haproxyCfg` are resolved from whichever platform file's own //go:embed declares
// them (install.go/install_darwin.go), mutually exclusive per build tag. The two real platform
// differences are injected as callbacks: onPodmanMachineReady runs right after the upgrade
// confirmation, before anything reads a volume (a no-op on Linux; initializes/starts Podman
// Machine on macOS), and onDesktopIntegration owns every
// platform-specific post-install step — including its own progress printing, since Linux and
// macOS don't even share the same number of labeled steps here (macOS has an extra
// "Configuring container auto-restart..." step Linux has no equivalent of).
func performInstall(
	home, target string,
	onPodmanMachineReady func() error,
	onDesktopIntegration func(home, target string),
	launchHint string,
) {
	fmt.Printf("Install directory: %s\n", target)

	existingVersion := readInstalledVersion(target)
	confirmUpgrade(existingVersion)

	// Podman Machine must run before anything reads a volume, the PostgreSQL check included.
	if err := onPodmanMachineReady(); err != nil {
		fmt.Printf("ERROR: %v\n", err)
		os.Exit(1)
	}

	composeCmd := detectComposeCmd()
	fmt.Printf("Compose: %s\n", composeCmd)

	containerVersion, err := pullImages(existingVersion)
	if err != nil {
		fmt.Printf("ERROR: %v\n", err)
		os.Exit(1)
	}

	// Still on the installed compose file and VERSION: a failed migration leaves the installed
	// version runnable as is.
	if err := migratePostgresIfNeeded(composeCmd, target, containerVersion == Version); err != nil {
		os.Exit(1)
	}

	fmt.Print("Installing files... ")
	if err := writeInstallConfig(target, containerVersion); err != nil {
		fmt.Printf("ERROR: %v\n", err)
		os.Exit(1)
	}

	selfPath, _ := os.Executable()
	destBinary := filepath.Join(target, "pie-manager")
	if err := selfUpdateBinary(selfPath, destBinary); err != nil {
		fmt.Printf("ERROR copying binary: %v\n", err)
		os.Exit(1)
	}
	fmt.Println("OK")

	symlinkBinaryIntoLocalBin(home, destBinary)

	onDesktopIntegration(home, target)

	fmt.Println("\nStarting services...")
	forceRecreate(composeCmd, filepath.Join(target, "compose-prod.yaml"))

	// containerVersion, not Version: after a failed pull the stack still runs the old images.
	fmt.Print("Removing old PIE Manager image versions... ")
	removeOldImageVersions(containerVersion)
	fmt.Println("OK")

	fmt.Printf("\n✓ PIE Manager %s installed successfully!\n", Version)
	fmt.Println("  " + launchHint)
}

// performStart runs the platform-independent core of start.go's/start_darwin.go's own
// runStartWithCompose: if the app is already responding, hand off to onAlreadyRunning and
// return (only a 200 from the backend counts: a proxy answering 503 over a crash-looping backend
// gets the stack recreated); otherwise resolve a free port, pull images if needed, (re)start services via
// forceRecreate, and poll the health endpoint until ready or maxStartupWaitSeconds elapses.
// Each step (startSteps) is printed and written to the status file wrapper.py shows on its
// loading screen (startup_status.go), with the backend's last log line while it waits.
// onPodmanMachineReady mirrors performInstall's own hook (no-op on Linux; ensures Podman
// Machine is running on macOS). notify's signature is shared across both platforms (macOS
// ignores `urgency`, which has no equivalent there) specifically so this core can call it
// uniformly.
func performStart(
	composeCmd, target string,
	onPodmanMachineReady func() error,
	onAlreadyRunning func(url string),
) {
	composePath := filepath.Join(target, "compose-prod.yaml")
	port := readAppPort(target)
	url := fmt.Sprintf("http://localhost:%d", port)

	client := newHealthClient()

	if appReady(client, url) {
		onAlreadyRunning(url)
		return
	}

	if ln, err := net.Listen("tcp", fmt.Sprintf(":%d", port)); err != nil {
		newPort := findAvailablePort(port + 1)
		fmt.Printf("Port %d is now in use, switching to %d…\n", port, newPort)
		updateEnvPort(target, newPort)
		port = newPort
		url = fmt.Sprintf("http://localhost:%d", port)
	} else {
		ln.Close()
	}

	status := newStartupStatus(startupStatusPath(target), startSteps, os.Stdout, time.Now)
	notify("PIE Manager", "Starting…", "low")

	status.next()
	if err := onPodmanMachineReady(); err != nil {
		fmt.Printf("ERROR: %v\n", err)
		os.Exit(1)
	}

	status.next()
	// The version compose starts (.env), not this binary's: they differ after an upgrade whose
	// image pull failed, and pulling this binary's images would start nothing new.
	appVersion := installedAppVersion(target)
	if !podmanImageExists(backendImageRepo + ":" + appVersion) {
		notify("PIE Manager", "Downloading images…", "low")
		for _, img := range versionedImages(appVersion) {
			status.detail("Pulling " + img)
			pull := exec.Command("podman", "pull", img)
			pull.Stdout = os.Stdout
			pull.Stderr = os.Stderr
			pull.Run() //nolint:errcheck
		}
	}

	go openBrowser(url)

	status.next()
	notify("PIE Manager", "Starting services…", "low")
	forceRecreate(composeCmd, composePath)

	status.next()
	ready := false
	deadline := time.Now().Add(maxStartupWaitSeconds * time.Second)
	for i := 0; time.Now().Before(deadline); i++ {
		if appReady(client, url) {
			ready = true
			break
		}
		if i%backendLogEverySeconds == 0 {
			status.detail(backendLastLogLine(composeCmd, composePath))
		}
		time.Sleep(time.Second)
	}
	elapsed := status.finish()
	if ready {
		fmt.Printf("  ✓ Ready in %ds\n", int(elapsed.Seconds()))
	}

	notify("PIE Manager", "Ready!", "normal")
	fmt.Printf("PIE Manager available at %s\n", url)
}
