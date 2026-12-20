---
paths:
  - "installer/launcher-native/**"
  - "backend/app/frontend.py"
  - ".github/workflows/build-installer.yml"
  - ".github/workflows/publish-store.yml"
---

## Native Windows launcher

### Windows installation architecture (native, Store-distributed — issue #82/#83/#84)

On Windows, PIE Manager is distributed exclusively through the Microsoft Store
(`installer/launcher-native/`, PFN `PIEManager.PIEManager_9h5hzpm8nc7w0`, Store ID
`9PM8GPSMJG0N`) as a single self-contained MSIX package. No WSL2, no Podman, no containers, no
elevation: the package bundles its own Postgres binaries and an embeddable Python interpreter
running the real backend directly as native child processes, orchestrated by
`launcher-native.exe` (a WebView2 GUI shell). See "Store certification constraints" below for
why everything must live in one non-elevated package, and "Test coverage and non-obvious facts"
at the end of this file for process orchestration, Postgres readiness, console-window
suppression and the PgQueuer worker.

Auto-update is handled entirely by the Microsoft Store, like any other Store app — no
in-app update mechanism, no Scheduled Task, no manual re-run needed.

**Store submission (`publish-store.yml`).** A tag push builds the MSIX, attaches it to the GitHub
release, then the `publish-store` job submits that release asset for certification. Once
certified, the Store pushes it to every install, and nothing can be tested between the build and
users. For a risky release (e.g. a PostgreSQL major upgrade of the data directory):
1. set the repository variable `DEFER_STORE_PUBLISH` to `true` before tagging
   (`gh variable set DEFER_STORE_PUBLISH --body true`), so the release stays GitHub-only;
2. run `installer/testing/03-upgrade-test.py` on the win11 VM with the previous release's MSIX
   and this one (keep the previous one and its `.cer`: the tag push deletes every older
   release), see `win11-test-vm.md` and `installer/testing/README.md`;
3. run `gh workflow run publish-store.yml -f tag=vX.Y.Z`, then `gh variable delete
   DEFER_STORE_PUBLISH`.

A manual `build-installer.yml` dispatch can't stand in for step 2: it reuses the latest
release's version, and Windows won't install a package over one with the same version.

### Installed files (Windows)
```
%USERPROFILE%\PieManager\   pgdata (Postgres data dir), pgsql\ (bundled Postgres binaries)
%USERPROFILE%\PieManager\   pgdata-pg18\, backups\ (kept by a PostgreSQL major upgrade)
%USERPROFILE%\PieManager\   python\ (bundled embeddable Python + backend app and migrations)
%USERPROFILE%\PieManager\   frontend_dist\ (the built frontend the backend serves)
%USERPROFILE%\PieManager\   logs\ (backend.log, postgres.log, worker.log, etc.)
Start Menu                  PIE Manager  (Store-installed MSIX, → launcher-native.exe)
```
Deliberately never under `AppData`/`LocalAppData` — MSIX transparently redirects any write
there to a location wiped on uninstall (confirmed live, #76/#82).

### `app/frontend.py`'s `mount_frontend` must set `Cache-Control: no-cache` on `index.html`

The native launcher's WebView2 instance is a **persistent** browser profile (not ephemeral like
a normal CI/ad hoc test) — it survives across app restarts and even MSIX reinstalls. `index.html`
is requested at a stable, unhashed URL (`/`), unlike Vite's content-hashed asset filenames — a
client that caches it without revalidating will keep serving a stale index.html (and therefore
stale asset references) indefinitely, no matter how many times `frontend_dist` is rebuilt and
correctly re-staged on disk (`git log --grep 'Cache-Control'`, issue #118).

**Fix**: `mount_frontend`'s `FileResponse` calls set `Cache-Control: no-cache` explicitly for
`index.html` (forces revalidation via the ETag/Last-Modified `FileResponse` already sets) and
`public, max-age=31536000, immutable` for everything else under `/assets/` (safe, since Vite's
content-hash filenames never reuse a URL for different content). If `mount_frontend` is ever
rewritten (e.g., swapped for `StaticFiles`), preserve this exact split — don't let index.html
fall back to default/heuristic caching again.

**`stageBundledFiles` (`staging.go`) must always re-copy `frontend_dist` on every launch, never
skip-if-marker-present** (`git log --grep 'always re-stage frontend_dist'`): a marker-file check
left the staged, writable `%USERPROFILE%\PieManager\frontend_dist` the backend actually serves
from frozen at whatever the first-ever install shipped, even though the installed MSIX's own
read-only `frontend_dist` was correctly updated on every upgrade — checking *that* copy alone
looks like confirmation while the copy actually served to the browser silently never changes.
`frontend_dist` now always wipes and re-copies on every launch (cheap — a few MB, unlike the
~130MB pgsql/Python interpreter bundles, which use a real content-based check instead — see
below). **When debugging "a fix isn't taking effect" on the native launcher, check what the
browser actually loaded** (`document.scripts[0].src` + `fetch(...).then(t => t.includes(...))`
in devtools) **before trusting either the MSIX package contents or the Cache-Control header
alone** — three independent layers (package contents, staged copy, browser cache) can each look
correct in isolation while the end-to-end result is still stale.

**Same root cause hit the backend's own app source and Alembic migrations, not just binaries**
(`git log --grep 'backend app source'`, issue #121): `build-installer.yml`'s packaging step
copies `backend/app`, `backend/alembic.ini`, and `backend/alembic` into the same `python/` tree
as the embeddable interpreter (`backendAppDir(home)` is literally `pythonDir(home)`, see
`backend.go`), so the interpreter's skip-if-present marker also gated the FastAPI app code and
migration scripts, which change on nearly every release — worse than the frontend case, since
`runMigrations` runs `alembic upgrade head` against these exact staged scripts on every launch.
**Fix**: `staging.go`'s `plannedStagingJobs` always lists `app/`, `alembic/` and `alembic.ini`,
wiped and re-copied on every launch, same pattern as `frontend_dist` — only the interpreter and its
site-packages use a different mechanism, described next.

**`pgsql`/the Python interpreter re-stage on a real content-based check, not an exe-presence
marker** (`git log --grep 'version-aware re-staging'`, issue #119). The old marker (presence of
`postgres.exe`/`python.exe`) couldn't detect a genuine content change, and — since
`filepath.WalkDir` visits entries in lexical order — `bin/postgres.exe` (alphabetically before
`lib/`, `share/`) could already exist after a copy interrupted partway through, so the marker
could misread a partial copy as "fully staged" with no way to self-correct. **Fix**:
`build-installer.yml` writes a `bundle-id.txt` manifest into `pkgRoot/pgsql/` and
`pkgRoot/python/` at packaging time, computed from each payload's actual build inputs (the pgsql
download URL; the Python version + a `Get-FileHash` of `requirements.txt`) — deliberately
**not** this app's own release `Version`, which would force a needless ~150-250MB re-copy on
every ordinary update. `staging.go`'s `bundleJob` compares this against a
`staged-bundle-id.txt` that `stagingJob.run` writes into the data directory only *after* the copy
fully succeeds, re-staging whenever they differ or no staged id exists yet. **MakeAppx gotcha**: the manifest
files are named `bundle-id.txt`, not `.bundle-id` — MakeAppx excludes dot-prefixed files/folders
from a package by default, which would silently drop the manifest from every real MSIX build
while local Go tests kept passing.

Re-staging pgsql/the interpreter this way needs any orphaned `postgres.exe`/`python.exe` from a
previous, uncleanly-terminated session cleared first — Windows locks a directory a running
executable still holds open. `crash_recovery.go`'s `recoverFromPreviousSession` runs before
`stageBundledFiles` (not just before Postgres starts), and also covers the backend/worker via a
self-written `backend.pid`/`worker.pid` record (`writePidRecord`, `backend.go`'s
`recordSpawnedPid`) that also tracks process start time (`processStartTime`,
`processtime_windows.go`) and re-verifies it before killing anything — closing the PID-reuse
false-positive gap `isPidRunning`'s own doc comment accepts as a narrow, unfixed risk for
Postgres specifically.

### Bundled PostgreSQL and its major-version upgrades (`pg_migrate.go`)

`build-installer.yml`'s EDB Windows download URL pins PostgreSQL 19 for `pgsql\`, the same major
as the containers: a backup made on one platform must load on another, and an older
`pg_restore.exe` can't read a newer server's dump. Dependabot can't see that URL, so check EDB's
latest minor at each release (a minor bump needs no dump and reload).

A major bump migrates the data directory at the first launch after the Store update
(`preparePgData`, after staging and before first-run detection), the PostgreSQL docs'
dump/restore way. `pg_upgrade` is out: on Windows it needs an administrator account. The package
also bundles the previous major (`pgsql18\`), since the Store has
already removed the old package. The sequence:
1. stage `pgsql18\` and start it on `pgdata`;
2. fingerprint every table, then `pg_dump` 19 into `%USERPROFILE%\PieManager\backups\`;
3. `initdb` 19 into `pgdata-new`, `pg_restore --single-transaction`, `ANALYZE`, fingerprint again;
4. on a match, write the `pgdata-new.verified` marker, rename `pgdata` to `pgdata-pg18`, then
   `pgdata-new` to `pgdata`.

Any failure before the marker leaves `pgdata` untouched and the next launch retries. A crash
between the two renames is finished by the next launch (`finishPgDataSwap`). Renames retry for a
few seconds, since an antivirus scan can hold a file open after the server exits. `pgdata-pg18` is
never deleted. A downgrade, or a data major the package has no binaries for, is refused untouched
with a "contact support" message: the Store leaves no old version to reopen and back up with.

Checked against real binaries once (PG18 and PG19 wrappers in a `postgres:19` container running
`preparePgData`, 2026-12-19): data identical, sequences carried over, and the PG19 `pg_ctl` stops an
orphaned PG18 server, so crash recovery before the upgrade works. One expected oddity: an
`immediate` stop is a crash for PostgreSQL, so sequences jump by up to 32 on the next start.

Drop `pgsql18\` once every install has opened a PG19 release: its staging and signing lines in
`build-installer.yml` (`grep pgsql18`). The fingerprint
query and `compareFingerprints` are duplicated from `installer/pg_migrate.go` (separate module);
`TestFingerprintSQLMatchesInstaller` and `TestCompareFingerprintsMatchesInstaller` fail if they
drift, and both modules run the shared cases in `installer/testdata/fingerprint_cases.json`.

This data directory is a plain filesystem path, not a Podman volume mount, so the container
installer's PGDATA-on-a-fresh-mount concern (`.claude/rules/containers-and-backup.md`'s
"PostgreSQL major-version bumps") doesn't apply here.

### Windows Firewall first-launch prompt (issue #82) — expected, not a bug to fix

On a fresh install, the first launch shows a "Windows Security Alert" for the bundled
`postgres.exe`/`python.exe`, although both bind `127.0.0.1` only: Windows Firewall prompts for
any new executable path calling `listen()`, whatever the address, and the app works whether or
not the dialog is answered. **No elevation-free fix exists**: firewall rules (`netsh`, Group
Policy, the `INetFwPolicy2` COM API) need admin rights, and Unix sockets are out (`asyncpg`
refuses them on Windows, and WebView2 still needs uvicorn's TCP listener). **Decision: accept
it.** The rule is keyed on the full executable path, and these paths are stable
(`paths.go`), so it happens once per machine, not on every update. `loading_page.go`'s
`loadingHTMLTpl` carries a one-line hint that the dialog is expected and safe to dismiss.

### Store certification constraints (issue #63, #65)

The Store rejected a Store app that downloads or elevates a separate installer (policies 10.2.5
"primarily an installer for another app", 10.1.5 "promotes acquiring software outside the Store"
and 10.1.2 "fails to start with a message to download the App from outside the Store"). A
single MSIX bundling everything, with no download, no elevation and only non-elevated child
processes, passes certification (#65/#82). Store apps also bypass Smart App Control, which
blocks a self-signed executable outright. The Partner Center identity is
`Name="PIEManager.PIEManager"`, `Publisher="CN=2654AE3A-D473-41CE-8C17-0C2734C3B4A3"` (PFN and
Store ID at the top of this file); a certificate for local sideload testing must have a `Subject`
matching that `Publisher` (see `AppxManifest.xml` and `build-installer.yml`'s
`package-native-launcher-msix` job). The privacy policy on file in Partner Center states that
the publisher collects no data and everything stays local: update it if that ever changes.

### Test coverage and non-obvious facts (`installer/launcher-native/`)

Separate Go module: no Podman, a bundled Postgres and Python backend run as child processes.
Packaging assets (`AppxManifest.xml`, `gen-assets/`, `winres/`) live in the module. Same
fully-tested/untestable split as the container installer (`distribution.md`'s "Installer test
coverage policy", which also has the command to run these tests without Go on the host).

- Fully tested: `paths.go`, `ports.go`, the arg-builder functions in `postgres.go`/`backend.go`/
  `pg_migrate.go` (`buildInitdbArgs`, `buildPostgresArgs`, `buildPgCtlStopArgs`, `buildCreateDbArgs`,
  `buildPgDumpArgs`, `buildPgRestoreArgs`, `buildPsqlArgs`, `databaseURL`, `buildUvicornArgs`,
  `healthURL`, `buildPgqueuerArgs`), `runCapturedCommand`, `stopChildProcess`, `waitForHealth`,
  `readPidFromFile`, `hideWindow`, every `pgCluster` method (`postgres.go`: `initdb`, `start`,
  `waitReady`, `stop`, `stopOrphan`, `createAppDatabase`, `ensureAppDatabase`, `startAndWait`),
  `waitForProcessHealth`,
  `writePidRecord`/`readPidRecord`, `processStartTime`, all of `pg_migrate.go` (the whole
  upgrade, swap included, runs against shell-script stand-ins for the PostgreSQL tools), all
  of `staging.go`, `progress.go` and `loading_page.go`. Fake tools are shell scripts named `*.exe` (`writeFakeExecutable`), so these
  tests run on Linux, not on Windows.
- Untestable (real process spawn / OS liveness check): `startBackend`, `startWorker`,
  `isPidRunning`, `recoverFromPreviousSession`, `recoverOrphanedPythonProcess`,
  `killPid`, `waitForBackend`, `startupSequence` (top-level orchestrator — its decisions are covered by testing
  the pure functions it calls), and all of `main.go` (WebView2/window glue). Not covered in CI:
  `package-native-launcher-msix` only checks that the MSIX installs (`Add-AppxPackage`), since
  launching it needs an interactive session (#116). Launch and upgrade are tested on the win11
  VM (`installer/testing/03-upgrade-test.py`).

Non-obvious facts (`git log --grep '#<issue>'` has each fix's history; the data directory, staging
and PostgreSQL facts are in their own sections above):

- `hideWindow` sets `CreationFlags: CREATE_NO_WINDOW` (raw `0x08000000`, not exported by Go's
  `syscall` on Windows) rather than `SysProcAttr.HideWindow`, which only hides a console
  *after* Windows allocates one. Matters specifically for Postgres: its Windows `EXEC_BACKEND`
  architecture (no `fork()`) has the postmaster relaunch itself via internal `CreateProcess`
  calls per background worker, each of which would otherwise get its own visible console.
- `pgCluster.start` launches `postgres.exe` directly rather than via `pg_ctl start`, because
  `pg_ctl` spawns `postgres.exe` through its own `CreateProcess` call with a console window
  that `hideWindow()` on the `pg_ctl.exe` process has no influence over. A real Windows
  service (`CreateService`/`pg_ctl register`) was considered and rejected — both hard-require
  admin elevation, conflicting with this launcher's no-elevation design.
- `healthTimeout` (`orchestrator.go`) is 3 minutes, not 30s: a cold first start (Defender
  scanning the freshly staged Python files) took up to 3 minutes on the test VM, and 30s
  failed the launch until the user relaunched. The wait ends as soon as the backend answers,
  or as soon as its process exits (`waitForProcessHealth`, the error carrying `backend.log`'s
  tail like `pgCluster.waitReady` does with `postgres.log`).
- The application database is checked on every launch (`ensureAppDatabase`: `psql` on the
  `postgres` database, then `createdb` only when `pie_db` is missing), not only on the launch that
  ran initdb: first-run detection keys on `PG_VERSION`, so a first launch closed between initdb and
  createdb used to leave a cluster no later launch gave a database.
- Closing the window mid-startup cancels `startupSequence`'s context: it checks it between steps
  and while waiting for the backend, stops what it had started, and `main` waits for it to unwind
  before `shutdown()`, so no Postgres or backend outlives the window.
- `pgCluster.waitReady` polls the bundled `pg_isready.exe`, not a raw TCP dial — a bare
  `net.Dial` succeeds as soon as the listener socket is bound, measurably before the server
  can complete a real connection handshake, which broke `runMigrations` with "connection was
  closed in the middle of operation."
- `startWorker` needs `cmd.Dir = backendAppDir(home)`: pgqueuer's own factory-loading
  (`adapters/cli/factories.py`) resolves `module:function` via `sys.path.insert(0,
  str(Path.cwd()))`; pgqueuer has no `--app-dir` flag.
- `startBackend`'s `cmd.Env` must prefix `PATH` with `pgBinDir(home)` — the
  backup/restore endpoints (`backup_service.py`) shell out to bare `pg_dump`/`pg_restore`/`psql` by name, and the
  launcher's inherited `PATH` has no reason to include the bundled `pgsql\bin`.
- `backup_service.py`'s subprocess calls decode stderr with `errors="replace"`,
  never a bare `.decode()` — stderr encoding depends on the OS console codepage (a
  French-locale Windows install emits cp1252, not UTF-8), and an undecodable byte must never
  crash the handler before it can report the real underlying error. Every call also catches
  `OSError` around the launch itself, a distinct failure mode from a bad exit code (e.g.
  Defender blocking an unsigned, never-run binary).
- `pg_version_guard.go` only reads the two majors, the bundled `postgres.exe --version` and
  `pgdata\PG_VERSION`; the migration itself is `pg_migrate.go` ("Bundled PostgreSQL and its
  major-version upgrades" above).
