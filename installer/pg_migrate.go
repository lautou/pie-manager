// SPDX-License-Identifier: AGPL-3.0-or-later

// Automatic PostgreSQL major-version migration: dump the old server, restore into the new one.

package main

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// The migration follows PostgreSQL's documented dump-and-restore upgrade, in its "both servers
// in parallel" form: the old and new servers run side by side and the NEW version's pg_dump reads
// the old server ("use the pg_dump and pg_dumpall programs from the newer version"). Deliberate
// differences from that procedure, both because this app has one database and one role:
//   - pg_dump of that database instead of pg_dumpall: the new container's entrypoint recreates the
//     role from the same POSTGRES_USER/POSTGRES_PASSWORD, and restoring roles would collide with it;
//   - restore with --no-owner --no-privileges, like the app's own backup restore.
// Statistics are not in a pg_dump by default, hence the ANALYZE after the restore.

const (
	// pgVolumeMount is where the data volume goes since PostgreSQL 19: the image's own layout,
	// PGDATA left at its default /var/lib/postgresql/<major>/docker.
	pgVolumeMount = "/var/lib/postgresql"
	// pgLegacyDataMount is where it went up to PostgreSQL 18, with PGDATA pinned to it.
	pgLegacyDataMount  = "/var/lib/postgresql/data"
	pgMigrationNetwork = "pie-manager-pgmigrate"
	pgMigrationOldName = "pie-manager-pgmigrate-old"
	pgMigrationNewName = "pie-manager-pgmigrate-new"
	// pgMigrationNewHost reaches the new server from inside its own container, over TCP: its
	// entrypoint first runs a socket-only init server, which must not count as ready.
	pgMigrationNewHost      = "127.0.0.1"
	pgMigrationDumpInside   = "/tmp/migration.dump"
	pgMigrationReadyTimeout = 180 * time.Second
)

// pgFingerprintSQL returns one "table|rows|md5" line per public table, in a stable order. The
// md5 covers every row's text form sorted with the C collation, so the comparison doesn't depend
// on either server's default collation.
const pgFingerprintSQL = `SELECT tablename,
       (xpath('/row/n/text()', x))[1]::text,
       (xpath('/row/h/text()', x))[1]::text
FROM (SELECT tablename,
             query_to_xml(format(
               'SELECT count(*) AS n, md5(coalesce(string_agg(t::text, ''|'' ORDER BY t::text COLLATE "C"), '''')) AS h FROM public.%I t',
               tablename), false, true, '') AS x
      FROM pg_tables WHERE schemaname = 'public') s
ORDER BY tablename COLLATE "C"`

// pgCredentials are the values compose-prod.yaml passes to the postgres container, read from the
// install directory's .env with compose's own defaults.
type pgCredentials struct {
	User, Password, Database string
}

// pgMigrationPlan describes one migration: which volume and image hold the data today, and which
// the new compose file expects.
type pgMigrationPlan struct {
	OldMajor, NewMajor   string
	OldVolume, NewVolume string
	OldMount, NewMount   string
	OldImage, NewImage   string
}

// composeProjectName returns compose's top-level `name:` (e.g. "pie-manager"), or "".
func composeProjectName(compose []byte) string {
	m := regexp.MustCompile(`(?m)^name:\s*(\S+)`).FindSubmatch(compose)
	if m == nil {
		return ""
	}
	return string(m[1])
}

// composePgVolume returns the named volume holding the postgres data (e.g. "postgres19_data")
// and where it is mounted (pgVolumeMount or pgLegacyDataMount), or two empty strings.
func composePgVolume(compose []byte) (key, mount string) {
	m := regexp.MustCompile(`(?m)^\s*-\s*(\w+):(` + regexp.QuoteMeta(pgVolumeMount) + `(?:/data)?)\s*$`).FindSubmatch(compose)
	if m == nil {
		return "", ""
	}
	return string(m[1]), string(m[2])
}

// composePgVolumeName is the podman volume compose creates for that key: "<project>_<key>".
func composePgVolumeName(compose []byte) string {
	project := composeProjectName(compose)
	key, _ := composePgVolume(compose)
	if project == "" || key == "" {
		return ""
	}
	return project + "_" + key
}

// composePgVersionFile is the path of PG_VERSION inside compose's data volume: at its root in the
// legacy layout, under <major>/docker in the image's own layout. "" when compose has neither.
func composePgVersionFile(compose []byte) string {
	switch _, mount := composePgVolume(compose); mount {
	case pgLegacyDataMount:
		return "PG_VERSION"
	case pgVolumeMount:
		return composePostgresMajor(compose) + "/docker/PG_VERSION"
	}
	return ""
}

// pgDataEnv is the PGDATA override a server needs for its mount: only the legacy layout pins it.
func pgDataEnv(mount string) []string {
	if mount == pgLegacyDataMount {
		return []string{"-e", "PGDATA=" + pgLegacyDataMount}
	}
	return nil
}

// envValue returns key's value from .env content, or def when it is absent or empty.
func envValue(env, key, def string) string {
	for _, line := range strings.Split(env, "\n") {
		k, v, ok := strings.Cut(strings.TrimSpace(line), "=")
		if ok && k == key && v != "" {
			return v
		}
	}
	return def
}

// readPgCredentials reads the database credentials from the install directory's .env, falling
// back to compose-prod.yaml's own defaults (the installer never writes them itself).
func readPgCredentials(target string) pgCredentials {
	data, _ := os.ReadFile(filepath.Join(target, ".env"))
	env := string(data)
	return pgCredentials{
		User:     envValue(env, "POSTGRES_USER", "pie"),
		Password: envValue(env, "POSTGRES_PASSWORD", "pie_password"),
		Database: envValue(env, "POSTGRES_DB", "pie_db"),
	}
}

// planPostgresMigration decides whether the installed compose file's data volume, initialized on
// oldMajor, must be migrated before newCompose can start. It returns (nil, nil) when there is
// nothing to migrate: a fresh install, an unreadable volume, or the same major on both sides.
// Errors mean an automatic migration isn't possible and nothing must be changed.
func planPostgresMigration(oldCompose, newCompose []byte, oldMajor string) (*pgMigrationPlan, error) {
	newMajor := composePostgresMajor(newCompose)
	if !postgresMajorMismatch(oldMajor, newMajor) {
		return nil, nil
	}
	_, oldMount := composePgVolume(oldCompose)
	_, newMount := composePgVolume(newCompose)
	plan := &pgMigrationPlan{
		OldMajor:  oldMajor,
		NewMajor:  newMajor,
		OldVolume: composePgVolumeName(oldCompose),
		NewVolume: composePgVolumeName(newCompose),
		OldMount:  oldMount,
		NewMount:  newMount,
		OldImage:  composeImageRef(oldCompose, "postgres"),
		NewImage:  composeImageRef(newCompose, "postgres"),
	}
	switch {
	case majorLess(newMajor, oldMajor):
		return nil, fmt.Errorf("the data is on PostgreSQL %s, newer than this release's PostgreSQL %s", oldMajor, newMajor)
	case plan.OldVolume == "" || plan.NewVolume == "" || plan.OldImage == "" || plan.NewImage == "":
		return nil, fmt.Errorf("could not read the PostgreSQL volume and image from the compose files")
	case plan.OldVolume == plan.NewVolume:
		return nil, fmt.Errorf("the new release reuses volume %s, so the old data can't be kept aside", plan.OldVolume)
	}
	return plan, nil
}

// majorLess compares two major version strings numerically ("9" < "18").
func majorLess(a, b string) bool {
	if len(a) != len(b) {
		return len(a) < len(b)
	}
	return a < b
}

// pgMigrationDumpName names the dump kept in the install directory's backups folder.
func pgMigrationDumpName(plan *pgMigrationPlan, now time.Time) string {
	return fmt.Sprintf("pre-pg%s-from-pg%s-%s.dump", plan.NewMajor, plan.OldMajor, now.Format("20060102-150405"))
}

// compareFingerprints lists every difference between the old and new servers' fingerprints
// (pgFingerprintSQL output). An empty old fingerprint is itself an error: the query must at least
// see alembic_version, so an empty result means it didn't run.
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

// --- Process glue below: runs podman, covered by the CI upgrade test, never by mocks. ---

// migratePostgresIfNeeded checks the installed compose file's data volume and, when its major
// version differs from the new release's, migrates it before anything else changes. canMigrate is
// false when the new application images could not be pulled: the old application would then face a
// new server it can't back up, so the install stops instead.
func migratePostgresIfNeeded(composeCmd, target string, canMigrate bool) error {
	oldComposePath := filepath.Join(target, "compose-prod.yaml")
	oldCompose, err := os.ReadFile(oldComposePath)
	if err != nil {
		return nil // nothing installed here yet
	}
	oldMajor := pgVersionMajor(composePgVolumeName(oldCompose), composePgVersionFile(oldCompose))
	plan, err := planPostgresMigration(oldCompose, composeProd, oldMajor)
	if err != nil {
		printManualMigration(err, composePgVolumeName(oldCompose))
		return err
	}
	if plan == nil {
		return nil
	}
	if !canMigrate {
		fmt.Printf("\n✗ PostgreSQL %s → %s needs the new application images, which could not be "+
			"downloaded.\n  Nothing has been changed. Check your connection and re-run the installer.\n",
			plan.OldMajor, plan.NewMajor)
		return fmt.Errorf("new images unavailable for the PostgreSQL migration")
	}
	return runPostgresMigration(plan, readPgCredentials(target), composeCmd, oldComposePath, target)
}

// printManualMigration explains what to do when the migration can't be automatic.
func printManualMigration(reason error, volume string) {
	fmt.Printf("\n✗ PostgreSQL can't be migrated automatically: %v.\n", reason)
	fmt.Println("  Nothing has been changed. Manual migration:")
	fmt.Println("    1. In the installed PIE Manager, go to Administration système →")
	fmt.Println("       Télécharger une sauvegarde, and keep the file.")
	fmt.Println("    2. Stop PIE Manager, then remove the old database:")
	fmt.Printf("         podman volume rm %s\n", volume)
	fmt.Println("    3. Re-run this installer, then restore the backup from")
	fmt.Println("       Administration système → Restaurer une sauvegarde.")
}

// runPostgresMigration performs plan. The old volume is only ever read: on any failure the
// installed version still runs on it unchanged, and the error says so.
func runPostgresMigration(plan *pgMigrationPlan, creds pgCredentials, composeCmd, oldComposePath, target string) error {
	fmt.Printf("\nMigrating the database from PostgreSQL %s to %s.\n", plan.OldMajor, plan.NewMajor)
	fmt.Printf("  Your current data stays untouched in volume %s.\n", plan.OldVolume)

	step := func(label string) { fmt.Printf("  %s... ", label) }
	fail := func(err error) error {
		fmt.Printf("FAILED\n\n✗ %v\n", err)
		fmt.Printf("  The installed version is unchanged and still uses %s: run `pie-manager start`.\n", plan.OldVolume)
		return err
	}

	step("Stopping PIE Manager")
	composeDown(composeCmd, oldComposePath)
	cleanupPgMigration()
	defer cleanupPgMigration()
	fmt.Println("OK")

	step("Starting both database servers")
	// The new volume belongs to no installed version yet (VERSION still names the old release),
	// so a leftover from an interrupted attempt is safe to drop.
	_ = exec.Command("podman", "volume", "rm", "-f", plan.NewVolume).Run()
	if err := podmanRun("network", "create", pgMigrationNetwork); err != nil {
		return fail(err)
	}
	oldArgs := append([]string{"run", "-d", "--name", pgMigrationOldName, "--network", pgMigrationNetwork,
		"-v", plan.OldVolume + ":" + plan.OldMount}, pgDataEnv(plan.OldMount)...)
	if err := podmanRun(append(oldArgs, plan.OldImage)...); err != nil {
		return fail(err)
	}
	newArgs := append([]string{"run", "-d", "--name", pgMigrationNewName, "--network", pgMigrationNetwork,
		"-e", "POSTGRES_USER=" + creds.User, "-e", "POSTGRES_PASSWORD=" + creds.Password,
		"-e", "POSTGRES_DB=" + creds.Database, "-v", plan.NewVolume + ":" + plan.NewMount},
		pgDataEnv(plan.NewMount)...)
	if err := podmanRun(append(newArgs, plan.NewImage)...); err != nil {
		return fail(err)
	}
	for _, host := range []string{pgMigrationOldName, pgMigrationNewHost} {
		if err := waitPgReady(creds, host); err != nil {
			return fail(err)
		}
	}
	fmt.Println("OK")

	step("Reading the current data")
	oldFP, err := pgExec(creds, pgMigrationOldName, "psql", "-At", "-c", pgFingerprintSQL)
	if err != nil {
		return fail(err)
	}
	fmt.Println("OK")

	step("Dumping it with pg_dump " + plan.NewMajor)
	if _, err := pgExec(creds, pgMigrationOldName, "pg_dump", "-Fc", "--quote-all-identifiers",
		"-f", pgMigrationDumpInside); err != nil {
		return fail(err)
	}
	backups := filepath.Join(target, "backups")
	dumpPath := filepath.Join(backups, pgMigrationDumpName(plan, time.Now()))
	if err := os.MkdirAll(backups, 0o755); err != nil {
		return fail(err)
	}
	if err := podmanRun("cp", pgMigrationNewName+":"+pgMigrationDumpInside, dumpPath); err != nil {
		return fail(err)
	}
	fmt.Printf("OK (%s)\n", dumpPath)

	step("Restoring it into PostgreSQL " + plan.NewMajor)
	if _, err := pgExec(creds, pgMigrationNewHost, "pg_restore", "--no-owner", "--no-privileges",
		"--single-transaction", "--exit-on-error", pgMigrationDumpInside); err != nil {
		return fail(err)
	}
	if _, err := pgExec(creds, pgMigrationNewHost, "psql", "-c", "ANALYZE"); err != nil {
		return fail(err)
	}
	fmt.Println("OK")

	step("Checking every table")
	newFP, err := pgExec(creds, pgMigrationNewHost, "psql", "-At", "-c", pgFingerprintSQL)
	if err != nil {
		return fail(err)
	}
	if diffs := compareFingerprints(oldFP, newFP); len(diffs) > 0 {
		return fail(fmt.Errorf("the restored data differs: %s", strings.Join(diffs, "; ")))
	}
	fmt.Printf("OK (%d tables identical)\n", strings.Count(strings.TrimSpace(oldFP), "\n")+1)

	fmt.Printf("  Database migrated. The old volume %s is kept; remove it once you're satisfied:\n", plan.OldVolume)
	fmt.Printf("    podman volume rm %s\n\n", plan.OldVolume)
	return nil
}

// composeDown stops a compose stack, keeping its volumes.
func composeDown(composeCmd, composePath string) {
	parts := strings.Fields(composeCmd)
	down := exec.Command(parts[0], append(parts[1:], "-f", composePath, "down")...)
	down.Dir = filepath.Dir(composePath)
	down.Stdout = io.Discard
	down.Stderr = io.Discard
	down.Run() //nolint:errcheck
}

// cleanupPgMigration removes the migration's temporary containers and network. --volumes only
// removes their anonymous volumes (the legacy-layout image's VOLUME), never a named one.
func cleanupPgMigration() {
	_ = exec.Command("podman", "rm", "-f", "--volumes", pgMigrationOldName, pgMigrationNewName).Run()
	_ = exec.Command("podman", "network", "rm", "-f", pgMigrationNetwork).Run()
}

// podmanRun runs one podman command, returning its output in the error when it fails.
func podmanRun(args ...string) error {
	if out, err := exec.Command("podman", args...).CombinedOutput(); err != nil {
		return fmt.Errorf("podman %s: %v: %s", args[0], err, strings.TrimSpace(string(out)))
	}
	return nil
}

// pgExec runs a PostgreSQL client tool against host's database, inside the new server's
// container (so always the new version's client), and returns its stdout.
func pgExec(creds pgCredentials, host, tool string, args ...string) (string, error) {
	cmd := exec.Command("podman", append([]string{"exec", "-e", "PGPASSWORD=" + creds.Password,
		pgMigrationNewName, tool, "-h", host, "-U", creds.User, "-d", creds.Database}, args...)...)
	var stderr strings.Builder
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("%s: %v: %s", tool, err, strings.TrimSpace(stderr.String()))
	}
	return string(out), nil
}

// waitPgReady polls pg_isready against host until it accepts connections.
func waitPgReady(creds pgCredentials, host string) error {
	deadline := time.Now().Add(pgMigrationReadyTimeout)
	for time.Now().Before(deadline) {
		if _, err := pgExec(creds, host, "pg_isready"); err == nil {
			return nil
		}
		time.Sleep(2 * time.Second)
	}
	return fmt.Errorf("PostgreSQL on %s did not become ready within %s", host, pgMigrationReadyTimeout)
}
