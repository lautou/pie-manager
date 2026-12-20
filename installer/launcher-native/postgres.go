// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// pgSuperuser is the local Postgres role this app always connects as, with no password —
// matching the #76 poc's --auth=trust. A single-user desktop app listening only on 127.0.0.1
// has no meaningful multi-user access model to protect with a password.
const pgSuperuser = "pie"

// pgDatabaseName matches the database name the real backend's config.py defaults to
// (postgresql+asyncpg://.../pie_db) — initdb only ever creates the "postgres" maintenance
// database, so this app's own database still needs an explicit createdb (ensureAppDatabase).
const pgDatabaseName = "pie_db"

// processTimeout bounds every short-lived native Postgres process this file spawns (initdb,
// pg_ctl stop, createdb), and separately doubles as pgCluster.startAndWait's budget for
// pgCluster.waitReady now that pgCluster.start bypasses "pg_ctl start" (see start's own
// comment for why) — reused rather than a dedicated constant since both represent the same
// underlying concern: how long a locked-down environment might delay Postgres becoming usable.
// Not a workaround for a known Go-specific hang (the #76 poc's
// Start-Process -Wait hang was a PowerShell/.NET-specific behavior tied to how that API waits on
// redirected output streams, not a general Windows process-handle-inheritance problem — Go's
// os/exec, given real *os.File values for Stdout/Stderr rather than pipes, does not set up that
// kind of stream-completion wait, so cmd.Wait() only waits on the child's own process handle).
// This is defensive engineering for a real launcher regardless: bound how long we wait on
// postgres itself failing to become ready, not just on a hypothetical hang mechanism.
//
// Deliberately NOT used for backend.go's runMigrations — see migrationTimeout there for why a
// first-run Alembic chain needs a much longer, separate budget (issue #82 certification
// failure: this constant used to be shared with runMigrations via the same
// capturedCommand call, and killed a slow-but-legitimate first-run migration mid-flight).
const processTimeout = 60 * time.Second

// pgCluster is one PostgreSQL server as this launcher runs it: the bin directory its tools come
// from, the data directory it serves, and the directory its own logs go to. Every launch runs
// appCluster(home); a major-version upgrade (pg_migrate.go) also runs the previous major's
// binaries against the old data directory, then the bundled ones against a staging directory,
// through the same methods.
type pgCluster struct {
	binDir  string
	dataDir string
	logDir  string
}

// appCluster is the app's own server: the bundled binaries against pgdata.
func appCluster(home string) pgCluster {
	return pgCluster{binDir: pgBinDir(home), dataDir: pgDataDir(home), logDir: logDir(home)}
}

// exe returns the path of one of this cluster's tools, e.g. c.exe("pg_ctl").
func (c pgCluster) exe(tool string) string { return filepath.Join(c.binDir, tool+".exe") }

// logPath returns where one of this cluster's commands writes its output.
func (c pgCluster) logPath(name string) string { return filepath.Join(c.logDir, name) }

// postgresExePath is the app cluster's server binary, which pg_version_guard.go asks for its
// version.
func postgresExePath(home string) string { return appCluster(home).exe("postgres") }

func buildInitdbArgs(dataDir string) []string {
	return []string{"-D", dataDir, "-U", pgSuperuser, "--auth=trust"}
}

// buildPostgresArgs binds Postgres to 127.0.0.1 only, on the dynamically selected port - never
// the default 5432 unconditionally (see ports.go). Used to launch postgres.exe directly (see
// pgCluster.start) rather than via "pg_ctl start" - pg_ctl accepts the same two settings through
// its own "-o" passthrough flag, but direct invocation takes them as top-level postgres.exe
// arguments instead.
func buildPostgresArgs(dataDir string, port int) []string {
	return []string{
		"-D", dataDir,
		"-p", fmt.Sprintf("%d", port),
		"-c", "listen_addresses=127.0.0.1",
	}
}

// buildPgCtlStopArgs uses "fast" shutdown mode (disconnect clients, roll back in-progress
// transactions, checkpoint, then exit) — the right mode for a normal graceful window-close, as
// opposed to "immediate" (skips the checkpoint, only appropriate for forced cleanup after an
// error, which is what the #76 poc used since it never needed a clean shutdown guarantee).
func buildPgCtlStopArgs(dataDir string) []string {
	return []string{"-D", dataDir, "-w", "stop", "-m", "fast"}
}

// buildPgCtlStopImmediateArgs uses "immediate" mode - see pgCluster.stopOrphan,
// the only caller: cleaning up a previous session's orphaned postmaster,
// where there's no live connection to gracefully disconnect and Postgres's own WAL-based crash
// recovery already handles data-integrity concerns on its next start regardless.
func buildPgCtlStopImmediateArgs(dataDir string) []string {
	return []string{"-D", dataDir, "-w", "stop", "-m", "immediate"}
}

// buildCreateDbArgs targets the same dynamically-selected port pgCluster.start just bound to.
func buildCreateDbArgs(port int) []string {
	return []string{"-h", "127.0.0.1", "-p", fmt.Sprintf("%d", port), "-U", pgSuperuser, pgDatabaseName}
}

// maintenanceConnArgs connects a client tool to the "postgres" maintenance database, which
// always exists post-initdb, unlike pgDatabaseName.
func maintenanceConnArgs(port int) []string {
	return []string{"-h", "127.0.0.1", "-p", fmt.Sprintf("%d", port), "-U", pgSuperuser, "-d", "postgres"}
}

// buildPgIsReadyArgs targets the "postgres" maintenance database explicitly, not pgDatabaseName —
// pg_isready must succeed even on the very first run, before ensureAppDatabase has created
// pie_db.
func buildPgIsReadyArgs(port int) []string {
	return maintenanceConnArgs(port)
}

// buildAppDatabaseExistsArgs asks the maintenance database whether pgDatabaseName exists: psql
// writes "1" to outPath when it does, nothing when it doesn't.
func buildAppDatabaseExistsArgs(port int, outPath string) []string {
	return append(maintenanceConnArgs(port), "-X", "-At", "-v", "ON_ERROR_STOP=1",
		"-c", "SELECT 1 FROM pg_database WHERE datname = '"+pgDatabaseName+"'", "-o", outPath)
}

// runCapturedCommand runs exe with args, bounded by processTimeout, capturing combined
// stdout/stderr to logPath for later inspection. Shared by every short-lived, run-to-completion
// Postgres process call in this file. Not used for startBackend, which spawns a long-lived
// server rather than running a command to completion.
func runCapturedCommand(exe, logPath string, args ...string) error {
	return capturedCommand{exe: exe, args: args, logPath: logPath, timeout: processTimeout}.run()
}

// capturedCommand is a run-to-completion command whose combined stdout/stderr goes to logPath.
// The optional fields serve backend.go's runMigrations, which needs them all: alembic.ini's
// relative script_location requires the right working directory (dir); DATABASE_URL must point
// at the dynamically-selected Postgres port (env); migrationTimeout must be far longer than the
// quick Postgres commands' processTimeout (see migrationTimeout's own comment for why); and
// onLine shows each output line on the loading screen while the command runs.
type capturedCommand struct {
	exe     string
	args    []string
	logPath string
	timeout time.Duration
	dir     string
	env     []string
	onLine  func(string)
}

func (c capturedCommand) run() error {
	if err := os.MkdirAll(filepath.Dir(c.logPath), 0o755); err != nil {
		return fmt.Errorf("creating log directory for %s: %w", filepath.Base(c.logPath), err)
	}
	out, err := os.Create(c.logPath)
	if err != nil {
		return fmt.Errorf("creating log file %s: %w", c.logPath, err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), c.timeout)
	defer cancel()

	cmd := exec.CommandContext(ctx, c.exe, c.args...)
	hideWindow(cmd)
	cmd.Dir = c.dir
	if len(c.env) > 0 {
		cmd.Env = append(os.Environ(), c.env...)
	}
	output := newLineWriter(out, c.onLine)
	cmd.Stdout = output
	cmd.Stderr = output
	runErr := cmd.Run()
	out.Close()
	if runErr != nil {
		// Include the log's own content directly in the returned error, not just its path.
		// Microsoft Store certification reports never provide log file access (confirmed live,
		// issue #82: two rejections in a row, neither with a usable "Supporting files" ZIP) —
		// main.go's on-screen fatal error is the ONLY diagnostic surface a reviewer's own
		// screenshot can capture, so the real failure needs to already be in that message.
		return fmt.Errorf("%s failed: %w\n\n%s", filepath.Base(c.exe), runErr, tailLogFile(c.logPath, maxErrorLogTail))
	}
	return nil
}

// maxErrorLogTail caps how much of a failed command's log is surfaced in the on-screen error —
// generous enough for a full Python traceback (typically well under this), small enough to
// stay readable in a fixed-size window.
const maxErrorLogTail = 4000

// tailLogFile returns up to maxBytes of logPath's tail, or a placeholder if it can't be read.
// Reads the file back after the writer has already closed it (see capturedCommand.run), so
// there's no cross-platform concern about reading a still-open file.
func tailLogFile(logPath string, maxBytes int) string {
	data, err := os.ReadFile(logPath)
	if err != nil {
		return fmt.Sprintf("(could not read %s: %v)", logPath, err)
	}
	if len(data) > maxBytes {
		return "...(truncated)...\n" + string(data[len(data)-maxBytes:])
	}
	return string(data)
}

// initdb initializes a fresh data directory at c.dataDir. For the app's cluster, only ever called
// when isFirstRun reports true. This and start/stop exec real external programs, covered by the
// launcher's CI and real-machine runs rather than unit tests (see CLAUDE.md's "Installer test
// coverage policy").
func (c pgCluster) initdb() error {
	return runCapturedCommand(c.exe("initdb"), c.logPath("initdb.log"), buildInitdbArgs(c.dataDir)...)
}

// start launches postgres.exe directly, bypassing "pg_ctl start", its output going to
// postgres.log (distinct from pgctl-stop.log, pg_ctl's own output for the stop path). Not idempotent restart-safe on
// its own: unlike pg_ctl -w, there's no built-in readiness wait here, which is why waitReady is a
// separate, explicit step the caller must run afterward.
//
// Why not pg_ctl start: pg_ctl internally spawns postgres.exe via its own Windows CreateProcess
// call, with its own new console - confirmed live (issue #82's Store verification): hiding
// pg_ctl.exe's own window via hideWindow() had zero effect on postgres.exe's separately-created
// console, which stayed visible for the server's entire lifetime. Spawning postgres.exe
// ourselves puts it under our own exec.Cmd, where hideWindow() actually applies. Registering
// Postgres as a real Windows service was considered as an alternative fix and rejected: it
// requires admin privileges to register (Windows SCM's CreateService, and PostgreSQL's own
// "pg_ctl register" wrapper around it, both require elevation - confirmed, no unprivileged
// exception exists), which conflicts with this launcher's hard no-elevation design constraint.
func (c pgCluster) start(port int) (*exec.Cmd, error) {
	if err := os.MkdirAll(c.logDir, 0o755); err != nil {
		return nil, fmt.Errorf("creating log directory: %w", err)
	}
	out, err := os.Create(c.logPath("postgres.log"))
	if err != nil {
		return nil, fmt.Errorf("creating postgres log: %w", err)
	}
	cmd := exec.Command(c.exe("postgres"), buildPostgresArgs(c.dataDir, port)...)
	hideWindow(cmd)
	cmd.Stdout = out
	cmd.Stderr = out
	if err := cmd.Start(); err != nil {
		out.Close()
		return nil, fmt.Errorf("starting postgres: %w", err)
	}
	return cmd, nil
}

// postgresReadyPollInterval bounds how often waitReady retries pg_isready - short enough that a
// fast-starting Postgres isn't held up waiting on the previous poll's sleep, long enough not to
// busy-loop or flood the log directory with pg_isready's own short-lived spawns.
const postgresReadyPollInterval = 100 * time.Millisecond

// acceptingConnections runs this cluster's pg_isready against 127.0.0.1:port, reporting true only
// on exit code 0 ("the server is accepting connections normally" per pg_isready's own documented
// exit codes - 1 means rejecting connections, e.g. still starting up, 2 means no response at
// all). Deliberately not a raw TCP dial: issue #83's live functional-pass testing found a real
// race - a bare net.Dial succeeds as soon as postgres.exe's listener socket is bound, which is
// measurably earlier than the server can actually complete a real connection handshake, and
// runMigrations's asyncpg connection attempt failed with "ConnectionDoesNotExistError:
// connection was closed in the middle of operation" as a direct result. pg_isready performs a
// real, lightweight libpq-level connection attempt - the same class of check pg_ctl's own "-w"
// flag relies on internally - so it cannot report ready before Postgres genuinely can handle one.
func (c pgCluster) acceptingConnections(port int) bool {
	cmd := exec.Command(c.exe("pg_isready"), buildPgIsReadyArgs(port)...)
	hideWindow(cmd)
	return cmd.Run() == nil
}

// waitReady polls until Postgres genuinely accepts connections on 127.0.0.1:port (see
// acceptingConnections), cmd's process exits early (a real startup failure - reads its own log
// content back into the error, same #82-driven philosophy as capturedCommand.run: Microsoft
// Store certification screenshots are the only diagnostic surface available, so the real failure
// has to already be in the message), or ctx's deadline passes. Replaces "pg_ctl start"'s own
// built-in "-w" readiness wait now that start bypasses pg_ctl.
//
// Detects early exit via cmd.Wait() in a background goroutine, not crash_recovery.go's
// isPidRunning - isPidRunning's own doc comment already notes it's only a real liveness check on
// Windows (os.FindProcess always succeeds on POSIX regardless of whether the pid exists), which
// would make this function's early-exit path untestable on Linux for the wrong reason.
// cmd.Wait() is safe to call exactly once per *exec.Cmd; nothing else ever waits on the server's
// cmd (stop shuts it down via a separate "pg_ctl stop" signal, not this handle), so this is the
// only consumer.
func (c pgCluster) waitReady(ctx context.Context, cmd *exec.Cmd, port int) error {
	exited := make(chan struct{})
	go func() {
		_ = cmd.Wait()
		close(exited)
	}()

	for {
		select {
		case <-ctx.Done():
			return fmt.Errorf("postgres did not become ready before the deadline: %w\n\n%s",
				ctx.Err(), tailLogFile(c.logPath("postgres.log"), maxErrorLogTail))
		case <-exited:
			return fmt.Errorf("postgres exited unexpectedly before becoming ready\n\n%s",
				tailLogFile(c.logPath("postgres.log"), maxErrorLogTail))
		default:
		}

		if c.acceptingConnections(port) {
			return nil
		}

		time.Sleep(postgresReadyPollInterval)
	}
}

// stop gracefully stops the server. Called on window close, and on every error path once the
// server has started.
func (c pgCluster) stop() error {
	return runCapturedCommand(c.exe("pg_ctl"), c.logPath("pgctl-stop.log"), buildPgCtlStopArgs(c.dataDir)...)
}

// stopOrphan stops a server a previous, uncleanly-terminated session left running on
// c.dataDir, identified by the PID Postgres itself recorded in postmaster.pid. A no-op when
// there's no lock file, or only a stale one (Postgres cleans that up itself on its next start).
//
// Uses "pg_ctl stop -w -m immediate", not a raw kill on the postmaster pid alone - confirmed live
// during issue #119's real-VM testing that a bare kill of just the postmaster process is not
// enough: Postgres's Windows EXEC_BACKEND architecture spawns every backend (checkpointer,
// autovacuum launcher, WAL writer, background writer, ...) as its own separate OS process, and
// these do not exit instantly when the postmaster dies. Killing only the postmaster PID left
// several of these still running for a real, non-negligible window, during which
// stageIfBundleChanged's os.RemoveAll lost the race against them and failed with "The process
// cannot access the file because it is being used by another process" - observed live, not
// theoretical. "-w" makes pg_ctl wait until every one of them has actually exited.
//
// postmaster.pid's format is PostgreSQL's own, with no start-time field, so unlike
// recoverOrphanedPythonProcess this cannot rule out a recycled PID (accepted narrow risk, see
// isPidRunning).
func (c pgCluster) stopOrphan() error {
	pid, ok := readPidFromFile(filepath.Join(c.dataDir, "postmaster.pid"))
	if !ok || !isPidRunning(pid) {
		return nil
	}
	if err := runCapturedCommand(c.exe("pg_ctl"), c.logPath("pgctl-stop-orphan.log"), buildPgCtlStopImmediateArgs(c.dataDir)...); err != nil {
		return fmt.Errorf("stopping orphaned postgres: %w", err)
	}
	return nil
}

// createAppDatabase runs createdb against the just-started server - initdb only creates the
// "postgres" maintenance database, not this app's own.
func (c pgCluster) createAppDatabase(port int) error {
	return runCapturedCommand(c.exe("createdb"), c.logPath("createdb.log"), buildCreateDbArgs(port)...)
}

// ensureAppDatabase creates pgDatabaseName unless the server already has it. Run on every
// launch, not only the one that ran initdb: a first launch closed or killed between initdb and
// createdb leaves a cluster without the app's database, which no later launch would otherwise
// create.
func (c pgCluster) ensureAppDatabase(port int) error {
	out := c.logPath("app-database-exists.txt")
	if err := runCapturedCommand(c.exe("psql"), c.logPath("psql-app-database.log"), buildAppDatabaseExistsArgs(port, out)...); err != nil {
		return fmt.Errorf("checking for the application database: %w", err)
	}
	if data, err := os.ReadFile(out); err == nil && strings.TrimSpace(string(data)) == "1" {
		return nil
	}
	return c.createAppDatabase(port)
}

// startAndWait starts the server and waits until it accepts connections, stopping it again if it
// never does.
func (c pgCluster) startAndWait(port int) error {
	cmd, err := c.start(port)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), processTimeout)
	defer cancel()
	if err := c.waitReady(ctx, cmd, port); err != nil {
		_ = c.stop()
		return fmt.Errorf("waiting for postgres to become ready: %w", err)
	}
	return nil
}
