//go:build linux

// SPDX-License-Identifier: AGPL-3.0-or-later

// Tests of pg_migrate.go's pure functions. The podman glue is covered by the CI upgrade test.

package main

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// composeFor builds a compose file with the fields the migration reads.
func composeFor(project, pgImage, volumeKey, mount string) []byte {
	return []byte("name: " + project + "\n\nservices:\n  postgres:\n" +
		"    image: docker.io/library/postgres:" + pgImage + "\n" +
		"    volumes:\n      - " + volumeKey + ":" + mount + "\n" +
		"  haproxy:\n    volumes:\n      - ./haproxy.cfg:/usr/local/etc/haproxy/haproxy.cfg:ro,z\n" +
		"\nvolumes:\n  " + volumeKey + ":\n")
}

var (
	compose18 = composeFor("pie-manager", "18-alpine@sha256:aaa", "postgres_data", pgLegacyDataMount)
	compose19 = composeFor("pie-manager", "19-alpine@sha256:bbb", "postgres19_data", pgVolumeMount)
)

// --- compose parsing ---

func TestComposeProjectName(t *testing.T) {
	if got := composeProjectName(compose19); got != "pie-manager" {
		t.Errorf("got %q, want pie-manager", got)
	}
	if got := composeProjectName([]byte("services: {}\n")); got != "" {
		t.Errorf("got %q, want empty", got)
	}
}

func TestComposePgVolume(t *testing.T) {
	cases := []struct {
		name              string
		compose           []byte
		wantKey, wantPath string
	}{
		{"legacy layout", compose18, "postgres_data", pgLegacyDataMount},
		{"image layout", compose19, "postgres19_data", pgVolumeMount},
		{"no data volume", []byte("name: x\n"), "", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			key, mount := composePgVolume(c.compose)
			if key != c.wantKey || mount != c.wantPath {
				t.Errorf("got (%q, %q), want (%q, %q)", key, mount, c.wantKey, c.wantPath)
			}
		})
	}
}

func TestComposePgVersionFile(t *testing.T) {
	cases := []struct {
		name    string
		compose []byte
		want    string
	}{
		{"legacy layout", compose18, "PG_VERSION"},
		{"image layout", compose19, "19/docker/PG_VERSION"},
		{"no data volume", []byte("name: x\n"), ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := composePgVersionFile(c.compose); got != c.want {
				t.Errorf("got %q, want %q", got, c.want)
			}
		})
	}
}

func TestPgDataEnv(t *testing.T) {
	if got := pgDataEnv(pgLegacyDataMount); strings.Join(got, " ") != "-e PGDATA=/var/lib/postgresql/data" {
		t.Errorf("legacy layout: got %q", got)
	}
	if got := pgDataEnv(pgVolumeMount); got != nil {
		t.Errorf("image layout: got %q, want nil", got)
	}
}

func TestComposePgVolumeName(t *testing.T) {
	cases := []struct {
		name    string
		compose []byte
		want    string
	}{
		{"legacy volume", compose18, "pie-manager_postgres_data"},
		{"versioned volume", compose19, "pie-manager_postgres19_data"},
		{"no project name", []byte("    volumes:\n      - pg:/var/lib/postgresql/data\n"), ""},
		{"no data volume", []byte("name: pie-manager\n"), ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := composePgVolumeName(c.compose); got != c.want {
				t.Errorf("got %q, want %q", got, c.want)
			}
		})
	}
}

// TestComposePgVolume_RealComposeFiles keeps both compose files readable by the migration: a
// mount or volume line it no longer matches would silently skip the next migration.
func TestComposePgVolume_RealComposeFiles(t *testing.T) {
	for _, file := range []string{"compose-prod.yaml", "compose.yaml"} {
		compose, err := os.ReadFile(filepath.Join("..", file))
		if err != nil {
			t.Fatalf("reading %s: %v", file, err)
		}
		major := composePostgresMajor(compose)
		if key, mount := composePgVolume(compose); key != "postgres"+major+"_data" || mount != pgVolumeMount {
			t.Errorf("%s: got (%q, %q), want (postgres%s_data, %s)", file, key, mount, major, pgVolumeMount)
		}
		if strings.Contains(string(compose), "PGDATA:") {
			t.Errorf("%s pins PGDATA, which the image layout leaves at its default", file)
		}
	}
}

// --- credentials ---

func TestEnvValue(t *testing.T) {
	env := "APP_PORT=14943\nPOSTGRES_PASSWORD=s3cret\n  POSTGRES_USER=alice  \nPOSTGRES_DB=\n"
	cases := []struct{ key, want string }{
		{"POSTGRES_PASSWORD", "s3cret"},
		{"POSTGRES_USER", "alice"},
		{"POSTGRES_DB", "fallback"}, // present but empty
		{"MISSING", "fallback"},
	}
	for _, c := range cases {
		if got := envValue(env, c.key, "fallback"); got != c.want {
			t.Errorf("envValue(%q) = %q, want %q", c.key, got, c.want)
		}
	}
}

func TestReadPgCredentials_DefaultsWithoutEnvFile(t *testing.T) {
	got := readPgCredentials(t.TempDir())
	want := pgCredentials{User: "pie", Password: "pie_password", Database: "pie_db"}
	if got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestReadPgCredentials_ReadsEnvFile(t *testing.T) {
	dir := t.TempDir()
	env := "APP_PORT=14943\nPOSTGRES_USER=bob\nPOSTGRES_PASSWORD=pw\nPOSTGRES_DB=books\n"
	if err := os.WriteFile(filepath.Join(dir, ".env"), []byte(env), 0o644); err != nil {
		t.Fatal(err)
	}
	got := readPgCredentials(dir)
	want := pgCredentials{User: "bob", Password: "pw", Database: "books"}
	if got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

// --- planPostgresMigration ---

func TestPlanPostgresMigration_NothingToDo(t *testing.T) {
	cases := []struct {
		name     string
		oldMajor string
	}{
		{"fresh install or unreadable volume", ""},
		{"same major", "19"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			plan, err := planPostgresMigration(compose19, compose19, c.oldMajor)
			if plan != nil || err != nil {
				t.Errorf("got (%+v, %v), want (nil, nil)", plan, err)
			}
		})
	}
}

func TestPlanPostgresMigration_18To19(t *testing.T) {
	plan, err := planPostgresMigration(compose18, compose19, "18")
	if err != nil {
		t.Fatal(err)
	}
	want := pgMigrationPlan{
		OldMajor: "18", NewMajor: "19",
		OldVolume: "pie-manager_postgres_data", NewVolume: "pie-manager_postgres19_data",
		OldMount: pgLegacyDataMount, NewMount: pgVolumeMount,
		OldImage: "docker.io/library/postgres:18-alpine@sha256:aaa",
		NewImage: "docker.io/library/postgres:19-alpine@sha256:bbb",
	}
	if *plan != want {
		t.Errorf("got %+v, want %+v", *plan, want)
	}
}

func TestPlanPostgresMigration_Refusals(t *testing.T) {
	cases := []struct {
		name                   string
		oldCompose, newCompose []byte
		oldMajor, wantErr      string
	}{
		{"downgrade", compose19, compose18, "19", "newer than"},
		{"old compose unreadable", []byte("name: pie-manager\n"), compose19, "18", "could not read"},
		{"same volume for both majors", composeFor("pie-manager", "18-alpine", "postgres19_data", pgVolumeMount),
			compose19, "18", "reuses volume"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			plan, err := planPostgresMigration(c.oldCompose, c.newCompose, c.oldMajor)
			if plan != nil || err == nil || !strings.Contains(err.Error(), c.wantErr) {
				t.Errorf("got (%+v, %v), want an error containing %q", plan, err, c.wantErr)
			}
		})
	}
}

func TestMajorLess(t *testing.T) {
	cases := []struct {
		a, b string
		want bool
	}{
		{"9", "18", true},
		{"18", "9", false},
		{"18", "19", true},
		{"19", "18", false},
		{"19", "19", false},
	}
	for _, c := range cases {
		if got := majorLess(c.a, c.b); got != c.want {
			t.Errorf("majorLess(%q, %q) = %v, want %v", c.a, c.b, got, c.want)
		}
	}
}

func TestPgMigrationDumpName(t *testing.T) {
	plan := &pgMigrationPlan{OldMajor: "18", NewMajor: "19"}
	now := time.Date(2027, 3, 4, 5, 6, 7, 0, time.UTC)
	if got := pgMigrationDumpName(plan, now); got != "pre-pg19-from-pg18-20270304-050607.dump" {
		t.Errorf("got %q", got)
	}
}

// --- compareFingerprints ---

func TestCompareFingerprints(t *testing.T) {
	old := "alembic_version|1|aa\nportfolios|2|bb\n"
	cases := []struct {
		name     string
		old, new string
		want     []string
	}{
		{"identical", old, "alembic_version|1|aa\nportfolios|2|bb", nil},
		{"empty old fingerprint", "", old, []string{"the old database returned no tables"}},
		{"content differs", old, "alembic_version|1|aa\nportfolios|2|cc\n",
			[]string{"portfolios: rows or content differ"}},
		{"table missing after restore", old, "alembic_version|1|aa\n",
			[]string{"portfolios: missing after restore"}},
		{"extra table after restore", old, old + "extra|0|dd\n",
			[]string{"extra: not in the old database"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := compareFingerprints(c.old, c.new)
			if strings.Join(got, ";") != strings.Join(c.want, ";") {
				t.Errorf("got %q, want %q", got, c.want)
			}
		})
	}
}

// --- printManualMigration ---

func TestPrintManualMigration_NamesTheReasonAndTheVolume(t *testing.T) {
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout := os.Stdout
	os.Stdout = w
	printManualMigration(os.ErrInvalid, "pie-manager_postgres_data")
	os.Stdout = stdout
	w.Close()
	out, _ := io.ReadAll(r)

	for _, want := range []string{"invalid argument", "Nothing has been changed", "podman volume rm pie-manager_postgres_data"} {
		if !strings.Contains(string(out), want) {
			t.Errorf("output lacks %q:\n%s", want, out)
		}
	}
}
