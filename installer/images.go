// SPDX-License-Identifier: AGPL-3.0-or-later

// Container images and the compose stack: pull, recreate, clean up old versions.

package main

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

// backendImageRepo/frontendImageRepo are this app's own two published Quay.io images —
// named once here so a future registry-name change (or a typo) can't drift between the
// several places that need one or both, tag included or not.
const (
	backendImageRepo  = "quay.io/ltourreau/pie-manager-backend"
	frontendImageRepo = "quay.io/ltourreau/pie-manager-frontend"
)

// versionedImages returns the backend/frontend image refs pinned to v.
func versionedImages(v string) []string {
	return []string{backendImageRepo + ":" + v, frontendImageRepo + ":" + v}
}

// detectComposeCmd prefers a standalone podman-compose binary, falling back
// to the podman compose subcommand.
func detectComposeCmd() string {
	if _, err := exec.LookPath("podman-compose"); err == nil {
		return "podman-compose"
	}
	return "podman compose"
}

// podmanImageExists reports whether image is already present locally.
func podmanImageExists(image string) bool {
	return exec.Command("podman", "image", "exists", image).Run() == nil
}

// composeCommand builds a compose command against composePath, run from its directory (compose
// resolves .env and relative paths there). composeCmd is detectComposeCmd's result, one word or
// two ("podman compose").
func composeCommand(composeCmd, composePath string, args ...string) *exec.Cmd {
	parts := strings.Fields(composeCmd)
	cmd := exec.Command(parts[0], append(append(parts[1:], "-f", composePath), args...)...)
	cmd.Dir = filepath.Dir(composePath)
	return cmd
}

// composeDown stops a compose stack, keeping its volumes.
func composeDown(composeCmd, composePath string) {
	down := composeCommand(composeCmd, composePath, "down", "--remove-orphans")
	down.Stdout = io.Discard
	down.Stderr = io.Discard
	down.Run() //nolint:errcheck
}

// forceRecreate brings the compose stack down then up. `up`'s stdout is surfaced (not
// discarded) — a real hang was once invisible in CI logs specifically because this was
// io.Discard, hiding every podman-compose orchestration message after the last image pull.
func forceRecreate(composeCmd, composePath string) {
	composeDown(composeCmd, composePath)
	up := composeCommand(composeCmd, composePath, "up", "-d")
	up.Stdout = os.Stdout
	up.Stderr = os.Stderr
	up.Run() //nolint:errcheck
}

// backendLastLogLine returns the backend container's last log line, or "" when compose can't
// read it (yet). performStart shows it while waiting, so a slow start shows what it is doing.
func backendLastLogLine(composeCmd, composePath string) string {
	out, _ := composeCommand(composeCmd, composePath, "logs", "--tail", "1", "backend").Output()
	return lastNonBlankLine(string(out))
}

// composeImageRef returns the full reference an embedded compose-prod.yaml uses for a
// docker.io/library image, tag and digest pin included (e.g. "haproxy" ->
// "docker.io/library/haproxy:3.4-alpine@sha256:..."), or "" if the compose file has none.
// pullImages pre-pulls exactly this reference, so the image already on disk is the one
// compose will start, not whatever a floating tag happens to point at that day.
func composeImageRef(compose []byte, repo string) string {
	return string(regexp.MustCompile(`docker\.io/library/` + regexp.QuoteMeta(repo) + `:[^\s"']+`).Find(compose))
}

// pullImages pulls every image this release needs, skipping any already present locally. On
// an upgrade (existingVersion != ""), a pull failure is not fatal: it warns and returns
// existingVersion so the caller keeps running the previous container version, with its installed
// compose file and HAProxy config (writeInstallConfig); the installer binary itself still gets
// updated to Version regardless. On a fresh install a pull failure
// is fatal, since there is no previous version to fall back to.
func pullImages(existingVersion string) (string, error) {
	images := append(versionedImages(Version),
		composeImageRef(composeProd, "postgres"),
		composeImageRef(composeProd, "haproxy"),
	)
	for _, img := range images {
		if podmanImageExists(img) {
			fmt.Printf("Image %s... already present, skipping pull.\n", img)
			continue
		}
		fmt.Printf("Pulling %s... ", img)
		cmd := exec.Command("podman", "pull", img)
		cmd.Stdout = io.Discard
		cmd.Stderr = os.Stderr
		if err := cmd.Run(); err != nil {
			if existingVersion != "" {
				fmt.Printf("\nWARNING: Could not pull %s (%v)\n", img, err)
				fmt.Printf("  Container images will remain at v%s.\n", existingVersion)
				fmt.Println("  The installer binary has been updated to " + Version + ".")
				return existingVersion, nil
			}
			return "", fmt.Errorf("pulling %s: %w", img, err)
		}
		fmt.Println("OK")
	}
	return Version, nil
}

// shouldRemoveImageTag reports whether a locally-cached tag of one of this app's own image
// repos is safe to remove during install cleanup: not blank, not the version just installed,
// and not "latest" (kept so a `:latest`-pinned reference elsewhere never breaks).
func shouldRemoveImageTag(tag, current string) bool {
	return tag != "" && tag != current && tag != "latest"
}

// removeOldImageVersions deletes every locally-cached tag of this app's own two image repos
// except current and "latest" — only ever queries backendImageRepo/frontendImageRepo, so it
// never touches images from other Podman projects on the same machine.
func removeOldImageVersions(current string) {
	for _, repo := range []string{backendImageRepo, frontendImageRepo} {
		out, err := exec.Command("podman", "images", repo, "--format", "{{.Tag}}").Output()
		if err != nil {
			continue
		}
		for _, tag := range strings.Split(strings.TrimSpace(string(out)), "\n") {
			if shouldRemoveImageTag(tag, current) {
				exec.Command("podman", "rmi", repo+":"+tag).Run() //nolint:errcheck
			}
		}
	}
}
