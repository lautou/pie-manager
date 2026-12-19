// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
)

// pgVersionOutputRe matches "postgres.exe --version"'s stdout, e.g.
// "postgres (PostgreSQL) 18.4\n" -> captures "18".
var pgVersionOutputRe = regexp.MustCompile(`PostgreSQL\)\s+(\d+)`)

// parsePostgresVersionOutput extracts the major version number from postgres.exe --version's
// raw stdout. Pure/testable — split out from bundledPostgresMajorVersion so the actual
// subprocess spawn doesn't need to be re-verified every time the parsing logic is exercised.
func parsePostgresVersionOutput(output string) (int, error) {
	m := pgVersionOutputRe.FindStringSubmatch(output)
	if m == nil {
		return 0, fmt.Errorf("could not parse a PostgreSQL major version out of: %q", strings.TrimSpace(output))
	}
	major, err := strconv.Atoi(m[1])
	if err != nil {
		return 0, fmt.Errorf("parsing major version %q: %w", m[1], err)
	}
	return major, nil
}

// bundledPostgresMajorVersion runs the bundled postgres.exe --version and returns its major
// version number. This is the actual source of truth for "what Postgres major version does
// this build of the app bundle" — deliberately not a hardcoded Go constant duplicating the
// version already pinned once in build-installer.yml's download URL, so a future major-version
// bump there can never silently drift out of sync with preparePgData (pg_migrate.go), the same
// reasoning behind installer/pg_guard.go's composePostgresMajor on the container-based
// installer, which parses the real compose file instead of hardcoding a second copy.
func bundledPostgresMajorVersion(home string) (int, error) {
	out, err := exec.Command(postgresExePath(home), "--version").Output()
	if err != nil {
		return 0, fmt.Errorf("running postgres.exe --version: %w", err)
	}
	return parsePostgresVersionOutput(string(out))
}

// parsePgVersionFileContent extracts the major version number from a data directory's own
// PG_VERSION file content (PostgreSQL itself writes this file at initdb time — just the bare
// major version number, e.g. "16" or "18", with a trailing newline). Pure/testable.
func parsePgVersionFileContent(content string) (int, error) {
	trimmed := strings.TrimSpace(content)
	major, err := strconv.Atoi(trimmed)
	if err != nil {
		return 0, fmt.Errorf("parsing PG_VERSION content %q: %w", trimmed, err)
	}
	return major, nil
}

// existingPgMajorVersion reads the major version PostgreSQL was initialized with, from the
// on-disk data directory's own PG_VERSION file (see pgVersionMarkerPath). Only meaningful when
// !isFirstRun(home) — a fresh install has no such file yet.
func existingPgMajorVersion(home string) (int, error) {
	data, err := os.ReadFile(pgVersionMarkerPath(home))
	if err != nil {
		return 0, fmt.Errorf("reading %s: %w", pgVersionMarkerPath(home), err)
	}
	return parsePgVersionFileContent(string(data))
}
