// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// fakePgTools are shell stand-ins for the PostgreSQL tools the upgrade runs. The fake server
// records its pid in its data directory and the fake pg_ctl kills it, so no process outlives a
// test; the fake psql writes whatever fingerprint.txt beside the bin directory holds, so two
// servers with the same file look identical.
func fakePgTools(major int) map[string]string {
	return map[string]string{
		"postgres": fmt.Sprintf(`[ "$1" = --version ] && { echo "postgres (PostgreSQL) %d.1"; exit 0; }
echo $$ > "$2/fake.pid"; exec sleep 30`, major),
		"pg_ctl":     `kill "$(cat "$2/fake.pid")" 2>/dev/null; exit 0`,
		"pg_isready": "exit 0",
		"initdb":     fmt.Sprintf(`mkdir -p "$2" && echo %d > "$2/PG_VERSION"`, major),
		"createdb":   "exit 0",
		"pg_dump":    `while [ $# -gt 0 ]; do [ "$1" = -f ] && echo dump > "$2"; shift; done`,
		"pg_restore": "exit 0",
		"psql": `bin=$(dirname "$0")
while [ $# -gt 0 ]; do [ "$1" = -o ] && cat "$bin/../fingerprint.txt" > "$2"; shift; done`,
	}
}

// installFakePg writes tools into binDir, with overrides replacing individual scripts, and the
// fingerprint its psql reports.
func installFakePg(t *testing.T, binDir string, major int, fingerprint string, overrides map[string]string) {
	t.Helper()
	tools := fakePgTools(major)
	for tool, script := range overrides {
		tools[tool] = script
	}
	for tool, script := range tools {
		writeFakeExecutable(t, filepath.Join(binDir, tool+".exe"), script)
	}
	writeTestFile(t, filepath.Join(binDir, "..", "fingerprint.txt"), fingerprint)
}

// upgradeFixture is a home with a PG18 pgdata and the bundled PG19 tools, plus a package
// bundling the PG18 binaries.
type upgradeFixture struct {
	home, pkgRoot string
}

const testFingerprint = "portfolios|2|abc\ntransactions|5|def\n"

func newUpgradeFixture(t *testing.T, appOverrides map[string]string) upgradeFixture {
	t.Helper()
	f := upgradeFixture{home: t.TempDir(), pkgRoot: t.TempDir()}
	installFakePg(t, pgBinDir(f.home), 19, testFingerprint, appOverrides)
	installFakePg(t, filepath.Join(previousPgsqlDir(f.pkgRoot, 18), "bin"), 18, "", nil)
	writeTestFile(t, pgVersionMarkerPath(f.home), "18\n")
	writeTestFile(t, filepath.Join(pgDataDir(f.home), "base", "data"), "old-data")
	return f
}

func readTrimmed(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(string(data))
}

func TestMigrationPathBuilders(t *testing.T) {
	home, pkgRoot := `C:\Users\pie`, `C:\pkg`
	cases := map[string]struct{ got, want string }{
		"previousPgsqlDir":       {previousPgsqlDir(pkgRoot, 18), filepath.Join(pkgRoot, "pgsql18")},
		"stagedPreviousPgsqlDir": {stagedPreviousPgsqlDir(home, 18), filepath.Join(home, "PieManager", "pgsql18")},
		"pgDataNewDir":           {pgDataNewDir(home), filepath.Join(home, "PieManager", "pgdata-new")},
		"pgDataOldDir":           {pgDataOldDir(home, 18), filepath.Join(home, "PieManager", "pgdata-pg18")},
		"pgDataSwapMarker":       {pgDataSwapMarker(home), filepath.Join(home, "PieManager", "pgdata-new.verified")},
		"pgMigrationLogDir":      {pgMigrationLogDir(home, 19), filepath.Join(home, "PieManager", "logs", "pg-migration", "pg19")},
		"pgMigrationDumpPath": {
			pgMigrationDumpPath(home, 18, 19, time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC)),
			filepath.Join(home, "PieManager", "backups", "pre-pg19-from-pg18-20260304-050607.dump"),
		},
	}
	for name, c := range cases {
		if c.got != c.want {
			t.Errorf("%s = %q, want %q", name, c.got, c.want)
		}
	}
}

func TestClientArgBuilders(t *testing.T) {
	conn := "-h 127.0.0.1 -p 15433 -U pie -d pie_db "
	cases := map[string]struct {
		got  []string
		want string
	}{
		"pg_dump":    {buildPgDumpArgs(15433, "x.dump"), conn + "-Fc --quote-all-identifiers -f x.dump"},
		"pg_restore": {buildPgRestoreArgs(15433, "x.dump"), conn + "--no-owner --no-privileges --single-transaction --exit-on-error x.dump"},
		"psql":       {buildPsqlArgs(15433, "ANALYZE", "out.txt"), conn + "-X -At -v ON_ERROR_STOP=1 -c ANALYZE -o out.txt"},
	}
	for name, c := range cases {
		if got := strings.Join(c.got, " "); got != c.want {
			t.Errorf("%s args = %q, want %q", name, got, c.want)
		}
	}
}

func TestPlanPgData(t *testing.T) {
	cases := []struct {
		name             string
		existing, bundle int
		previousBundled  bool
		want             pgDataAction
	}{
		{"same major", 19, 19, false, pgDataUpToDate},
		{"upgrade with the old binaries", 18, 19, true, pgDataMigrate},
		{"upgrade without them", 16, 19, false, pgDataRefuse},
		{"downgrade", 20, 19, true, pgDataRefuse},
	}
	for _, c := range cases {
		if got := planPgData(c.existing, c.bundle, c.previousBundled); got != c.want {
			t.Errorf("%s: planPgData() = %v, want %v", c.name, got, c.want)
		}
	}
}

// TestCompareFingerprints runs the container installer's shared cases
// (installer/testdata/fingerprint_cases.json) against this module's copy of the function.
func TestCompareFingerprints(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "testdata", "fingerprint_cases.json"))
	if err != nil {
		t.Skipf("installer test data not available: %v", err)
	}
	var cases []struct {
		Name, Old, New string
		Want           []string
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) == 0 {
		t.Fatal("no shared fingerprint cases")
	}
	for _, c := range cases {
		if got := compareFingerprints(c.Old, c.New); strings.Join(got, ";") != strings.Join(c.Want, ";") {
			t.Errorf("%s: compareFingerprints() = %v, want %v", c.Name, got, c.Want)
		}
	}
}

// funcBody returns the source of the top-level function name in src, from its signature to its
// closing brace, or "".
func funcBody(src, name string) string {
	start := strings.Index(src, "\nfunc "+name+"(")
	if start < 0 {
		return ""
	}
	end := strings.Index(src[start:], "\n}\n")
	if end < 0 {
		return ""
	}
	return src[start : start+end+3]
}

func TestFuncBody(t *testing.T) {
	src := "package x\n\nfunc a() {\n\treturn\n}\n\nfunc b() {}\n"
	if got := funcBody(src, "a"); got != "\nfunc a() {\n\treturn\n}\n" {
		t.Errorf("funcBody(a) = %q", got)
	}
	for _, name := range []string{"missing", "b"} {
		if got := funcBody(src, name); got != "" {
			t.Errorf("funcBody(%s) = %q, want empty", name, got)
		}
	}
}

// TestCompareFingerprintsMatchesInstaller keeps this module's copy of compareFingerprints
// identical to the container installer's, line for line.
func TestCompareFingerprintsMatchesInstaller(t *testing.T) {
	installer, err := os.ReadFile(filepath.Join("..", "pg_migrate.go"))
	if err != nil {
		t.Skipf("installer source not available: %v", err)
	}
	launcher, err := os.ReadFile("pg_migrate.go")
	if err != nil {
		t.Fatal(err)
	}
	want := funcBody(string(installer), "compareFingerprints")
	if want == "" || funcBody(string(launcher), "compareFingerprints") != want {
		t.Error("compareFingerprints differs from installer/pg_migrate.go's")
	}
}

// TestFingerprintSQLMatchesInstaller keeps this module's copy of the query identical to the
// container installer's, so both platforms check a migration the same way.
func TestFingerprintSQLMatchesInstaller(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("..", "pg_migrate.go"))
	if err != nil {
		t.Skipf("installer source not available: %v", err)
	}
	if !strings.Contains(string(src), "const pgFingerprintSQL = `"+pgFingerprintSQL+"`") {
		t.Error("pgFingerprintSQL differs from installer/pg_migrate.go's")
	}
}

func TestPreparePgData_FreshInstallIsNoop(t *testing.T) {
	if err := preparePgData(t.TempDir(), t.TempDir(), nil); err != nil {
		t.Errorf("expected no error on a fresh install, got %v", err)
	}
}

func TestPreparePgData_SameMajorIsNoop(t *testing.T) {
	f := newUpgradeFixture(t, nil)
	writeTestFile(t, pgVersionMarkerPath(f.home), "19\n")
	if err := preparePgData(f.pkgRoot, f.home, nil); err != nil {
		t.Errorf("expected no error when the majors match, got %v", err)
	}
}

func TestPreparePgData_RefusesAMajorItCannotUpgrade(t *testing.T) {
	f := newUpgradeFixture(t, nil)
	writeTestFile(t, pgVersionMarkerPath(f.home), "16\n")
	err := preparePgData(f.pkgRoot, f.home, nil)
	if err == nil {
		t.Fatal("expected an error for a PG16 data directory with no PG16 binaries bundled")
	}
	for _, want := range []string{"PostgreSQL 19", "PostgreSQL 16", pgDataDir(f.home), "Nothing has been touched"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("expected the error to mention %q, got: %v", want, err)
		}
	}
}

func TestPreparePgData_VersionErrors(t *testing.T) {
	t.Run("existing", func(t *testing.T) {
		home := t.TempDir()
		// PG_VERSION is a directory, so it can't be read.
		if err := os.MkdirAll(pgVersionMarkerPath(home), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := preparePgData(t.TempDir(), home, nil); err == nil || !strings.Contains(err.Error(), "existing database") {
			t.Errorf("expected an existing-version error, got %v", err)
		}
	})
	t.Run("bundled", func(t *testing.T) {
		home := t.TempDir()
		writeTestFile(t, pgVersionMarkerPath(home), "18\n")
		if err := preparePgData(t.TempDir(), home, nil); err == nil || !strings.Contains(err.Error(), "bundled") {
			t.Errorf("expected a bundled-version error, got %v", err)
		}
	})
}

func TestPreparePgData_UpgradesAndKeepsTheOldData(t *testing.T) {
	f := newUpgradeFixture(t, nil)
	var reported []string
	if err := preparePgData(f.pkgRoot, f.home, func(s string) { reported = append(reported, s) }); err != nil {
		t.Fatalf("upgrade failed: %v", err)
	}

	if got := readTrimmed(t, pgVersionMarkerPath(f.home)); got != "19" {
		t.Errorf("pgdata's PG_VERSION = %q, want 19", got)
	}
	if got := readTrimmed(t, filepath.Join(pgDataOldDir(f.home, 18), "base", "data")); got != "old-data" {
		t.Errorf("the old data directory wasn't kept intact, got %q", got)
	}
	for _, gone := range []string{pgDataNewDir(f.home), pgDataSwapMarker(f.home), stagedPreviousPgsqlDir(f.home, 18)} {
		if pathExists(gone) {
			t.Errorf("expected %s to be gone after the upgrade", gone)
		}
	}
	dumps, _ := filepath.Glob(filepath.Join(dataDir(f.home), "backups", "pre-pg19-from-pg18-*.dump"))
	if len(dumps) != 1 {
		t.Errorf("expected the migration dump to be kept, found %v", dumps)
	}
	if len(reported) != 1 || !strings.Contains(reported[0], "PostgreSQL 19") {
		t.Errorf("expected one progress message naming PostgreSQL 19, got %v", reported)
	}
	// Running again finds nothing left to do.
	if err := preparePgData(f.pkgRoot, f.home, nil); err != nil {
		t.Errorf("a second run should be a no-op, got %v", err)
	}
}

// TestPreparePgData_FailureLeavesPgdataUntouched breaks one step at a time: every failure before
// the swap must leave the PG18 data exactly where it was, with no marker, so the next launch
// simply retries.
func TestPreparePgData_FailureLeavesPgdataUntouched(t *testing.T) {
	cases := map[string]map[string]string{
		"new server exits at start": {"postgres": `[ "$1" = --version ] && { echo "postgres (PostgreSQL) 19.1"; exit 0; }
exit 1`, "pg_isready": "exit 2"},
		"fingerprint": {"psql": "exit 1"},
		"dump":        {"pg_dump": "exit 1"},
		"initdb":      {"initdb": "exit 1"},
		"createdb":    {"createdb": "exit 1"},
		"restore":     {"pg_restore": "exit 1"},
		"analyze": {"psql": `bin=$(dirname "$0"); case "$*" in *ANALYZE*) exit 1;; esac
while [ $# -gt 0 ]; do [ "$1" = -o ] && cat "$bin/../fingerprint.txt" > "$2"; shift; done`},
		"data differs": {"psql": `n=$(cat "$(dirname "$0")/n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$(dirname "$0")/n"
while [ $# -gt 0 ]; do [ "$1" = -o ] && echo "t|$n|x" > "$2"; shift; done`},
		"stop fails": {"pg_ctl": `kill "$(cat "$2/fake.pid")" 2>/dev/null; exit 1`},
	}
	for name, overrides := range cases {
		t.Run(name, func(t *testing.T) {
			f := newUpgradeFixture(t, overrides)
			err := preparePgData(f.pkgRoot, f.home, nil)
			if err == nil {
				t.Fatal("expected the upgrade to fail")
			}
			if !strings.Contains(err.Error(), "has not been changed") {
				t.Errorf("expected the error to say the data is unchanged, got: %v", err)
			}
			if got := readTrimmed(t, pgVersionMarkerPath(f.home)); got != "18" {
				t.Errorf("pgdata's PG_VERSION = %q, want 18", got)
			}
			if pathExists(pgDataSwapMarker(f.home)) || pathExists(pgDataOldDir(f.home, 18)) {
				t.Error("expected no swap to have started")
			}
		})
	}
}

func TestMigratePgData_RefusesWhenTheOldDirectoryExists(t *testing.T) {
	f := newUpgradeFixture(t, nil)
	if err := os.MkdirAll(pgDataOldDir(f.home, 18), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := migratePgData(f.pkgRoot, f.home, 18, 19); err == nil || !strings.Contains(err.Error(), "already exists") {
		t.Errorf("expected an already-exists error, got %v", err)
	}
}

func TestMigratePgData_StagingErrors(t *testing.T) {
	t.Run("previous binaries missing", func(t *testing.T) {
		f := newUpgradeFixture(t, nil)
		if err := migratePgData(t.TempDir(), f.home, 18, 19); err == nil || !strings.Contains(err.Error(), "staging PostgreSQL 18") {
			t.Errorf("expected a staging error, got %v", err)
		}
	})
	t.Run("backups directory blocked", func(t *testing.T) {
		f := newUpgradeFixture(t, nil)
		writeTestFile(t, filepath.Join(dataDir(f.home), "backups"), "a file, not a directory")
		if err := migratePgData(f.pkgRoot, f.home, 18, 19); err == nil || !strings.Contains(err.Error(), "backups") {
			t.Errorf("expected a backups-directory error, got %v", err)
		}
	})
	t.Run("previous attempt's pgdata-new cannot be cleared", func(t *testing.T) {
		f := newUpgradeFixture(t, nil)
		lockDirectory(t, filepath.Join(pgDataNewDir(f.home), "base"))
		if err := migratePgData(f.pkgRoot, f.home, 18, 19); err == nil || !strings.Contains(err.Error(), "previous attempt") {
			t.Errorf("expected a clearing error, got %v", err)
		}
	})
	t.Run("stale staged binaries cannot be cleared", func(t *testing.T) {
		f := newUpgradeFixture(t, nil)
		lockDirectory(t, filepath.Join(stagedPreviousPgsqlDir(f.home, 18), "bin"))
		if err := migratePgData(f.pkgRoot, f.home, 18, 19); err == nil || !strings.Contains(err.Error(), "clearing") {
			t.Errorf("expected a clearing error, got %v", err)
		}
	})
	t.Run("marker cannot be written", func(t *testing.T) {
		f := newUpgradeFixture(t, nil)
		writeTestFile(t, filepath.Join(pgDataSwapMarker(f.home), "blocker"), "a directory in the marker's place")
		if err := migratePgData(f.pkgRoot, f.home, 18, 19); err == nil || !strings.Contains(err.Error(), "recording") {
			t.Errorf("expected a marker error, got %v", err)
		}
		if got := readTrimmed(t, pgVersionMarkerPath(f.home)); got != "18" {
			t.Errorf("pgdata's PG_VERSION = %q, want 18", got)
		}
	})
	t.Run("leftover server cannot be stopped", func(t *testing.T) {
		f := newUpgradeFixture(t, map[string]string{"pg_ctl": "exit 1"})
		writeTestFile(t, filepath.Join(pgDataNewDir(f.home), "postmaster.pid"), fmt.Sprintf("%d\n", os.Getpid()))
		if err := migratePgData(f.pkgRoot, f.home, 18, 19); err == nil || !strings.Contains(err.Error(), "orphaned") {
			t.Errorf("expected an orphan-stop error, got %v", err)
		}
	})
}

func TestMigratePgData_ClearsAPreviousAttempt(t *testing.T) {
	f := newUpgradeFixture(t, nil)
	writeTestFile(t, filepath.Join(pgDataNewDir(f.home), "half-restored"), "x")
	writeTestFile(t, filepath.Join(stagedPreviousPgsqlDir(f.home, 18), "stale"), "x")
	if err := migratePgData(f.pkgRoot, f.home, 18, 19); err != nil {
		t.Fatalf("upgrade failed: %v", err)
	}
	if pathExists(filepath.Join(pgDataDir(f.home), "half-restored")) {
		t.Error("expected the previous attempt's files to be cleared before initdb")
	}
}

// failRenamesTo makes renameDir fail whenever its target is dst, without waiting between retries.
func failRenamesTo(t *testing.T, dst string) {
	t.Helper()
	oldRename, oldDelay := renameDir, pgDataRenameDelay
	renameDir = func(from, to string) error {
		if to == dst {
			return errors.New("file in use")
		}
		return oldRename(from, to)
	}
	pgDataRenameDelay = 0
	t.Cleanup(func() { renameDir, pgDataRenameDelay = oldRename, oldDelay })
}

func TestMigratePgData_MovingPgdataAsideFails(t *testing.T) {
	f := newUpgradeFixture(t, nil)
	failRenamesTo(t, pgDataOldDir(f.home, 18))
	err := preparePgData(f.pkgRoot, f.home, nil)
	if err == nil || !strings.Contains(err.Error(), "has not been changed") {
		t.Fatalf("expected an unchanged-data error, got %v", err)
	}
	if pathExists(pgDataSwapMarker(f.home)) {
		t.Error("expected the marker to be withdrawn when pgdata couldn't be moved")
	}
}

// TestMigratePgData_InterruptedSwapIsFinishedNextLaunch covers a failure between the two renames:
// the error must not claim the data is unchanged, and the next launch completes the swap.
func TestMigratePgData_InterruptedSwapIsFinishedNextLaunch(t *testing.T) {
	f := newUpgradeFixture(t, nil)
	failRenamesTo(t, pgDataDir(f.home))
	err := preparePgData(f.pkgRoot, f.home, nil)
	if !errors.Is(err, errSwapIncomplete) {
		t.Fatalf("expected errSwapIncomplete, got %v", err)
	}
	if strings.Contains(err.Error(), "has not been changed") {
		t.Errorf("the error must not claim the data is unchanged: %v", err)
	}

	renameDir = os.Rename
	if err := ensureDataDirs(f.home); err != nil { // as the next launch does
		t.Fatal(err)
	}
	if err := preparePgData(f.pkgRoot, f.home, nil); err != nil {
		t.Fatalf("the next launch should finish the swap, got %v", err)
	}
	if got := readTrimmed(t, pgVersionMarkerPath(f.home)); got != "19" {
		t.Errorf("pgdata's PG_VERSION = %q, want 19", got)
	}
	if pathExists(pgDataSwapMarker(f.home)) {
		t.Error("expected the marker to be removed")
	}
}

func TestFinishPgDataSwap(t *testing.T) {
	t.Run("no marker", func(t *testing.T) {
		if err := finishPgDataSwap(t.TempDir()); err != nil {
			t.Errorf("expected no error, got %v", err)
		}
	})
	t.Run("cluster still in pgdata", func(t *testing.T) {
		home := t.TempDir()
		writeTestFile(t, pgVersionMarkerPath(home), "18\n")
		writeTestFile(t, pgDataSwapMarker(home), "")
		if err := finishPgDataSwap(home); err != nil {
			t.Fatal(err)
		}
		if pathExists(pgDataSwapMarker(home)) || readTrimmed(t, pgVersionMarkerPath(home)) != "18" {
			t.Error("expected only the marker to go")
		}
	})
	t.Run("pgdata not empty", func(t *testing.T) {
		home := t.TempDir()
		writeTestFile(t, filepath.Join(pgDataDir(home), "unexpected"), "x")
		writeTestFile(t, pgDataSwapMarker(home), "")
		if err := finishPgDataSwap(home); err == nil || !strings.Contains(err.Error(), "clearing") {
			t.Errorf("expected a refusal to clear a non-empty pgdata, got %v", err)
		}
	})
	t.Run("new cluster missing", func(t *testing.T) {
		home := t.TempDir()
		writeTestFile(t, pgDataSwapMarker(home), "")
		old := pgDataRenameDelay
		pgDataRenameDelay = 0
		t.Cleanup(func() { pgDataRenameDelay = old })
		if err := finishPgDataSwap(home); err == nil || !strings.Contains(err.Error(), "moving the upgraded database") {
			t.Errorf("expected a move error, got %v", err)
		}
	})
}

func TestPreparePgData_ReportsAnUnfinishableSwap(t *testing.T) {
	home := t.TempDir()
	writeTestFile(t, filepath.Join(pgDataDir(home), "unexpected"), "x")
	writeTestFile(t, pgDataSwapMarker(home), "")
	if err := preparePgData(t.TempDir(), home, nil); err == nil || !strings.Contains(err.Error(), "interrupted database upgrade") {
		t.Errorf("expected an interrupted-upgrade error, got %v", err)
	}
}

func TestWithServer_StartFails(t *testing.T) {
	c := pgCluster{binDir: t.TempDir(), dataDir: t.TempDir(), logDir: t.TempDir()}
	called := false
	if err := withServer(c, func(int) error { called = true; return nil }); err == nil {
		t.Error("expected an error when postgres.exe is missing")
	}
	if called {
		t.Error("fn must not run when the server didn't start")
	}
}
