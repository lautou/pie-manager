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

	fmt.Print("Removing old PIE Manager image versions... ")
	removeOldImageVersions(Version)
	fmt.Println("OK")

	fmt.Printf("\n✓ PIE Manager %s installed successfully!\n", Version)
	fmt.Println("  " + launchHint)
}

// performStart runs the platform-independent core of start.go's/start_darwin.go's own
// runStartWithCompose: if the app is already responding, hand off to onAlreadyRunning and
// return; otherwise resolve a free port, pull images if needed, (re)start services via
// forceRecreate, and poll the health endpoint until ready or maxStartupWaitSeconds elapses.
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

	if resp, err := http.Get(url); err == nil { //nolint:noctx
		resp.Body.Close()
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

	notify("PIE Manager", "Starting…", "low")

	if err := onPodmanMachineReady(); err != nil {
		fmt.Printf("ERROR: %v\n", err)
		os.Exit(1)
	}

	if !podmanImageExists(backendImageRepo + ":" + Version) {
		notify("PIE Manager", "Downloading images…", "low")
		for _, img := range versionedImages(Version) {
			fmt.Printf("  Pulling %s…\n", img)
			pull := exec.Command("podman", "pull", img)
			pull.Stdout = os.Stdout
			pull.Stderr = os.Stderr
			pull.Run() //nolint:errcheck
		}
	}

	go openBrowser(url)

	notify("PIE Manager", "Starting services…", "low")
	forceRecreate(composeCmd, composePath)

	fmt.Println("Waiting for PIE Manager to be ready…")
	statusMessages := map[int]string{
		5:  "  → Containers started, waiting for database…",
		15: "  → Database ready, starting backend…",
		30: "  → Backend starting (running migrations)…",
		50: "  → Still starting — first launch may take up to 90 s…",
		70: "  → Almost there…",
	}
	for i := 0; i < maxStartupWaitSeconds; i++ {
		resp, err := http.Get(url) //nolint:noctx
		if err == nil {
			resp.Body.Close()
			fmt.Printf("  ✓ Ready in %ds\n", i)
			break
		}
		if msg, ok := statusMessages[i]; ok {
			fmt.Println(msg)
			notify("PIE Manager", msg[5:], "low")
		}
		time.Sleep(time.Second)
	}

	notify("PIE Manager", "Ready!", "normal")
	fmt.Printf("PIE Manager available at %s\n", url)
}
