// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// A PostgreSQL major upgrade, done the way the PostgreSQL docs describe a dump/restore upgrade
// ("Upgrading a PostgreSQL Cluster"): the previous major's server runs against the existing data
// directory, the NEW major's pg_dump reads it, and the new major's server gets it back with
// pg_restore, then ANALYZE. pg_upgrade is not an option here: on Windows it needs an
// administrator account, and this launcher never elevates.
//
// The new cluster is built in pgdata-new, beside pgdata, and only moved into place once every
// table's row count and content checksum match the old server's. The swap is two renames:
// pgdata -> pgdata-pg<old>, then pgdata-new -> pgdata. A marker file, written before the first
// rename, lets the next launch finish a swap a crash interrupted (finishPgDataSwap). A failure
// before the marker leaves pgdata exactly as it was, and the next launch simply tries again.
// pgdata-pg<old> is kept, like the old volume on Linux: nothing deletes the user's data for them.

// pgFingerprintSQL returns one "table|rows|md5" line per public table, in a stable order. The
// md5 covers every row's text form sorted with the C collation, so the comparison doesn't depend
// on either server's default collation. Kept identical to installer/pg_migrate.go's copy (a
// separate Go module, see ports.go's findAvailablePort for the same trade-off); a test fails if
// the two drift apart.
const pgFingerprintSQL = `SELECT tablename,
       (xpath('/row/n/text()', x))[1]::text,
       (xpath('/row/h/text()', x))[1]::text
FROM (SELECT tablename,
             query_to_xml(format(
               'SELECT count(*) AS n, md5(coalesce(string_agg(t::text, ''|'' ORDER BY t::text COLLATE "C"), '''')) AS h FROM public.%I t',
               tablename), false, true, '') AS x
      FROM pg_tables WHERE schemaname = 'public') s
ORDER BY tablename COLLATE "C"`

// errSwapIncomplete marks a failure after pgdata was moved aside: the data is safe in
// pgdata-pg<old> and the verified upgrade in pgdata-new, and the next launch finishes the swap.
var errSwapIncomplete = errors.New("the upgrade was verified but not yet moved into place; the app finishes it the next time it opens")

// pgDataRenameAttempts/pgDataRenameDelay retry the swap's directory renames: on Windows an
// antivirus scan can hold a file open for a moment after the server that wrote it has exited,
// and a rename of its directory fails until it lets go. Variables, like renameDir, only so tests
// can make a rename fail without waiting.
var (
	pgDataRenameAttempts = 10
	pgDataRenameDelay    = 500 * time.Millisecond
	renameDir            = os.Rename
)

// previousPgsqlDir is where the package bundles the previous major's binaries for this upgrade
// (build-installer.yml's packaging step), e.g. <pkgRoot>\pgsql18.
func previousPgsqlDir(pkgRoot string, major int) string {
	return filepath.Join(pkgRoot, fmt.Sprintf("pgsql%d", major))
}

// stagedPreviousPgsqlDir is where those binaries are copied to run (the package's own directory
// can't execute them in place, see pgBinDir). Removed once the upgrade succeeds.
func stagedPreviousPgsqlDir(home string, major int) string {
	return filepath.Join(dataDir(home), fmt.Sprintf("pgsql%d", major))
}

// pgDataNewDir is where the new major's cluster is built before the swap.
func pgDataNewDir(home string) string { return filepath.Join(dataDir(home), "pgdata-new") }

// pgDataOldDir is where the previous major's data directory is kept after the swap.
func pgDataOldDir(home string, major int) string {
	return filepath.Join(dataDir(home), fmt.Sprintf("pgdata-pg%d", major))
}

// pgDataSwapMarker exists from the moment pgdata-new is verified until the swap is complete.
func pgDataSwapMarker(home string) string { return filepath.Join(dataDir(home), "pgdata-new.verified") }

// pgMigrationLogDir keeps each server's logs during the upgrade apart from the app's own.
func pgMigrationLogDir(home string, major int) string {
	return filepath.Join(logDir(home), "pg-migration", fmt.Sprintf("pg%d", major))
}

// pgMigrationDumpPath names the dump the upgrade keeps, e.g. pre-pg19-from-pg18-20261219-093000.dump,
// matching the container installer's naming.
func pgMigrationDumpPath(home string, from, to int, now time.Time) string {
	return filepath.Join(dataDir(home), "backups",
		fmt.Sprintf("pre-pg%d-from-pg%d-%s.dump", to, from, now.Format("20060102-150405")))
}

// pgClientArgs connects a client tool to the app's database on the local server at port.
func pgClientArgs(port int, extra ...string) []string {
	return append([]string{"-h", "127.0.0.1", "-p", fmt.Sprintf("%d", port), "-U", pgSuperuser, "-d", pgDatabaseName}, extra...)
}

func buildPgDumpArgs(port int, dumpPath string) []string {
	return pgClientArgs(port, "-Fc", "--quote-all-identifiers", "-f", dumpPath)
}

// buildPgRestoreArgs restores into the freshly created, empty database in one transaction, so a
// failure leaves nothing half restored.
func buildPgRestoreArgs(port int, dumpPath string) []string {
	return pgClientArgs(port, "--no-owner", "--no-privileges", "--single-transaction", "--exit-on-error", dumpPath)
}

// buildPsqlArgs runs one SQL statement, writing its unaligned, tuples-only output to outPath
// (psql's -o) so it can be read back after the command's own log is written.
func buildPsqlArgs(port int, sql, outPath string) []string {
	return pgClientArgs(port, "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql, "-o", outPath)
}

// pgDataAction is what preparePgData does with an existing data directory.
type pgDataAction int

const (
	pgDataUpToDate pgDataAction = iota
	pgDataMigrate
	pgDataRefuse
)

// planPgData decides from the data directory's major, the bundled server's major, and whether
// the package bundles the data directory's major too. Only an upgrade with those binaries at hand
// can migrate; a downgrade, or a major this package can't run, is refused untouched.
func planPgData(existing, bundled int, previousBundled bool) pgDataAction {
	switch {
	case existing == bundled:
		return pgDataUpToDate
	case existing < bundled && previousBundled:
		return pgDataMigrate
	default:
		return pgDataRefuse
	}
}

// compareFingerprints lists every difference between the old and new servers' fingerprints
// (pgFingerprintSQL output). An empty old fingerprint is itself an error: the query must at least
// return the app's own tables. A copy of installer/pg_migrate.go's (a separate module):
// TestCompareFingerprintsMatchesInstaller keeps the two identical, and both run the shared cases
// in installer/testdata/fingerprint_cases.json.
func compareFingerprints(oldFP, newFP string) []string {
	oldFP, newFP = strings.TrimSpace(oldFP), strings.TrimSpace(newFP)
	if oldFP == "" {
		return []string{"the old database returned no tables"}
	}
	parse := func(fp string) (map[string]string, []string) {
		rows, order := map[string]string{}, []string{}
		for _, line := range strings.Split(fp, "\n") {
			table, rest, _ := strings.Cut(line, "|")
			rows[table] = rest
			order = append(order, table)
		}
		return rows, order
	}
	oldRows, oldOrder := parse(oldFP)
	newRows, newOrder := parse(newFP)
	var diffs []string
	for _, table := range oldOrder {
		if got, ok := newRows[table]; !ok {
			diffs = append(diffs, table+": missing after restore")
		} else if got != oldRows[table] {
			diffs = append(diffs, table+": rows or content differ")
		}
	}
	for _, table := range newOrder {
		if _, ok := oldRows[table]; !ok {
			diffs = append(diffs, table+": not in the old database")
		}
	}
	return diffs
}

func pathExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

// renameWithRetry renames a directory, retrying while Windows still holds a file in it open.
func renameWithRetry(from, to string) error {
	var err error
	for attempt := 1; attempt <= pgDataRenameAttempts; attempt++ {
		if err = renameDir(from, to); err == nil {
			return nil
		}
		if attempt < pgDataRenameAttempts {
			time.Sleep(pgDataRenameDelay)
		}
	}
	return err
}

// preparePgData makes sure pgdata can be served by the bundled server, before anything starts
// it: it finishes a swap a crash interrupted, then upgrades a data directory left by the
// previous PostgreSQL major. A fresh install, or data already on the bundled major, passes
// through untouched. report, when set, shows progress on the loading screen.
func preparePgData(pkgRoot, home string, report func(string)) error {
	if err := finishPgDataSwap(home); err != nil {
		return fmt.Errorf("finishing an interrupted database upgrade: %w", err)
	}
	if isFirstRun(home) {
		return nil
	}

	existing, err := existingPgMajorVersion(home)
	if err != nil {
		return fmt.Errorf("could not determine the existing database's PostgreSQL version: %w", err)
	}
	bundled, err := bundledPostgresMajorVersion(home)
	if err != nil {
		return fmt.Errorf("could not determine the bundled PostgreSQL version: %w", err)
	}

	previousBundled := pathExists(filepath.Join(previousPgsqlDir(pkgRoot, existing), "bin", "postgres.exe"))
	switch planPgData(existing, bundled, previousBundled) {
	case pgDataUpToDate:
		return nil
	case pgDataMigrate:
		if report != nil {
			report(fmt.Sprintf("Upgrading the local database to PostgreSQL %d (once, please wait)…", bundled))
		}
		err := migratePgData(pkgRoot, home, existing, bundled)
		if errors.Is(err, errSwapIncomplete) {
			return fmt.Errorf("upgrading the database from PostgreSQL %d to %d: %w", existing, bundled, err)
		}
		if err != nil {
			return fmt.Errorf("upgrading the database from PostgreSQL %d to %d failed. Your data in %s "+
				"has not been changed, and the app will try again the next time it opens. Details: %w",
				existing, bundled, pgDataDir(home), err)
		}
		return nil
	}
	// The Microsoft Store replaces the previous package on update, so there is no old version
	// left to reopen and take a backup with: the message can only point at support.
	return fmt.Errorf(
		"this version bundles PostgreSQL %d, but your existing data at %s was created with "+
			"PostgreSQL %d, which it cannot upgrade. It refuses to start against it to avoid "+
			"corrupting it. Nothing has been touched or deleted. Contact support with this message",
		bundled, pgDataDir(home), existing,
	)
}

// finishPgDataSwap completes a swap a previous launch started: with the marker present and no
// cluster left in pgdata, the verified pgdata-new moves in. With a cluster still (or already) in
// pgdata, only the marker goes: either the swap finished, or it never started and the upgrade
// runs again from the untouched pgdata.
func finishPgDataSwap(home string) error {
	marker := pgDataSwapMarker(home)
	if !pathExists(marker) {
		return nil
	}
	if isFirstRun(home) {
		// ensureDataDirs recreates an empty pgdata on every launch; os.Remove refuses a
		// non-empty one, so this can never discard data.
		if err := os.Remove(pgDataDir(home)); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("clearing the empty %s: %w", pgDataDir(home), err)
		}
		if err := renameWithRetry(pgDataNewDir(home), pgDataDir(home)); err != nil {
			return fmt.Errorf("moving the upgraded database into place: %w", err)
		}
	}
	return os.Remove(marker)
}

// withServer starts c on a free port, runs fn against it and stops it again, reporting a failed
// stop too: the swap can't rename a directory a running server holds.
func withServer(c pgCluster, fn func(port int) error) error {
	port := findAvailablePort(defaultPostgresPort)
	if err := c.startAndWait(port); err != nil {
		return err
	}
	runErr := fn(port)
	return errors.Join(runErr, c.stop())
}

// runClient runs one of the bundled client tools (pg_dump, pg_restore, psql), logging into
// logDir. Bounded by migrationTimeout, not processTimeout: a dump or restore scales with the
// data, unlike the quick server commands.
func runClient(home, logDir, tool string, args ...string) error {
	client := pgCluster{binDir: pgBinDir(home), logDir: logDir}
	return capturedCommand{exe: client.exe(tool), args: args, logPath: client.logPath(tool + ".log"), timeout: migrationTimeout}.run()
}

// readFingerprint runs pgFingerprintSQL against the server at port.
func readFingerprint(home, logDir string, port int) (string, error) {
	out := filepath.Join(logDir, "fingerprint.txt")
	if err := runClient(home, logDir, "psql", buildPsqlArgs(port, pgFingerprintSQL, out)...); err != nil {
		return "", err
	}
	data, err := os.ReadFile(out)
	return string(data), err
}

// migratePgData upgrades pgdata from major `from` to the bundled major `to` (see the top of this
// file for the sequence and why each step is safe to interrupt).
func migratePgData(pkgRoot, home string, from, to int) error {
	oldDir := pgDataOldDir(home, from)
	if pathExists(oldDir) {
		return fmt.Errorf("%s already exists; move it elsewhere, then reopen the app", oldDir)
	}
	staged := stagedPreviousPgsqlDir(home, from)
	oldServer := pgCluster{binDir: filepath.Join(staged, "bin"), dataDir: pgDataDir(home), logDir: pgMigrationLogDir(home, from)}
	newServer := pgCluster{binDir: pgBinDir(home), dataDir: pgDataNewDir(home), logDir: pgMigrationLogDir(home, to)}

	// A previous attempt may have left a server running on pgdata-new, or files in it.
	if err := newServer.stopOrphan(); err != nil {
		return err
	}
	if err := os.RemoveAll(newServer.dataDir); err != nil {
		return fmt.Errorf("clearing a previous attempt's %s: %w", newServer.dataDir, err)
	}
	if err := os.RemoveAll(staged); err != nil {
		return fmt.Errorf("clearing %s: %w", staged, err)
	}
	if err := copyTree(previousPgsqlDir(pkgRoot, from), staged, nil); err != nil {
		return fmt.Errorf("staging PostgreSQL %d: %w", from, err)
	}
	dumpPath := pgMigrationDumpPath(home, from, to, time.Now())
	if err := os.MkdirAll(filepath.Dir(dumpPath), 0o755); err != nil {
		return fmt.Errorf("creating the backups directory: %w", err)
	}

	var oldFP, newFP string
	if err := withServer(oldServer, func(port int) (err error) {
		if oldFP, err = readFingerprint(home, oldServer.logDir, port); err != nil {
			return err
		}
		return runClient(home, oldServer.logDir, "pg_dump", buildPgDumpArgs(port, dumpPath)...)
	}); err != nil {
		return fmt.Errorf("reading the PostgreSQL %d database: %w", from, err)
	}

	if err := newServer.initdb(); err != nil {
		return err
	}
	if err := withServer(newServer, func(port int) (err error) {
		if err = newServer.createAppDatabase(port); err != nil {
			return err
		}
		if err = runClient(home, newServer.logDir, "pg_restore", buildPgRestoreArgs(port, dumpPath)...); err != nil {
			return err
		}
		analyze := filepath.Join(newServer.logDir, "analyze.txt")
		if err = runClient(home, newServer.logDir, "psql", buildPsqlArgs(port, "ANALYZE", analyze)...); err != nil {
			return err
		}
		newFP, err = readFingerprint(home, newServer.logDir, port)
		return err
	}); err != nil {
		return fmt.Errorf("restoring into PostgreSQL %d: %w", to, err)
	}
	if diffs := compareFingerprints(oldFP, newFP); len(diffs) > 0 {
		return fmt.Errorf("the restored data differs: %s", strings.Join(diffs, "; "))
	}

	if err := os.WriteFile(pgDataSwapMarker(home), nil, 0o644); err != nil {
		return fmt.Errorf("recording the verified upgrade: %w", err)
	}
	if err := renameWithRetry(pgDataDir(home), oldDir); err != nil {
		_ = os.Remove(pgDataSwapMarker(home))
		return fmt.Errorf("moving the PostgreSQL %d data aside: %w", from, err)
	}
	if err := finishPgDataSwap(home); err != nil {
		return fmt.Errorf("%w: %w", errSwapIncomplete, err)
	}
	// The previous major's binaries are only needed for this upgrade.
	_ = os.RemoveAll(staged)
	return nil
}
