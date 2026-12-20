// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestPgExePathBuilders(t *testing.T) {
	home := `C:\Users\pie`
	bin := filepath.Join(home, "PieManager", "pgsql", "bin")
	for _, tool := range []string{"initdb", "pg_ctl", "postgres", "createdb", "pg_isready", "psql"} {
		if got, want := appCluster(home).exe(tool), filepath.Join(bin, tool+".exe"); got != want {
			t.Errorf("appCluster(%q).exe(%q) = %q, want %q", home, tool, got, want)
		}
	}
	if got, want := postgresExePath(home), filepath.Join(bin, "postgres.exe"); got != want {
		t.Errorf("postgresExePath(%q) = %q, want %q", home, got, want)
	}
}

func TestBuildInitdbArgs(t *testing.T) {
	args := buildInitdbArgs(`C:\data`)
	want := []string{"-D", `C:\data`, "-U", "pie", "--auth=trust"}
	if len(args) != len(want) {
		t.Fatalf("buildInitdbArgs() = %v, want %v", args, want)
	}
	for i := range want {
		if args[i] != want[i] {
			t.Errorf("buildInitdbArgs()[%d] = %q, want %q", i, args[i], want[i])
		}
	}
}

func TestBuildPostgresArgs(t *testing.T) {
	args := buildPostgresArgs(`C:\data`, 15432)
	joined := strings.Join(args, " ")
	if !strings.Contains(joined, "-p 15432") {
		t.Errorf("expected port 15432 in args, got %v", args)
	}
	if !strings.Contains(joined, "listen_addresses=127.0.0.1") {
		t.Errorf("expected listen_addresses=127.0.0.1 in args, got %v", args)
	}
	if !strings.Contains(joined, `C:\data`) {
		t.Errorf("expected the data directory in args, got %v", args)
	}
}

func TestBuildPgCtlStopArgs(t *testing.T) {
	args := buildPgCtlStopArgs(`C:\data`)
	joined := strings.Join(args, " ")
	if !strings.Contains(joined, "-m fast") {
		t.Errorf("expected fast shutdown mode in args, got %v", args)
	}
	if !strings.Contains(joined, `C:\data`) {
		t.Errorf("expected the data directory in args, got %v", args)
	}
}

func TestBuildPgCtlStopImmediateArgs(t *testing.T) {
	args := buildPgCtlStopImmediateArgs(`C:\data`)
	joined := strings.Join(args, " ")
	if !strings.Contains(joined, "-m immediate") {
		t.Errorf("expected immediate shutdown mode in args, got %v", args)
	}
	if !strings.Contains(joined, `C:\data`) {
		t.Errorf("expected the data directory in args, got %v", args)
	}
}

func TestBuildCreateDbArgs(t *testing.T) {
	args := buildCreateDbArgs(15432)
	joined := strings.Join(args, " ")
	if !strings.Contains(joined, "-p 15432") {
		t.Errorf("expected port 15432 in args, got %v", args)
	}
	if !strings.Contains(joined, pgDatabaseName) {
		t.Errorf("expected database name %q in args, got %v", pgDatabaseName, args)
	}
	if !strings.Contains(joined, pgSuperuser) {
		t.Errorf("expected superuser %q in args, got %v", pgSuperuser, args)
	}
}

func TestRunCapturedCommand_Success(t *testing.T) {
	home := t.TempDir()
	logPath := filepath.Join(home, "logs", "test.log")

	exe := "/bin/echo"
	if _, err := os.Stat(exe); err != nil {
		t.Skip("/bin/echo not available on this platform")
	}
	if err := runCapturedCommand(exe, logPath, "hello"); err != nil {
		t.Fatalf("runCapturedCommand failed: %v", err)
	}
	content, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatalf("expected log file to exist: %v", err)
	}
	if !strings.Contains(string(content), "hello") {
		t.Errorf("expected log to contain command output, got %q", string(content))
	}
}

func TestRunCapturedCommand_NonZeroExit(t *testing.T) {
	home := t.TempDir()
	logPath := filepath.Join(home, "logs", "test.log")

	exe := "/bin/false"
	if _, err := os.Stat(exe); err != nil {
		t.Skip("/bin/false not available on this platform")
	}
	if err := runCapturedCommand(exe, logPath); err == nil {
		t.Error("expected an error for a non-zero exit command")
	}
}

// TestRunCapturedCommand_ErrorIncludesLogContent guards against issue #82's second
// certification failure: a bare "python.exe failed (see alembic.log): exit status 1" told the
// on-screen error nothing, and Microsoft Store certification never provides log file access —
// the real failure has to already be inside the returned error, not just its log path.
func TestRunCapturedCommand_ErrorIncludesLogContent(t *testing.T) {
	shExe := "/bin/sh"
	if _, err := os.Stat(shExe); err != nil {
		t.Skip("/bin/sh not available on this platform")
	}
	home := t.TempDir()
	logPath := filepath.Join(home, "logs", "test.log")

	err := runCapturedCommand(shExe, logPath, "-c", "echo boom-diagnostic-marker; exit 1")
	if err == nil {
		t.Fatal("expected an error for a non-zero exit command")
	}
	if !strings.Contains(err.Error(), "boom-diagnostic-marker") {
		t.Errorf("expected the returned error to include the command's own log output, got %q", err.Error())
	}
}

func TestRunCapturedCommand_MissingExecutable(t *testing.T) {
	home := t.TempDir()
	logPath := filepath.Join(home, "logs", "test.log")

	if err := runCapturedCommand(filepath.Join(home, "does-not-exist.exe"), logPath); err == nil {
		t.Error("expected an error for a missing executable")
	}
}

func TestCapturedCommand_UsesWorkingDirectoryAndEnv(t *testing.T) {
	home := t.TempDir()
	logPath := filepath.Join(home, "logs", "test.log")

	shExe := "/bin/sh"
	if _, err := os.Stat(shExe); err != nil {
		t.Skip("/bin/sh not available on this platform")
	}
	// Prints the CWD and an env var set via env - proves both are actually applied, not just
	// accepted as fields. onLine sees the same lines the log gets.
	var lines []string
	cmd := capturedCommand{
		exe: shExe, args: []string{"-c", "pwd && echo $MY_TEST_VAR"}, logPath: logPath, timeout: processTimeout,
		dir: home, env: []string{"MY_TEST_VAR=hello"}, onLine: func(l string) { lines = append(lines, l) },
	}
	if err := cmd.run(); err != nil {
		t.Fatalf("capturedCommand.run failed: %v", err)
	}
	if len(lines) != 2 || lines[0] != home || lines[1] != "hello" {
		t.Errorf("onLine got %q, want [%q \"hello\"]", lines, home)
	}
	content, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatalf("expected log file to exist: %v", err)
	}
	got := string(content)
	if !strings.Contains(got, home) {
		t.Errorf("expected log to show working directory %q, got %q", home, got)
	}
	if !strings.Contains(got, "hello") {
		t.Errorf("expected log to show env var value, got %q", got)
	}
}

func TestRunCapturedCommand_ErrorWhenLogPathIsDirectory(t *testing.T) {
	home := t.TempDir()
	// logPath itself exists as a directory — MkdirAll(Dir(logPath)) succeeds (its parent),
	// but os.Create(logPath) fails because you cannot open a directory for writing.
	logPath := filepath.Join(home, "logs", "test.log")
	if err := os.MkdirAll(logPath, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := runCapturedCommand("/bin/echo", logPath, "hi"); err == nil {
		t.Error("expected an error when logPath itself is a directory")
	}
}

// TestCapturedCommand_RespectsPerCallTimeout guards against issue #82's certification
// failure regressing: runMigrations was killed at 60s because the timeout used to be a single
// package-level constant baked into the command runner, shared by every caller regardless of
// how long its command legitimately needs. Proves the timeout is a real per-call parameter, not
// a fixed value, by giving the same long-running command two different budgets and observing
// two different outcomes.
func TestCapturedCommand_RespectsPerCallTimeout(t *testing.T) {
	sleepExe := "/bin/sleep"
	if _, err := os.Stat(sleepExe); err != nil {
		t.Skip("/bin/sleep not available on this platform")
	}

	home := t.TempDir()
	shortTimeoutLog := filepath.Join(home, "logs", "short.log")
	start := time.Now()
	err := capturedCommand{exe: sleepExe, args: []string{"5"}, logPath: shortTimeoutLog, timeout: 200 * time.Millisecond}.run()
	elapsed := time.Since(start)
	if err == nil {
		t.Error("expected a timeout error for a command exceeding its short per-call timeout")
	}
	if elapsed >= 5*time.Second {
		t.Errorf("expected the short timeout to kill the process well before its 5s sleep completed, took %v", elapsed)
	}

	generousTimeoutLog := filepath.Join(home, "logs", "generous.log")
	if err := (capturedCommand{exe: sleepExe, args: []string{"0.1"}, logPath: generousTimeoutLog, timeout: 5 * time.Second}).run(); err != nil {
		t.Errorf("expected a generous timeout to let a quick command finish normally, got %v", err)
	}
}

func TestRunCapturedCommand_ErrorWhenLogDirBlockedByFile(t *testing.T) {
	home := t.TempDir()
	blocker := filepath.Join(home, "blocked")
	if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	logPath := filepath.Join(blocker, "test.log")

	if err := runCapturedCommand("/bin/echo", logPath, "hi"); err == nil {
		t.Error("expected an error when the log directory path is blocked by an existing file")
	}
}

func TestTailLogFile_ReturnsFullContentWhenUnderLimit(t *testing.T) {
	home := t.TempDir()
	logPath := filepath.Join(home, "test.log")
	if err := os.WriteFile(logPath, []byte("short content"), 0o644); err != nil {
		t.Fatal(err)
	}
	got := tailLogFile(logPath, 4000)
	if got != "short content" {
		t.Errorf("tailLogFile() = %q, want %q", got, "short content")
	}
}

func TestTailLogFile_TruncatesOversizedContent(t *testing.T) {
	home := t.TempDir()
	logPath := filepath.Join(home, "test.log")
	content := strings.Repeat("a", 100) + "TAIL_MARKER"
	if err := os.WriteFile(logPath, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	got := tailLogFile(logPath, 20)
	if !strings.HasPrefix(got, "...(truncated)...\n") {
		t.Errorf("expected truncated output to start with the truncation marker, got %q", got)
	}
	if !strings.HasSuffix(got, "TAIL_MARKER") {
		t.Errorf("expected truncated output to keep the tail end of the content, got %q", got)
	}
}

func TestTailLogFile_MissingFile(t *testing.T) {
	got := tailLogFile("/does/not/exist.log", 100)
	if !strings.Contains(got, "could not read") {
		t.Errorf("expected a placeholder message for a missing file, got %q", got)
	}
}

// writeFakeExecutable creates an executable shell script at path - a stand-in for postgres.exe
// in tests that need a real process exec.Command can start and later observe exiting (or not),
// without a real Postgres binary. postgresExePath(home) is a pure function of home, so writing
// directly to that computed path lets appCluster(home).start run unmodified against it.
func writeFakeExecutable(t *testing.T, path, script string) {
	t.Helper()
	if _, err := os.Stat("/bin/sh"); err != nil {
		t.Skip("/bin/sh not available on this platform")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+script+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
}

func TestClusterStart_Success(t *testing.T) {
	home := t.TempDir()
	writeFakeExecutable(t, postgresExePath(home), "sleep 30")

	cmd, err := appCluster(home).start(15432)
	if err != nil {
		t.Fatalf("start failed: %v", err)
	}
	defer func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	}()
	if cmd.Process == nil {
		t.Fatal("expected a started process")
	}
	if _, err := os.Stat(appCluster(home).logPath("postgres.log")); err != nil {
		t.Errorf("expected the postgres log file to exist: %v", err)
	}
}

func TestClusterStart_MissingExecutable(t *testing.T) {
	home := t.TempDir()
	if _, err := appCluster(home).start(15432); err == nil {
		t.Error("expected an error when postgres.exe does not exist")
	}
}

func TestClusterStart_ErrorWhenLogDirBlockedByFile(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(dataDir(home), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(logDir(home), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := appCluster(home).start(15432); err == nil {
		t.Error("expected an error when the log directory path is blocked by an existing file")
	}
}

func TestClusterStart_ErrorWhenLogPathIsDirectory(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(appCluster(home).logPath("postgres.log"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := appCluster(home).start(15432); err == nil {
		t.Error("expected an error when the postgres log path is itself a directory")
	}
}

func TestBuildPgIsReadyArgs(t *testing.T) {
	args := buildPgIsReadyArgs(15432)
	joined := strings.Join(args, " ")
	if !strings.Contains(joined, "-p 15432") {
		t.Errorf("expected port 15432 in args, got %v", args)
	}
	if !strings.Contains(joined, "-d postgres") {
		t.Errorf("expected the maintenance database 'postgres' in args, got %v", args)
	}
	if !strings.Contains(joined, pgSuperuser) {
		t.Errorf("expected superuser %q in args, got %v", pgSuperuser, args)
	}
}

func TestClusterAcceptingConnections_True(t *testing.T) {
	home := t.TempDir()
	writeFakeExecutable(t, appCluster(home).exe("pg_isready"), "exit 0")
	if !appCluster(home).acceptingConnections(15432) {
		t.Error("expected true when pg_isready exits 0")
	}
}

func TestClusterAcceptingConnections_False(t *testing.T) {
	home := t.TempDir()
	writeFakeExecutable(t, appCluster(home).exe("pg_isready"), "exit 1")
	if appCluster(home).acceptingConnections(15432) {
		t.Error("expected false when pg_isready exits non-zero")
	}
}

// TestClusterWaitReady_SucceedsWhenPgIsReadyReportsReady guards against issue #83's live
// functional-pass finding: a bare TCP dial succeeds before Postgres can actually complete a real
// connection handshake, which broke runMigrations with "connection was closed in the middle of
// operation". Using a fake pg_isready removes the race entirely - readiness is deterministic
// (its exit code), not timing-dependent on an actual server.
func TestClusterWaitReady_SucceedsWhenPgIsReadyReportsReady(t *testing.T) {
	sleepExe := "/bin/sleep"
	if _, err := os.Stat(sleepExe); err != nil {
		t.Skip("/bin/sleep not available on this platform")
	}
	home := t.TempDir()
	writeFakeExecutable(t, appCluster(home).exe("pg_isready"), "exit 0")

	cmd := exec.Command(sleepExe, "30")
	if err := cmd.Start(); err != nil {
		t.Fatalf("failed to start test process: %v", err)
	}
	defer func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := appCluster(home).waitReady(ctx, cmd, 15432); err != nil {
		t.Errorf("expected success, got %v", err)
	}
}

func TestClusterWaitReady_TimesOutWhenNeverReady(t *testing.T) {
	sleepExe := "/bin/sleep"
	if _, err := os.Stat(sleepExe); err != nil {
		t.Skip("/bin/sleep not available on this platform")
	}
	home := t.TempDir()
	writeFakeExecutable(t, appCluster(home).exe("pg_isready"), "exit 1")

	cmd := exec.Command(sleepExe, "30")
	if err := cmd.Start(); err != nil {
		t.Fatalf("failed to start test process: %v", err)
	}
	defer func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	// The process stays alive the whole time (still sleeping) but pg_isready always reports
	// not-ready, so this exercises the ctx-deadline branch specifically, not the early-exit
	// branch below.
	if err := appCluster(home).waitReady(ctx, cmd, 15432); err == nil {
		t.Error("expected a timeout error when pg_isready never reports ready")
	}
}

func TestClusterWaitReady_ReturnsErrorWhenProcessExitsEarly(t *testing.T) {
	shExe := "/bin/sh"
	if _, err := os.Stat(shExe); err != nil {
		t.Skip("/bin/sh not available on this platform")
	}
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Dir(appCluster(home).logPath("postgres.log")), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(appCluster(home).logPath("postgres.log"), []byte("boom-diagnostic-marker"), 0o644); err != nil {
		t.Fatal(err)
	}

	cmd := exec.Command(shExe, "-c", "exit 1")
	if err := cmd.Start(); err != nil {
		t.Fatalf("failed to start test process: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	// Port 1 - nothing listens there, so the only way this returns before the 5s deadline is via
	// the early-exit branch, proving it's real and not just theoretically reachable.
	err := appCluster(home).waitReady(ctx, cmd, 1)
	if err == nil {
		t.Fatal("expected an error when the process exits before becoming ready")
	}
	if !strings.Contains(err.Error(), "boom-diagnostic-marker") {
		t.Errorf("expected the error to include the process's own log content, got %q", err.Error())
	}
}

// fakeCluster is a cluster whose tools are the given shell scripts.
func fakeCluster(t *testing.T, tools map[string]string) pgCluster {
	t.Helper()
	c := pgCluster{binDir: t.TempDir(), dataDir: t.TempDir(), logDir: t.TempDir()}
	for tool, script := range tools {
		writeFakeExecutable(t, c.exe(tool), script)
	}
	return c
}

func TestClusterCommands(t *testing.T) {
	ok := fakeCluster(t, map[string]string{"initdb": "exit 0", "pg_ctl": "exit 0", "createdb": "exit 0"})
	failing := fakeCluster(t, map[string]string{"initdb": "exit 1", "pg_ctl": "exit 1", "createdb": "exit 1"})
	cases := map[string]func(pgCluster) error{
		"initdb":            pgCluster.initdb,
		"stop":              pgCluster.stop,
		"createAppDatabase": func(c pgCluster) error { return c.createAppDatabase(15432) },
	}
	for name, run := range cases {
		if err := run(ok); err != nil {
			t.Errorf("%s: unexpected error %v", name, err)
		}
		if err := run(failing); err == nil {
			t.Errorf("%s: expected an error when the tool fails", name)
		}
	}
}

func TestClusterStopOrphan(t *testing.T) {
	t.Run("no lock file", func(t *testing.T) {
		if err := fakeCluster(t, nil).stopOrphan(); err != nil {
			t.Errorf("expected no error, got %v", err)
		}
	})
	// isPidRunning reports any pid as running off Windows, so a lock file naming this test
	// process reaches pg_ctl.
	for name, script := range map[string]string{"stopped": "exit 0", "pg_ctl fails": "exit 1"} {
		t.Run(name, func(t *testing.T) {
			c := fakeCluster(t, map[string]string{"pg_ctl": script})
			writeTestFile(t, filepath.Join(c.dataDir, "postmaster.pid"), fmt.Sprintf("%d\n", os.Getpid()))
			if err := c.stopOrphan(); (err != nil) != (script == "exit 1") {
				t.Errorf("stopOrphan() = %v with pg_ctl %q", err, script)
			}
		})
	}
}

func TestClusterStartAndWait(t *testing.T) {
	tools := fakePgTools(19) // its pg_ctl kills the fake server it started
	c := fakeCluster(t, map[string]string{"postgres": tools["postgres"], "pg_isready": "exit 0", "pg_ctl": tools["pg_ctl"]})
	if err := c.startAndWait(15432); err != nil {
		t.Errorf("expected the server to come up, got %v", err)
	}
	_ = c.stop()
	if err := fakeCluster(t, nil).startAndWait(15432); err == nil {
		t.Error("expected an error when postgres.exe is missing")
	}
}

// TestClusterEnsureAppDatabase: the application database is created whenever it is missing, not
// only on the launch that ran initdb, so a first launch interrupted between initdb and createdb
// recovers on the next one.
func TestClusterEnsureAppDatabase(t *testing.T) {
	// The fake psql writes its -o argument's file with $PSQL_OUT, the fake createdb leaves a mark.
	psql := `out=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; shift; done
printf '%s' "$PSQL_OUT" > "$out"`
	createdb := `touch "$(dirname "$0")/created"`
	cases := []struct {
		name, psqlOut string
		wantCreated   bool
	}{
		{"missing database is created", "", true},
		{"existing database is kept", "1\n", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Setenv("PSQL_OUT", c.psqlOut)
			cl := fakeCluster(t, map[string]string{"psql": psql, "createdb": createdb})
			if err := cl.ensureAppDatabase(15432); err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			_, err := os.Stat(filepath.Join(cl.binDir, "created"))
			if created := err == nil; created != c.wantCreated {
				t.Errorf("createdb ran = %v, want %v", created, c.wantCreated)
			}
		})
	}
	t.Run("psql fails", func(t *testing.T) {
		cl := fakeCluster(t, map[string]string{"psql": "exit 1", "createdb": createdb})
		if err := cl.ensureAppDatabase(15432); err == nil || !strings.Contains(err.Error(), "checking for the application database") {
			t.Errorf("expected a wrapped psql error, got %v", err)
		}
	})
	t.Run("createdb fails", func(t *testing.T) {
		t.Setenv("PSQL_OUT", "")
		cl := fakeCluster(t, map[string]string{"psql": psql, "createdb": "exit 1"})
		if err := cl.ensureAppDatabase(15432); err == nil {
			t.Error("expected an error when createdb fails")
		}
	})
}

func TestBuildAppDatabaseExistsArgs(t *testing.T) {
	got := strings.Join(buildAppDatabaseExistsArgs(15432, "out.txt"), " ")
	want := "-h 127.0.0.1 -p 15432 -U pie -d postgres -X -At -v ON_ERROR_STOP=1 " +
		"-c SELECT 1 FROM pg_database WHERE datname = 'pie_db' -o out.txt"
	if got != want {
		t.Errorf("buildAppDatabaseExistsArgs() = %q, want %q", got, want)
	}
}
