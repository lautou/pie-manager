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
`launcher-native.exe` (a WebView2 GUI shell). This fully replaced the old WSL2/Podman/winget
installer in issue #84, once #82/#83 were verified stable — see "MSIX/Microsoft Store distribution of launcher.exe
alone" below for why a hybrid Store-app-plus-elevated-installer design was never viable, and
"Test coverage and non-obvious facts" at the end of this file for the actual architecture: process orchestration, Postgres readiness (`pg_isready`, not a raw TCP dial),
console-window suppression, the PgQueuer worker, and this module's own CI coverage (#114).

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
%USERPROFILE%\PieManager\   python\ (bundled embeddable Python + backend app + frontend_dist)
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
as the containers (history: 16.14, then 18.4, `git log --grep '16.14 to 18.4'`, then 18.7). A PG18
backup couldn't be restored by the PG16 `pg_restore.exe` this launcher once bundled, which is why
it tracks the other platforms. Dependabot can't see that URL, so check EDB's latest minor at each
release: a minor bump needs no dump/restore. It stayed on 18.4 for three minor releases before
anyone noticed.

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

Drop `pgsql18\` and its packaging line once every install has opened a PG19 release. The fingerprint
query and `compareFingerprints` are duplicated from `installer/pg_migrate.go` (separate module);
`TestFingerprintSQLMatchesInstaller` and `TestCompareFingerprintsMatchesInstaller` fail if they
drift, and both modules run the shared cases in `installer/testdata/fingerprint_cases.json`.

This data directory is a plain filesystem path, not a Podman volume mount, so the container
installer's PGDATA-on-a-fresh-mount concern (`.claude/rules/containers-and-backup.md`'s
"PostgreSQL major-version bumps") doesn't apply here.

### Windows Firewall first-launch prompt (issue #82) — expected, not a bug to fix

On a fresh install, first launch shows a "Windows Security Alert" dialog ("Voulez-vous
autoriser les réseaux publics et privés à accéder à cette application ?") for the bundled
`postgres.exe`/`python.exe` (uvicorn) — both bind `127.0.0.1` only, yet the prompt still
appears. **"Loopback binds are exempt from this prompt" is folklore, not fact** — confirmed
against Microsoft's own Windows Firewall docs: the interactive notification fires on *any*
new, unrecognized executable path calling `listen()`, with no bind-address qualifier at all.
The genuinely-real loopback exemption is a separate mechanism (WFP's loopback packet
classification) that governs whether *traffic* passes the resulting rule, not whether the
*dialog* appears — which is exactly why the app is fully functional (health checks, log
files) whether or not anyone ever dismisses the dialog, confirmed live in CI where nothing is
present to click it.

**No elevation-free fix exists.** Both `netsh advfirewall`/Group Policy pre-provisioning and
the `INetFwPolicy2`/`INetFwRule` COM API are admin-gated for inbound rules with no per-user
exception — confirmed directly against Microsoft's docs, which state plainly that a
non-admin's response to the dialog only ever creates a *block* rule regardless of which
option is clicked, and that the whole automatic-rule-creation mechanism "require[s] user
interaction and administrative privilege." Adding a rule from this app's own first-run code
would either silently fail (standard user) or trigger the exact UAC-style elevation prompt
this app's whole design exists to avoid (see the #63 section below) — not an acceptable
trade to suppress a cosmetic dialog. A structural workaround (Unix-domain sockets instead of
TCP loopback) is also a dead end: `asyncpg` explicitly refuses Unix sockets on Windows
regardless of OS/Postgres support, and even if it worked for Postgres, uvicorn still needs a
real TCP listener for WebView2's `Navigate()` call — browsers don't navigate to Unix sockets
without a custom scheme handler, a much bigger redesign for zero net benefit (it would still
leave uvicorn's own listener triggering the same prompt).

**Decision: accept it as a one-time, first-run UX cost**, matching every comparable
bundled-local-server desktop app (XAMPP, local dev-server tooling, etc.) — this is
industry-standard friction, not a PIE Manager-specific defect. One meaningfully good property
worth noting: unlike WebView2's own well-documented "prompts on every update" problem (caused
by its Evergreen runtime's version-numbered install path — see WebView2Feedback #2252/#3604),
this app's bundled `postgres.exe`/`python.exe` sit at stable, non-versioned paths
(`%USERPROFILE%\PieManager\pgsql\bin\postgres.exe`, `...\python\python.exe` — see
`paths.go`), and Windows Firewall rules are keyed on full executable path with no wildcard
support — so this should be a true one-time-per-machine event on first install, not a
recurring one on every app update. `loading_page.go`'s `loadingHTMLTpl` (the WebView2 loading
screen shown while `startupSequence` runs) includes a one-line hint that this is expected and safe
to dismiss either way, so a real user isn't left wondering if something's wrong.

### MSIX/Microsoft Store distribution of launcher.exe alone — investigated and rejected (issue #63)

**Historical background** (the old WSL2/Podman `launcher.exe`/`pie-manager-windows-amd64.exe`
path this section originally describes was fully retired in issue #84 — see "Windows
installation architecture" above for the current, native/Store-only replacement). Kept here
because the decision trail — why a hybrid "Store app that downloads/elevates a separate
installer" design doesn't work — remains true regardless of what the old path's own code looked
like, and the SAC-block finding below was the direct trigger for building #82's native launcher
in the first place: Smart App Control (SAC) could hard-block the old, self-signed
`CN=PIEManager`-Authenticode-signed `launcher.exe` outright on a fresh Windows 11 install, with
no override, no local-trust-store workaround, and no fix short of a real CA-issued certificate
(confirmed live, issue #60) — because SAC only accepts signatures chained to a CA in the
Microsoft Trusted Root Program.

Issue #63 explored Store-distributing only `launcher.exe` as an MSIX package to route around
#60's Smart App Control (SAC) block (Store apps bypass SAC/SmartScreen by design), with the rest
of the app (WSL2/Podman/containers) staying a separately-elevated, sideloaded installer. Confirmed
live that a full-trust MSIX-packaged WebView2 control can reach `localhost` exactly like the
unpackaged exe (the loopback-isolation restriction only applies to sandboxed AppContainer/UWP
apps) — but **this specific shape of the approach** is a dead end, rejected twice by real
Microsoft Store certification on two separate policies:

- **10.2.5 Security** ("Installing and Updating Store Apps"): *"The product is primarily an
  installer for another app. Products distributed through the Store may only be installed
  through the Store."* — rejected an explicit "Install PIE Manager" button that downloaded and
  launched the real system installer (`pie-manager-windows-amd64.exe`) with a UAC elevation
  prompt triggered by that button click, not automatically on app launch.
- **10.1.5 Software Distribution**: *"The product promotes acquiring software outside the
  Store."* — rejected on content grounds, citing the button's own text.

A first, passive-message variant fared no better either (rejected under 10.1.2 Functionality:
*"fails to start with a message to download the App from outside the Store"*). There is no
in-between design that satisfies "the Store app must be fully functional on its own" while a
separately-elevated WSL2/Podman/container stack sits behind it — a single MSIX cannot mix an
elevated and non-elevated component, and Store certification is documented as very unlikely to
pass an app that forces elevation on launch.

**Not pursuing the paid-certificate path either** (SignPath Foundation, Azure Trusted Signing,
Sectigo/SSL.com — see #60): the realistic recurring cost (~$370-410/year) isn't justified for a
personal project, and even a paid cert must still build reputation with Microsoft's cloud
service before SAC reliably allows it through, so it wouldn't even be a guaranteed fix. SAC
checks whether a signature chains to a CA in the Microsoft Trusted Root Program — not whether
the signature is otherwise valid — so a self-signed certificate can never satisfy it either, no
matter how it's deployed or locally trusted.

**This does not mean no free fix exists — see issue #65/#82.** The rejections above specifically
targeted *downloading a separate installer at runtime + requesting elevation*, not Store
distribution itself. #65's own research (prompted by these exact rejections) found that an app
bundling **everything** it needs inside the MSIX package — no network download, no elevation, no
external installer, only ordinary non-elevated child processes — doesn't trigger either rejected
policy. #82 is the resulting native-Windows-port MVP (bundled Postgres + bundled Python backend,
no WSL2/Podman at all) — it landed, passed real Store certification, and is now the only
Windows distribution path (issue #84 retired the old WSL2/Podman installer once #82/#83 were
verified stable). SAC is no longer a concern at all for this app: Store-distributed apps bypass
SAC/SmartScreen by design.

**The Partner Center reservation from this investigation is still valid and reused by #82,
not recreated:** real identity `Name="PIEManager.PIEManager"`,
`Publisher="CN=2654AE3A-D473-41CE-8C17-0C2734C3B4A3"` (PFN
`PIEManager.PIEManager_9h5hzpm8nc7w0`, Store ID `9PM8GPSMJG0N`,
listing at https://apps.microsoft.com/detail/9PM8GPSMJG0N). Confirmed still present in the
Partner Center dashboard (2026-08-16), including a **privacy policy already drafted and on
file** that remains accurate for #82's architecture too (self-hosted, no data collected/
transmitted by the publisher, the only outbound network calls are public Yahoo Finance price
lookups, everything else stored locally) — no need to re-draft it. Category: Finances
personnelles > Banque + investissements. Support URL already set to the GitHub repo. A signing
certificate for local sideload testing must have a `Subject` matching this exact `Publisher` CN
(a real MSIX requirement, not just a trust nicety) — see `installer/launcher-native/
AppxManifest.xml` and `build-installer.yml`'s `package-native-launcher-msix` job for the real
packaging pipeline using this identity.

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
  the pure functions it calls), and all of `main.go` (WebView2/window glue). Covered by the CI
  install+launch smoke test (`package-native-launcher-msix` job): installs the real MSIX,
  launches it via `shell:AppsFolder`, polls `/api/admin/version`.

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
  str(Path.cwd()))`, not an `--app-dir` flag — confirmed against the installed
  `pgqueuer==2.3.1` source, no such flag exists.
- `startBackend`'s `cmd.Env` must prefix `PATH` with `pgBinDir(home)` — the
  backup/restore endpoints (`backup_service.py`) shell out to bare `pg_dump`/`pg_restore` by name, and the
  launcher's inherited `PATH` has no reason to include the bundled `pgsql\bin`.
- `backup_service.py`'s `pg_dump`/`pg_restore` subprocess calls decode stderr with `errors="replace"`,
  never a bare `.decode()` — stderr encoding depends on the OS console codepage (a
  French-locale Windows install emits cp1252, not UTF-8), and an undecodable byte must never
  crash the handler before it can report the real underlying error. Both calls also catch
  `OSError` around the launch itself, a distinct failure mode from a bad exit code (e.g.
  Defender blocking an unsigned, never-run binary).
- `pg_version_guard.go` only reads the two majors, the bundled `postgres.exe --version` and
  `pgdata\PG_VERSION`; the migration itself is `pg_migrate.go` ("Bundled PostgreSQL and its
  major-version upgrades" above).
