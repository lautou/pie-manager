// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"context"
	"fmt"
	"os/exec"
	"time"
)

// healthTimeout bounds how long we wait for the backend to become reachable after spawning it.
// The wait ends as soon as it answers, so a generous bound costs nothing on a normal start. A
// cold first start (Windows Defender scanning the freshly staged Python files) took over 30s
// on the test VM and failed with "backend did not become healthy before the deadline", until
// the user relaunched the app.
const healthTimeout = 3 * time.Minute

// nativeSession holds everything the orchestrator needs to clean up on shutdown.
type nativeSession struct {
	home       string
	ports      ports
	backendCmd *exec.Cmd
	workerCmd  *exec.Cmd
}

// backendLogPollInterval is how often the loading screen re-reads backend.log's last line while
// waiting for the backend to answer.
const backendLogPollInterval = 500 * time.Millisecond

// startupSequence runs the full launch orchestration: data-directory setup, staging the
// package's bundled pgsql/python from its own read-only install directory, first-run detection,
// crash recovery, Postgres init/start, creating the app's database when missing, and spawning
// the backend and the PgQueuer worker (issue #83).
//
// ctx is cancelled when the window closes mid-startup: the sequence checks it between steps (and
// while waiting for the backend), stops whatever it already started, and returns ctx's error, so
// closing the window never leaves Postgres or the backend running.
//
// progress shows each step on the loading screen with its position, a running timer and a
// detail line (files copied, Alembic's output, the backend's last log line), so a slow step
// (minutes on a first run or after an update: Windows Defender scanning the freshly staged files,
// a cold Python start) never looks like a frozen window. Each step's duration is appended to
// startup-timings.log, success or failure, to find where the time goes.
//
// It composes preparePgData, the pgCluster methods, startBackend/startWorker and
// recoverFromPreviousSession - already-documented process-spawning functions (see
// pg_migrate.go/postgres.go/backend.go/crash_recovery.go) - so this function is itself not meaningfully
// unit-testable and is covered instead by the CI install+launch smoke test planned for this MVP
// (see issue #82's sequencing). This matches this project's own established policy for the
// existing Podman-based installer's equivalent orchestration functions (runInstall,
// runStartWithCompose in installer/install.go) - every individual decision this function makes
// (paths, args, port selection, first-run detection, the step plan) is already extracted into
// separately tested, pure functions; this is deliberately kept as thin sequencing glue with no
// logic of its own worth testing in isolation.
func startupSequence(ctx context.Context, pkgRoot, home string, progress *startupProgress) (*nativeSession, error) {
	defer func() {
		_ = appendTimingsLine(startupTimingsLogPath(home), formatTimings(Version, time.Now(), progress.finish()), maxTimingsLines)
	}()

	// begin starts the next step, unless the window was closed meanwhile.
	begin := func(key stepKey) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		progress.begin(key)
		return nil
	}

	progress.begin(stepDataDirs)
	if err := ensureDataDirs(home); err != nil {
		return nil, fmt.Errorf("preparing data directories: %w", err)
	}

	// Must run before stageBundledFiles, not after (issue #119): once staging can delete+recopy
	// pgsql/the Python interpreter on a bundle-id mismatch, os.RemoveAll fails on Windows if an
	// orphaned postgres.exe/python.exe from a previous, uncleanly-terminated session still holds
	// that directory open - any such orphan must be cleared out first.
	if err := begin(stepPreviousSession); err != nil {
		return nil, err
	}
	if err := recoverFromPreviousSession(home); err != nil {
		return nil, fmt.Errorf("recovering from a previous session: %w", err)
	}

	// Confirmed live (a real end-to-end test of this exact orchestration, before this fix):
	// initdb.exe fails with "fork/exec ... le fichier spécifié est introuvable" without this -
	// ensureDataDirs only creates empty directories, it never populates them from the package's
	// own bundled pgsql/python folders, which cannot execute in place from the package's
	// read-only install directory (confirmed in #76's poc for the same reason).
	if err := begin(stepStageFiles); err != nil {
		return nil, err
	}
	if err := stageBundledFiles(pkgRoot, home, progress.fileProgress); err != nil {
		return nil, fmt.Errorf("staging bundled files: %w", err)
	}

	// Must run after staging (it runs the freshly staged postgres.exe --version) and before
	// first-run detection: finishing an interrupted upgrade is what puts a cluster back in pgdata.
	if err := begin(stepPgCompat); err != nil {
		return nil, err
	}
	if err := preparePgData(pkgRoot, home, progress.detail); err != nil {
		return nil, err
	}

	firstRun := isFirstRun(home)
	progress.setPlan(plannedSteps(firstRun))
	db := appCluster(home)
	p := selectPorts()

	if firstRun {
		if err := begin(stepInitDB); err != nil {
			return nil, err
		}
		if err := db.initdb(); err != nil {
			return nil, fmt.Errorf("initializing database: %w", err)
		}
	}

	if err := begin(stepStartDB); err != nil {
		return nil, err
	}
	if err := db.startAndWait(p.Postgres); err != nil {
		return nil, fmt.Errorf("starting postgres: %w", err)
	}
	// From here on, every failure or cancellation stops what has been started.
	fail := func(err error, children ...*exec.Cmd) (*nativeSession, error) {
		for _, c := range children {
			_ = stopChildProcess(c)
		}
		_ = db.stop()
		return nil, err
	}

	// Every launch, not just the one that ran initdb: a first launch closed between initdb and
	// createdb must still get its database (ensureAppDatabase is a no-op when it exists).
	if err := begin(stepCreateDB); err != nil {
		return fail(err)
	}
	if err := db.ensureAppDatabase(p.Postgres); err != nil {
		return fail(fmt.Errorf("creating application database: %w", err))
	}

	// Every launch, not just first run - an app update carrying new migrations needs them
	// applied the next time the user opens the app, mirroring compose-prod.yaml's own
	// unconditional "alembic upgrade head && uvicorn" startup sequence.
	if err := begin(stepMigrations); err != nil {
		return fail(err)
	}
	if err := runMigrations(home, p.Postgres, progress.detail); err != nil {
		return fail(fmt.Errorf("applying database migrations: %w", err))
	}

	if err := begin(stepBackend); err != nil {
		return fail(err)
	}
	backendCmd, err := startBackend(home, p.Backend, p.Postgres)
	if err != nil {
		return fail(fmt.Errorf("starting backend: %w", err))
	}
	if err := waitForBackend(ctx, home, backendCmd, p.Backend, progress); err != nil {
		return fail(fmt.Errorf("waiting for backend to become healthy: %w", err), backendCmd)
	}

	// Started only once the backend is confirmed healthy - the worker's own schema/DB
	// dependency is already satisfied by runMigrations above regardless, but gating it on a
	// healthy backend means a worker-start failure is reported against a known-good baseline
	// rather than compounding with an already-uncertain backend state.
	if err := begin(stepWorker); err != nil {
		return fail(err, backendCmd)
	}
	workerCmd, err := startWorker(home, p.Postgres)
	if err != nil {
		return fail(fmt.Errorf("starting worker: %w", err), backendCmd)
	}

	return &nativeSession{home: home, ports: p, backendCmd: backendCmd, workerCmd: workerCmd}, nil
}

// waitForBackend waits up to healthTimeout (or until ctx is cancelled) for the backend to answer,
// failing early if its process exits, and shows backend.log's last line on the loading screen
// meanwhile.
func waitForBackend(ctx context.Context, home string, backendCmd *exec.Cmd, backendPort int, progress *startupProgress) error {
	ctx, cancel := context.WithTimeout(ctx, healthTimeout)
	defer cancel()
	stop := make(chan struct{})
	defer close(stop)
	go followLogFile(backendLogPath(home), backendLogPollInterval, stop, progress.detail)
	return waitForProcessHealth(ctx, backendCmd, backendPort, backendLogPath(home))
}

// shutdown gracefully stops the worker and backend, then Postgres, in that order - both child
// processes should stop accepting/processing work before their database connection is torn out
// from under them. Called on window close. Safe to call on a nil session (e.g. if
// startupSequence itself failed before a session was ever created).
func (s *nativeSession) shutdown() {
	if s == nil {
		return
	}
	_ = stopChildProcess(s.workerCmd)
	_ = stopChildProcess(s.backendCmd)
	_ = appCluster(s.home).stop()
}
