// SPDX-License-Identifier: AGPL-3.0-or-later

// PostgreSQL major-version guard: refuse to start a new major against old on-disk data.

package main

import (
	"fmt"
	"os/exec"
	"regexp"
	"strings"
)

// pgDataVolumeName finds the app's Postgres data volume by suffix rather than
// reconstructing podman-compose's project-name-derivation algorithm from the install
// directory's basename — that algorithm differs subtly between podman-compose and podman's
// own native `compose` subcommand, and this project has never needed to reproduce it until
// now (see issue #58). In practice exactly one local volume ends in "_postgres_data" per
// install. Returns "" if no such volume exists yet (fresh install).
func pgDataVolumeName() string {
	out, err := exec.Command("podman", "volume", "ls", "--format", "{{.Name}}").Output()
	if err != nil {
		return ""
	}
	for _, name := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		if strings.HasSuffix(name, "_postgres_data") {
			return name
		}
	}
	return ""
}

// pgVersionMajor reads the PG_VERSION file from a named Postgres data volume via a
// throwaway alpine reader — it never starts postgres itself, so this is safe to call
// before deciding whether starting a newer major version against the volume is even safe
// (issue #58). Every Postgres data directory contains this plain-text major-version marker
// regardless of major version. Returns "" if the volume can't be read for any reason;
// callers treat that as "nothing to compare against," never as a hard error.
func pgVersionMajor(volumeName string) string {
	out, err := exec.Command("podman", "run", "--rm",
		"-v", volumeName+":/mnt:ro",
		"docker.io/library/alpine", "cat", "/mnt/PG_VERSION").Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// composePostgresMajor extracts the target Postgres major version from an embedded
// compose-prod.yaml's image tag (e.g. "postgres:18-alpine" -> "18"), parsed directly rather
// than hardcoded as a separate constant so it can never drift from what's actually
// embedded.
func composePostgresMajor(compose []byte) string {
	m := regexp.MustCompile(`docker\.io/library/postgres:(\d+)-alpine`).FindSubmatch(compose)
	if m == nil {
		return ""
	}
	return string(m[1])
}

// postgresMajorMismatch reports whether an existing data volume's Postgres major version
// differs from the version a new compose file is about to start. PostgreSQL major versions
// are not binary-compatible — starting a newer major against an older on-disk format
// crashes the container outright rather than failing gracefully, so this must be checked
// BEFORE any image pull or forceRecreate, not discovered from a crash loop afterward (issue
// #58). "" on either side (nothing detected, e.g. a fresh install with no existing volume)
// never counts as a mismatch.
func postgresMajorMismatch(existing, target string) bool {
	return existing != "" && target != "" && existing != target
}

// checkPostgresUpgradeCompatibility guards against starting a newer PostgreSQL major version
// against an older on-disk data volume (issue #58 — see postgresMajorMismatch's own doc
// comment) before performInstall touches anything. A real mismatch prints the full manual
// migration instructions and returns a non-nil error, which the caller treats as fatal. A
// same-version or fresh install is a no-op; any other version change is a normal upgrade,
// prompting the user to back up first.
func checkPostgresUpgradeCompatibility(existingVersion string) error {
	if existingVersion == "" || existingVersion == Version {
		return nil
	}

	if volumeName := pgDataVolumeName(); volumeName != "" {
		existingPGMajor := pgVersionMajor(volumeName)
		targetPGMajor := composePostgresMajor(composeProd)
		if postgresMajorMismatch(existingPGMajor, targetPGMajor) {
			fmt.Printf("\n✗ PostgreSQL major version mismatch: your data is on PostgreSQL %s, "+
				"but PIE Manager %s requires PostgreSQL %s.\n", existingPGMajor, Version, targetPGMajor)
			fmt.Println("  A direct upgrade is not possible — PostgreSQL major versions are not")
			fmt.Println("  binary-compatible, and the new database container would simply refuse")
			fmt.Println("  to start against your existing data. Nothing has been changed.")
			fmt.Println("\n  Manual migration required:")
			fmt.Printf("    1. If PIE Manager %s is still running, open it now and go to\n", existingVersion)
			fmt.Println("       Administration système → Télécharger une sauvegarde. Keep the file safe.")
			fmt.Println("    2. Stop PIE Manager, then remove the old database:")
			fmt.Printf("         podman volume rm %s\n", volumeName)
			fmt.Printf("    3. Re-run this installer — it will start fresh on PostgreSQL %s.\n", targetPGMajor)
			fmt.Println("    4. Once running, go to Administration système → Restaurer une sauvegarde")
			fmt.Println("       and select the file you downloaded in step 1.")
			return fmt.Errorf("PostgreSQL %s data volume incompatible with required PostgreSQL %s", existingPGMajor, targetPGMajor)
		}
	}

	fmt.Printf("Updating: %s → %s\n\n", existingVersion, Version)
	fmt.Println("⚠  Backup recommended before upgrading.")
	fmt.Println("   Open PIE Manager → Administration système → Télécharger une sauvegarde")
	fmt.Print("   Press Enter when done (or Ctrl+C to cancel)...")
	fmt.Scanln()
	return nil
}
