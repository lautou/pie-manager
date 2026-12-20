---
paths:
  - "installer/**"
  - "packaging/**"
---

## Distribution

How PIE Manager reaches a machine: a static Go installer on Linux and macOS (Podman containers),
a Store-distributed native launcher on Windows. This file holds what applies across the
installer; each platform and the release pipeline have their own file, loaded only when a
matching file is read:

| Rule file | Loads when reading | Covers |
|-----------|--------------------|--------|
| `windows-launcher.md` | `installer/launcher-native/**`, the MSIX/Store workflows, `backend/app/frontend.py` | the native Windows launcher, Store submission, bundled PostgreSQL, staging |
| `macos-installer.md` | `installer/*_darwin.go`, the macOS plist | macOS install, Podman Machine, the `.app` bundle |
| `win11-test-vm.md` | the VM scripts and README in `installer/testing/` | the local Windows 11 test VM and how to drive it |
| `release-pipeline.md` | `build-installer.yml`, `publish-images.yml`, `cliff.toml`, the upgrade-test seed/snapshot scripts | image publishing and scanning, install/upgrade CI tests, changelog |

Container images and PostgreSQL major bumps on Linux/macOS: `containers-and-backup.md`.

### Architecture: static Go installer

A single statically compiled binary (`CGO_ENABLED=0`), with no prerequisites.

```bash
# Install
curl -LO https://github.com/lautou/pie-manager/releases/latest/download/pie-manager-linux-amd64
chmod +x pie-manager-linux-amd64
./pie-manager-linux-amd64        # install (default subcommand)

# Launch (after install)
pie-manager start                 # or GNOME icon
```

| Subcommand | Role |
|---|---|
| `install` (default) | Pull quay.io images, write config files, create `.desktop`, start services |
| `start` | Read `.env` for port, start containers, open WebKitGTK window or browser |
| `version` | Print the installed version |

### Container images
- Published on **Quay.io** (`quay.io/ltourreau/pie-manager-*`) — **public**, no token required
- Images are version-tagged (`quay.io/ltourreau/pie-manager-backend:<version>`), the version
  pinned in `.env` via `APP_VERSION`
- Build + push automated via `publish-images.yml` on tag `vX.X.X`

Publishing and scanning them: `release-pipeline.md`.

### Installed files (Linux)
```
~/.local/share/pie-manager/   compose-prod.yaml, haproxy.cfg, .env, pie-manager (binary), VERSION
~/.local/share/pie-manager/   wrapper.py (only if WebKitGTK is available)
~/.local/share/applications/  pie-manager.desktop
~/.local/share/icons/hicolor/ pie-manager.svg + .png
~/.local/bin/                 pie-manager (symlink)
```

### Native window integration (wrapper.py / WebKitGTK) — Linux only

At install time, `deployWrapper()` checks whether Python 3 + WebKitGTK 2 (`gi`, `WebKit2 4.1`)
are available. If yes, it writes `wrapper.py` to the install directory.

`openBrowser()` in `start.go` prefers `wrapper.py` (native WebKitGTK window, no browser chrome)
over Epiphany application mode, then falls back to the default browser via `xdg-open`.

`wrapper.py` behavior:
- Opens a GTK window sized 1400 × 900.
- If the backend already responds on first launch, navigates directly to the app.
- Otherwise shows the **loading screen** and polls `GET /api/admin/version` every 600 ms;
  navigates once the backend is ready. Each poll also reads `startup-status.json`, which
  `pie-manager start` writes in the install directory (`startup_status.go`), and shows its step,
  timer and detail line: see "Startup progress screen" below.
- Intercepts navigation: external URLs are blocked, non-HTML responses trigger a file download
  (used for the database backup endpoint).

`focusExistingWindow()` in `start.go` prevents opening a second window when the user clicks
the GNOME icon while the app is already running. On Linux it tries `wmctrl`, then `xdotool` on
the first window id `xdotool search` prints (one per line), then falls back to checking whether
`wrapper.py` is in the process list via `pgrep`.

The desktop entry (`Exec=<install-dir>/pie-manager start`) always invokes `pie-manager start`,
which handles the case where containers have stopped after a reboot.

### Startup progress screen (Windows launcher and Linux window)

A start can sit for a minute or two in one step (on Windows, after an update: staging the files
while Defender scans them, then a cold Python start for Alembic). One static line under a spinner
read as a frozen app, so both loading screens show the step and its position ("Step 3 of 8"), a
bar, a timer the page runs itself (it keeps counting while Go is blocked in a step), a detail line,
and after `hintAfterSeconds` (20 s) a message that a slow step is expected.
- Windows: `progress.go`'s `startupProgress` drives `loading_page.go`'s `window.pieProgress`
  through WebView2 script calls. The plan is `plannedSteps(firstRun)`, details are throttled
  (`detailInterval`). Details come from the file copy (`stageBundledFiles` counts every job's files
  first), Alembic's output (`capturedCommand.onLine`) and `backend.log`'s last line
  (`followLogFile`). The backend's output stays a plain file, never a pipe: a long-lived child must
  not depend on the launcher to write. Each launch appends its step durations to
  `logs\startup-timings.log` (last 100 launches), success or failure: read it before guessing
  where a slow start spends its time.
- Linux/macOS: `performStart` walks `startSteps` with `startupStatus`, printing each step and
  writing `startup-status.json` (atomic rename, removed at the end), with the backend container's
  last log line while it waits. macOS has no window to show it in: it opens the default browser.
- `wrapper.py` carries a copy of the page's script; `TestLoadingScriptMatchesTheLinuxWindow` fails
  when the two differ.

## Installer test coverage policy

The Go installer (`installer/`) splits into **fully testable** (pure logic, 100% covered) and
**intentionally untestable** (real process/OS interaction, covered by CI smoke tests, never by
mocking `podman`/`exec.Command`). Apply the same split to any new installer code.

**`installer/` (container-based, Linux/macOS):**
- Fully testable, in the untagged files shared by Linux/macOS (see "Installer structure" below):
  `findAvailablePort`, `envAppPort`, `readAppPort`, `installPort`, `readInstalledVersion`,
  `updateEnvPort`, `setEnvValues`/`updateEnvFile`, `installedAppVersion`, `appReady`,
  `newHealthClient`, `detectComposeCmd`, `composeCommand`, `versionedImages`, `copyFile`, `newVendorHTTPClient`, `githubLatestAssetURL`, `downloadFile`,
  `composePostgresMajor`, `composeImageRef`, `postgresMajorMismatch`, and `pg_migrate.go`'s
  planning and checking (`composeProjectName`, `composePgVolume`, `composePgVolumeName`,
  `composePgVersionFile`, `pgDataEnv`,
  `envValue`, `readPgCredentials`, `planPostgresMigration`, `majorLess`, `pgMigrationDumpName`,
  `compareFingerprints`, `printManualMigration`; see `.claude/rules/containers-and-backup.md`),
  `writeInstallConfig`, `selfUpdateBinary`, `shouldRemoveImageTag`, `startup_status.go`
  (`startupStatus`, `lastNonBlankLine`, `firstNonBlankLine`). Each file's tests sit in its
  `<file>_test.go` (`//go:build linux`). `pullImages` pre-pulls the exact Postgres and HAProxy
  references (tag + `@sha256:` digest) parsed from the embedded `compose-prod.yaml` by
  `composeImageRef`, never a hand-written tag: a floating tag like `haproxy:alpine` pulled an
  image compose never started, while the pinned one was fetched again at `compose up`.
- `writeInstallConfig` sets only the installer's own `.env` keys (`APP_VERSION`,
  `INSTALLER_VERSION`, `APP_PORT`) and keeps every other line (`APP_BIND`, custom `POSTGRES_*`).
  When an upgrade's pull fails, `pullImages` returns the installed version and
  `writeInstallConfig` then leaves `compose-prod.yaml`, `haproxy.cfg` and `VERSION` alone: the
  embedded ones name images that were never pulled. `performStart` checks and pulls the images of
  `.env`'s `APP_VERSION` for the same reason, not this binary's `Version`.
- `performStart` treats the app as up only on a 200 from `/api/admin/version` (`appReady`, with a
  client timeout), like `wrapper.py` and the Windows launcher: HAProxy answers 503 by itself while
  the backend is down, and a plain "any HTTP answer" check skipped recreating a crash-looping
  backend.
- Untestable (exec `podman`/OS directly — covered by the CI `go build + ./pie-manager version`
  smoke test): `runInstall`, `runStartWithCompose`, `composeDown`, `forceRecreate`, `notify`,
  `podmanImageExists`, `focusExistingWindow`, `openBrowser`, `pgVersionMajor`, `confirmUpgrade`,
  `pullImages`, `removeOldImageVersions`, `backendLastLogLine`, `symlinkBinaryIntoLocalBin`, `performInstall` (thin
  sequencing glue — every decision it makes is covered by testing the pure functions it calls),
  `pg_migrate.go`'s container steps (`migratePostgresIfNeeded`, `runPostgresMigration` and its
  helpers, covered by the release's upgrade test), and everything in the platform files
  `install.go`/`start.go` (`deployWrapper`, `installDesktopAndIcon`, `runStart`...) and
  `install_darwin.go`/`start_darwin.go`.

### Running the Go tests without Go on the host

This machine has no Go toolchain, so run both modules' tests in a throwaway `golang` container,
on the version both `go.mod` files declare. Three things make it work:
- mount the **repository root**, not `installer/`: the tests read files outside their module
  (`../compose-prod.yaml`, `../assets/wrapper.py`);
- copy the embedded assets first, as `ci.yml`'s "Go installer — build smoke test" step does:
  `installer/assets/` holds gitignored copies of `compose-prod.yaml` and three `packaging/`
  files, and without them `installer` fails at build time ("pattern ... no matching files");
- `--userns=keep-id`, never a `chown` inside the container (see the root `CLAUDE.md`), and
  `HOME`/`GOPATH`/`GOCACHE` under a `/tmp` bind mount: with no `HOME`, Go's telemetry writes a
  `.config/` into the module directory.

```bash
mkdir -p installer/assets /tmp/pie-go
cp compose-prod.yaml packaging/pie-manager.{desktop,svg} packaging/pie-manager-macos-info.plist installer/assets/
podman run --rm --userns=keep-id -v "$PWD":/repo:z -v /tmp/pie-go:/go-cache:z \
  -e HOME=/go-cache/home -e GOPATH=/go-cache/path -e GOCACHE=/go-cache/build \
  -w /repo/installer docker.io/library/golang:1.27 go test ./... -cover
```

Use `-w /repo/installer/launcher-native` for the Windows launcher's module (Linux runs its tests:
the fake tools are shell scripts). Bump the image tag with the `go` line of the two `go.mod`
files.

### Installer structure

- Shared by Linux and macOS (no build constraint), one concern per file:
  - `common.go`: CLI entry point (`main`, `printUsage`), `Version`, `defaultPort`;
  - `config.go`: the install directory's files (`.env` port, `VERSION`, `writeInstallConfig`);
  - `images.go`: image repos, compose command, pull, recreate, old-version cleanup;
  - `download.go`: GitHub release assets and `downloadFile`;
  - `binary.go`: `copyFile`, `selfUpdateBinary`, the `~/.local/bin` symlink;
  - `pg_guard.go`: PostgreSQL major detection and the upgrade confirmation prompt;
  - `pg_migrate.go`: the data migration to a new PostgreSQL major;
  - `startup_status.go`: `pie-manager start`'s steps, in the terminal and the status file;
  - `flow.go`: `performInstall`/`performStart`, the sequences both platforms share.
- `install.go`, `start.go` — Linux only (`//go:build linux`), embedding the assets
- `install_darwin.go`, `start_darwin.go` — macOS (`//go:build darwin`)
- `launcher-native/`: separate Go module, the native Windows launcher (issue #82), with the same
  tested/untested split; see `windows-launcher.md`.
- `testing/`: scripts that rebuild the win11 test VM and seed the upgrade tests, not shipped;
  see `win11-test-vm.md` and `release-pipeline.md`.
