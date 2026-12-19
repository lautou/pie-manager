---
paths:
  - "installer/**"
  - "packaging/**"
  - "backend/app/frontend.py"
  - ".github/workflows/build-installer.yml"
  - ".github/workflows/publish-images.yml"
  - "cliff.toml"
---

## Distribution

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
- Images are version-tagged: `quay.io/ltourreau/pie-manager-backend:1.0.0` (pinned in `.env` via `APP_VERSION`)
- Build + push automated via `publish-images.yml` on tag `vX.X.X`

### Container image vulnerability scanning (Trivy)

`publish-images.yml` scans both published images with Trivy (`severity: HIGH,CRITICAL`) on every
release, with `ignore-unfixed: true` — Debian OS-package CVEs with no upstream fix are common and
not actionable (confirmed live: 103 such HIGH/CRITICAL findings on a single release, see #11/#18), so
filtering them out keeps the report limited to CVEs that can actually be fixed by bumping a
pinned version.

`msgpack`/`setuptools` (the two HIGH CVEs `requirements.txt` had no lever to fix — see #11) are
now structurally gone from the backend image via the multi-stage build in #20 (see
`.claude/rules/containers-and-backup.md`'s "Container architecture" section) rather than suppressed in the scan config.

**Real release gate since #21** (`exit-code: 1`, no `continue-on-error`) — the filtered scan ran
clean (0 findings) across 6 consecutive releases (v1.3.2 through v1.4.3) before this was flipped,
mirroring `test-linux-install`'s progressive-hardening pattern below.

**Scans happen BEFORE push, not after — this matters, don't revert to post-push scanning.**
Each image is built, saved to a local tarball (`podman save`), and scanned from that tarball via
Trivy's `input:` option before any `podman push` runs. The previous layout scanned the
already-pushed `image-ref:` from the registry — with `exit-code: 1` that would only fail the CI
run *after* a vulnerable image was already public on Quay.io, since a job failure can't retract a
push. `input:` (a local tar produced by `podman save`) is the scan path Trivy's own docs actually
document for a local, unpushed image; `image-ref:`'s registry-vs-local-daemon auto-detection is
undocumented for Podman specifically, so it isn't relied on. Gating only `:latest` was considered
and rejected too — `compose-prod.yaml`/the installer always pin the exact version tag, never
`:latest`, so a real end-user install would never have been protected by that alone.

### Backend backup/restore smoke test (`smoke-test-backend`, #45)

`publish-images.yml`'s `smoke-test-backend` job (`needs: publish`, `continue-on-error: true` —
same progressive-hardening pattern as `test-linux-install`) runs a real
`pg_dump`/`pg_restore` round-trip against the just-published backend image: starts a real
`postgres:19-alpine` GitHub Actions service (no volume mount at all — a GitHub Actions service
container uses its own ephemeral storage, so the PGDATA/mount-layout fix documented in
`.claude/rules/containers-and-backup.md`'s "PostgreSQL major-version bumps" section doesn't apply here), runs the image via
`podman run --network host` (so `localhost:5432` inside the container reaches the
service's host-published port) with the same `alembic upgrade head && uvicorn ...` command as
`compose-prod.yaml`, waits for `/api/admin/health`, seeds one portfolio, downloads
`/api/admin/backup`, re-uploads it to `/api/admin/restore`, then confirms the seeded portfolio is
still present. This exists because #20's multi-stage build hand-copies `pg_dump`/`pg_restore`'s
shared-library closure instead of apt-installing `postgresql-client`, and the Containerfile's own
build-time check (`pg_dump --version`) only proves the binaries *start* — it can't catch a future
base-image bump breaking the closure in a way that only surfaces against a real database. Verified
locally end-to-end (same commands, standalone containers) before landing.

### Dependabot + pinned base image digests

`.github/dependabot.yml` covers 6 ecosystems: `pip`/`npm`/`docker` (backend and frontend each),
`docker-compose` (root, covers both `compose.yaml` and `compose-prod.yaml`), and
`github-actions`. Every base image (`Containerfile` `FROM` lines, `compose.yaml`/
`compose-prod.yaml` `image:` lines) carries a `@sha256:` digest pin alongside its tag — without a
digest, Dependabot's `docker`/`docker-compose` ecosystems have nothing discrete to bump, and the
base image silently drifts underneath a floating tag (see #11/#19: a Trivy-flagged package was
already gone from a same-tag rebuild days later). If a Dependabot PR changes the tag itself (not
just refreshes the digest on the same tag), the "match CI's Python version" verification rule
above still applies — a passing CI job doesn't prove the Containerfile itself still builds.
`backend/Containerfile` has **two** `FROM` lines since its multi-stage refactor (#20, both
pinned to the same base+digest) — a Dependabot PR bumping one must bump both, or the
`builder` stage's `ldd`-computed shared-library closure ends up staged for a different glibc
than the `runtime` stage actually ships. `frontend/Containerfile` also has two `FROM` lines
since its own multi-stage refactor (#13) — same rule: bump both together.

### MSIX/Microsoft Store distribution of launcher.exe alone — investigated and rejected (issue #63)

**Historical background** (the old WSL2/Podman `launcher.exe`/`pie-manager-windows-amd64.exe`
path this section originally describes was fully retired in issue #84 — see "Windows
installation architecture" below for the current, native/Store-only replacement). Kept here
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
this app's whole design exists to avoid (see the #63 section above) — not an acceptable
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

### Installed files (Linux)
```
~/.local/share/pie-manager/   compose-prod.yaml, haproxy.cfg, .env, pie-manager (binary), VERSION
~/.local/share/pie-manager/   wrapper.py (only if WebKitGTK is available)
~/.local/share/applications/  pie-manager.desktop
~/.local/share/icons/hicolor/ pie-manager.svg + .png
~/.local/bin/                 pie-manager (symlink)
```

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

### Installed files (macOS)
```
~/Library/Application Support/PieManager/   compose-prod.yaml, haproxy.cfg, .env, pie-manager (binary), VERSION
~/Library/LaunchAgents/                     com.pie-manager.podman-start.plist
~/Applications/                             PIE Manager.app  (Contents/MacOS/pie-manager-launcher)
~/.local/bin/                               pie-manager (symlink)
```

### Windows installation architecture (native, Store-distributed — issue #82/#83/#84)

On Windows, PIE Manager is distributed exclusively through the Microsoft Store
(`installer/launcher-native/`, PFN `PIEManager.PIEManager_9h5hzpm8nc7w0`, Store ID
`9PM8GPSMJG0N`) as a single self-contained MSIX package. No WSL2, no Podman, no containers, no
elevation: the package bundles its own Postgres binaries and an embeddable Python interpreter
running the real backend directly as native child processes, orchestrated by
`launcher-native.exe` (a WebView2 GUI shell). This fully replaced the old WSL2/Podman/winget
installer in issue #84, once #82/#83 were verified stable — see the `#63` section above for why
a hybrid Store-app-plus-elevated-installer design was never viable, and this file's
"Installer test coverage policy" section (the `launcher-native/` entry) for the actual
architecture: process orchestration, Postgres readiness (`pg_isready`, not a raw TCP dial),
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
   release), see `installer/testing/README.md`;
3. run `gh workflow run publish-store.yml -f tag=vX.Y.Z`, then `gh variable delete
   DEFER_STORE_PUBLISH`.

A manual `build-installer.yml` dispatch can't stand in for step 2: it reuses the latest
release's version, and Windows won't install a package over one with the same version.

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
query is duplicated from `installer/pg_migrate.go` (separate module); `TestFingerprintSQLMatchesInstaller`
fails if they drift.

This data directory is a plain filesystem path, not a Podman volume mount, so the container
installer's PGDATA-on-a-fresh-mount concern (`.claude/rules/containers-and-backup.md`'s
"PostgreSQL major-version bumps") doesn't apply here.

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
the GNOME icon while the app is already running. On Linux it tries `wmctrl`, then `xdotool`,
then falls back to checking whether `wrapper.py` is in the process list via `pgrep`.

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

### Local win11 test VM (`installer/testing/`) — maintenance notes

A local libvirt/QEMU Windows 11 VM (separate from `package-native-launcher-msix`'s
GitHub-hosted CI runner above) is used for hands-on, real-hardware-adjacent testing of the
native launcher — UAC prompts, Smart App Control, the MSIX install/launch, etc. Built and
rebuilt via 3 scripts, run in order (see `installer/testing/README.md` for the exact commands):

- **`00-download-win11-iso.py`** — fetches the real, official Windows 11 x64 multi-edition ISO
  directly from Microsoft's own CDN, replaying the same internal API calls the official
  download page's own JavaScript makes (session whitelisting via `vlscppe.microsoft.com`, an
  anti-bot handshake via `ov-df.microsoft.com`, then the software-download-connector API for
  the real, time-limited download link). Same technique as the well-known open-source tool
  [Fido](https://github.com/pbatard/Fido), ported to plain Python (stdlib only) because Fido's
  own command-line mode explicitly refuses to run on non-Windows platforms, even though none
  of the underlying HTTP calls are Windows-specific. **This is inherently fragile** — it relies
  on Microsoft's undocumented internal API, which has already changed shape once (an
  `ov-df.microsoft.com` anti-bot step was added after the flow's simpler original form). If it
  starts failing, re-derive the current sequence from Fido's own up-to-date source rather than
  guessing or patching around symptoms — that project is actively maintained specifically to
  track Microsoft's changes to this flow.
- **`01-create-vm.sh`** — creates the VM (NOCOW disk, correct CPU model, TPM 2.0, UEFI Secure
  Boot, guest-agent virtio-serial channel) and runs a **fully unattended** Windows install via
  `autounattend.xml` (issue #61, validated live): driver injection (`viostor`), a local account
  instead of a Microsoft account, a silent `virtio-win-guest-tools` install, and an automatic
  shutdown — no GUI, no manual clicks, the script itself polls for that shutdown. Idempotent:
  re-running it tears down any existing VM of the same name (surgically — only the VM's own
  qcow2 volume, never `--remove-all-storage`, which was confirmed live to delete the *shared*
  `virtio-win.iso` pool volume too) and rebuilds from scratch. `sudo` is only needed the very
  first time ever on a host (to prepare the NOCOW directory); every later rebuild runs
  unprivileged. Two non-obvious fixes baked in after live testing: (1) libvirt's
  `dynamic_ownership` means the unprivileged `qemu` process needs `x` (search) permission on
  every ancestor directory of the ISO path, not just read on the file itself — a `710` home
  directory silently blocked this, fixed via a self-healing ACL loop (`setfacl`, no root
  needed since it's the invoking user's own directory); (2) Microsoft's `bootmgfw.efi` shows an
  interactive "press any key to boot from CD or DVD" prompt with a short, easy-to-miss timeout —
  a single well-timed `send-key` reliably missed it, fixed by spamming `KEY_ENTER` for ~30s
  right after the domain starts.
- **`02-tune-and-snapshot.sh`** — pushes and runs **`tune-guest.ps1`** (the "debloat" script:
  disables telemetry/Xbox/Widgets services and scheduled tasks, removes bundled AppX bloat,
  sets the High Performance power plan, adds Windows Defender exclusions for WSL2/Podman
  paths — NOT the native launcher's own `%USERPROFILE%\PieManager\` path, so it doesn't
  interfere with any Defender-related testing of that installer's own first-run behavior),
  then takes a reusable `base-clean-tuned-<date>` snapshot. Untouched by #61's Setup-automation
  work — it only runs after Setup already completes, regardless of how Setup itself gets there.
  Verified live: this baseline has zero pre-trusted certificates and zero private keys anywhere
  (`Root`/`TrustedPublisher`/`My`) — the polluted, manually-modified snapshot issue #62
  originally found is gone for good now that the whole VM is rebuilt from scratch via #61.

Issue #62's other proposal — an opt-in `03-import-signing-cert.sh` to test "what if the user
already trusts our self-signed cert" (UAC's verified-publisher display) — was considered and
explicitly **not implemented**: a full-trust MSIX never triggers UAC at all unless it declares
`allowElevation` + `requireAdministrator` (the native launcher does neither — its bundled
Postgres refuses to even run elevated), and a locally-trusted self-signed cert does nothing for
SmartScreen either way (that needs real accumulated download reputation, regardless of cert
type). The old `launcher.exe`/Podman product this test would have covered has zero real
deployed users, so there's nothing left for this scenario to actually validate. #60 and #62 were
closed on this reasoning rather than left open waiting on #84.

#### Automating win11 test VM checks: `virsh`/guest-agent is the default, RDP is a last resort

**Default for essentially all non-regression testing: `virsh qemu-agent-command` (the
guest-agent channel already configured on this VM, see the channel device in its domain XML) —
transferring files, running installers, checking process/service state, reading logs, polling a
health endpoint. This needs no extra host packages and stays the standing approach going
forward.** Confirmed live (issue #82's Store-install verification, 2026-08-19): guest-agent
alone drove snapshot revert, boot-readiness polling, chunked file transfer (`guest-file-open`/
`guest-file-write`/`guest-file-close` — small chunks, ~48 KiB; a 512 KiB chunk hit the host
shell's own `ARG_MAX` via `subprocess.run`'s argument list, not a QGA limit), PowerShell
execution, and process/log inspection, entirely unattended.

**The one thing guest-agent structurally cannot do: answer any question that requires a real,
visible GUI session.** Two independent, unrelated Windows OS restrictions make this a hard wall,
not a scripting gap to work around:
1. `Add-AppxPackage` (installing a Store app's MSIX, or any AppX operation) refuses outright
   under the SYSTEM account guest-agent always runs as — confirmed live, "le compte Système
   local n'est pas autorisé à effectuer cette opération."
2. SYSTEM's guest-agent process runs in **Session 0**, which is deliberately isolated from the
   interactive user's session (Session 1) for security reasons — confirmed both live (a
   SYSTEM-side `EnumWindows` Win32 call returned zero windows despite windows visibly on
   screen) and via external sources: Microsoft's own Session 0 Isolation documentation, and a
   real production CI engineering write-up (SEP, testing Windows desktop GUI apps) hitting this
   exact wall and confirming modern Windows additionally **strips keyboard/mouse input from
   Session 0 entirely** — not just window enumeration, input itself is dead there. Their
   production fix was RDP + PsExec-style session injection — same shape of solution as below,
   independently arrived at.

**Two escalation tiers below full RDP, try both first:**
- **`virsh screenshot <vm> out.png`** reads the emulated video device's framebuffer directly —
  this is *not* subject to Session 0 isolation at all, since it's a hypervisor-level capture, not
  a Windows API call. Sufficient for "does the expected screen/dialog look right" checks with no
  interactive control needed.
- **A guest-agent-written Startup-folder script** (`%USERPROFILE%\...\Startup\*.cmd`, one-shot,
  runs automatically when the target user's session starts) combined with **`virsh send-key`**
  to log that user in (numeric/PIN-style password strongly recommended — see the keyboard-layout
  gotcha below) gets a script running as a *real interactive user* without ever needing mouse
  control or an RDP client. This is exactly how the Store/`winget` install verification worked
  (issue #82) — no RDP involved at all for that part. **Requires explicit, specifically-scoped
  user authorization each time** — Claude Code's own permission classifier correctly treats
  writing to a Startup folder (or a scheduled task with embedded credentials) as a persistence
  mechanism, not something to reuse silently just because a similar action was approved before.

**Full RDP (`xfreerdp` + a throwaway `Xvfb` display + `xdotool` for mouse/keyboard) is the
last-resort tier — reach for it only when a check genuinely requires interactive, unpredictable
GUI navigation (clicking through multiple screens) that a fixed Startup-folder script can't
express as a fixed sequence.** Not part of the standing toolchain: `freerdp`, `xorg-x11-server-
Xvfb`, and `xdotool` were installed on the dev host ad hoc for the one investigation that needed
real visual confirmation of window visibility (issue #82's console-window bug) and are not a
CI/pipeline dependency — don't provision them preemptively for routine testing.

**Keyboard-layout gotcha, hits both `virsh send-key` and `xdotool type` identically:** both send
scancodes/keysyms based on the *local host's* keymap; the *guest's* active layout (French/AZERTY
on this VM) then reinterprets them, silently corrupting any typed text containing letters that
differ in position between AZERTY and QWERTY (confirmed live: "powershell" → "pozershell", a
password typed via top-row digits needing Shift on AZERTY silently mismatching). Two fixes, use
either: (1) type only numpad digits (`KEY_KP0`-`KEY_KP9` — layout-independent, requires NumLock
on first) for anything password-like; (2) switch the guest's active input method to en-US via
`Set-WinUserLanguageList` over guest-agent before typing anything with letters.

## macOS installation architecture

**Apple Silicon (arm64) only — no Intel/amd64 build.** Apple Silicon is now the dominant Mac
architecture and the only one with a future: macOS 27 "Golden Gate" (Sept 2026) drops Intel
support entirely, and GitHub's own `macos-latest` Actions runner already defaults to arm64.
Building an amd64 binary too would cost nothing at compile time (Go cross-compiles both from
the same source) but there is no way to *test* it — see below — so it's simply not built.

**Target macOS version: 14 Sonoma minimum, 15 Sequoia recommended.** The installer doesn't
pass a `--provider` flag to `podman machine init`, so it relies on whatever Podman's own
current default is for macOS — **`libkrun`, not `applehv`** (verified against
docs.podman.io: `libkrun` is the starred/default provider for macOS in current Podman
releases; `applehv` is only the alternative — correcting an earlier wrong claim in this
file). Either provider requires macOS 13 Ventura at minimum — but Ventura is already EOL (no
security patches since Aug 2025), so Sonoma (still patched) is the documented floor instead.
No runtime OS-version check exists in
the installer itself; like Linux/Windows, it lets Podman fail with its own error on an
unsupported OS.

**No local test VM — testing happens exclusively on GitHub Actions' real Apple Silicon
runners (`macos-26`).** Unlike Windows (tested via a local libvirt/QEMU VM, see
`installer/testing/`), Apple Silicon macOS **cannot be virtualized on x86_64 hardware by any
known method** — KVM only accelerates matching host/guest architectures, and arm64 macOS is
hardware-locked to Apple Silicon SoC features (Secure Enclave, custom boot chain) with no
non-Apple equivalent. The OSX-KVM/Hackintosh community tooling only ever supports x86_64
macOS on x86_64 hosts, which is irrelevant now that amd64 is out of scope. `test-macos` in
`build-installer.yml` runs the release smoke test on genuine Apple Silicon hardware instead —
arguably better coverage than a VM would give anyway.

**No code signing or notarization — the binary is unsigned, exactly like the Windows
SmartScreen situation.** Real macOS code signing + notarization requires a paid Apple
Developer Program account ($99/year), which this project doesn't have. macOS Gatekeeper
blocks first launch of an unsigned/unnotarized binary ("cannot be opened" / "is damaged") —
the documented fix is `xattr -d com.apple.quarantine <binary>` (the GUI right-click bypass
does not apply to a plain CLI binary, and became unreliable on macOS Tahoe anyway). No
`osslsigncode`-equivalent tool exists for Apple's signing format, so unlike Windows there's
nothing to automate here — see README's "Sécurité et signature de code" for the user-facing
framing.

**Podman itself is auto-installed via its own official `.pkg`, not Homebrew.** Homebrew was
considered and rejected as the bootstrap mechanism: installing Homebrew itself requires Xcode
Command Line Tools, whose install pops up an interactive GUI dialog with no reliable silent
mode — unlike Windows's winget/DISM, which are fully scriptable. Instead,
`installPodmanFromGitHub()` in `install_darwin.go` reuses the exact same "official package
straight from GitHub, not a third-party package manager" pattern already used for WSL2/winget
on Windows (`githubLatestAssetURL`/`downloadFile` from `download.go`): downloads
`podman-installer-macos-arm64.pkg` from `containers/podman`'s latest release, then
`sudo installer -pkg ... -target /` (macOS's native package-install CLI, no GUI). Podman's own
docs recommend this `.pkg` over Homebrew anyway ("community-maintained, we cannot guarantee
stability"). `sudo`'s password prompt reads from the installer's own `Stdin`/`Stdout`/`Stderr`
(connected through, not discarded) since it's expected to run interactively from a Terminal —
exactly like Linux's `dnf install` message assumes a Terminal, just one step more automated.
Only handles a **fresh** install (`podman` absent from PATH) — re-running the `.pkg` to
*upgrade* an already-installed Podman is a documented fragile path upstream
(`podman-mac-helper` conflicts, requires manually uninstalling the old helper first), so
upgrades are left to the user/Homebrew, not this installer.

**Right after a fresh `.pkg` install, `podman` is still not on `PATH` for the current
process** (`git log --grep 'macOS Podman PATH'`): the `.pkg` registers its install directory via
`/etc/paths.d/` for *future login shells* only. `refreshPathForPodman()` reads that same
`/etc/paths.d/` entry and prepends it to the current process's `PATH` before continuing, rather
than hardcoding the `.pkg`'s install directory. Also, `githubLatestAssetURL` (`download.go`) passes
`GITHUB_TOKEN`/`GH_TOKEN` as a bearer token when present in the environment — shared GitHub
Actions runner IPs can already be near the unauthenticated GitHub API's 60/hour limit, while a
real end user's install never has this env var set.

**`configurePodmanRestartService()`'s `podman machine ssh` call must pass the whole
`&&`-chained compound command as the sole trailing argument, never split as separate
`"bash","-c",cmd` arguments** (`git log --grep 'podman machine ssh command mangling'`): it
matches an independent upstream report
([containers/podman#13517](https://github.com/containers/podman/issues/13517)) — `podman
machine ssh` re-joins multiple trailing arguments before forwarding them over SSH, so `bash`,
`-c`, and the command string arrive at the remote shell re-split on whitespace, and only the
first word after `-c` survives as its actual script argument. Pass the full compound command as
one string after `--` instead — the remote SSH server already wraps a single command string in a
shell itself.

**Auto-start at login uses a `launchd` LaunchAgent.**
`~/Library/LaunchAgents/com.pie-manager.podman-start.plist` (`RunAtLoad`) runs `podman machine
start` at login, loaded/unloaded via `launchctl load`/`unload`.

**No native WebView launcher for v1 — `open <url>` (default browser), matching Linux's own
fallback path.** The native Windows launcher (`installer/launcher-native/`) uses
`go-webview2`, a cgo-free binding to the
pre-installed WebView2 runtime. No equivalent cgo-free WebKit binding exists for Go on macOS;
the community `webview/webview` binding needs cgo, which would break `CGO_ENABLED=0`
cross-compilation from Linux CI (cgo cross-compiling to Darwin needs a macOS SDK/clang
cross-toolchain, not just `GOOS`/`GOARCH` env vars). Revisit only if a native window shell is
specifically wanted later — `open <url>` is a legitimate, low-maintenance v1 experience.

**The `/Applications` shortcut is a minimal hand-built `.app` bundle, not a compiled GUI.**
`installAppBundle()` writes `~/Applications/PIE Manager.app/Contents/{Info.plist,MacOS/
pie-manager-launcher}` — a static `Info.plist` (embedded from `packaging/
pie-manager-macos-info.plist`, `__VERSION__` substituted at install time, same pattern as
Linux's `.desktop` `Exec=` substitution) plus a one-line shell script that just runs
`pie-manager start`. No compiled Swift/ObjC, no icon (no `.icns` — Finder shows the generic
app icon; skipped to avoid needing macOS-only icon-conversion tooling `iconutil` in a
Linux-only CI pipeline), no code signing needed for it to be double-clickable. `LSUIElement:
true` in the plist intentionally suppresses the Dock bounce/menu bar flash, since the bundle's
process is fire-and-forget (starts services, opens the browser, exits) rather than a
persistent app with a window.

**Install location:** `~/Library/Application Support/PieManager` — macOS's own idiomatic
per-user app-data convention, playing the same role as Linux's `~/.local/share/pie-manager`.

**Shared refactor enabling this:** `readInstalledVersion`, `detectComposeCmd`,
`podmanImageExists`, `updateEnvPort`, `forceRecreate`, and `copyFile` were moved from
`install.go`/`start.go` (previously `//go:build linux`-scoped) into `common.go` (no build
tag; since split by concern into `config.go`, `images.go` and `binary.go`, still untagged) — these six functions are pure `os`/`os/exec`/`path/filepath` calls with no Linux-specific
behavior, so `install_darwin.go`/`start_darwin.go` reuse them directly instead of duplicating
them. Windows has no equivalent to share with: the native launcher (`installer/launcher-native/`)
is an entirely separate module with its own architecture (bundled Postgres + Python, no
Podman/compose/image-pull concept at all), not a variant of this Podman-based install flow.

**PostgreSQL major-version migration, Linux + macOS.** On an upgrade that changes the
PostgreSQL major, `performInstall` dumps the old data volume and restores it into a new one
(`pg_migrate.go`) right after the new images are pulled, before any installed file changes; see
`.claude/rules/containers-and-backup.md`'s "PostgreSQL major-version bumps" for the mechanism.
The upgrade confirmation prompt (`confirmUpgrade`) and macOS's Podman Machine start both run
before it, since it reads volumes. The native Windows launcher migrates its own data directory
(`launcher-native/pg_migrate.go`, see "Bundled PostgreSQL and its major-version upgrades" above).

## Install-flow CI testing (Linux full install; macOS/native-Windows smoke tests)

`build-installer.yml` runs a **real `install` invocation** (Podman setup, image pull, compose
up, health-check poll) for Linux at release time — not just a cross-compile check or a
`version` smoke test. This only exists because the repo is **public**: standard GitHub-hosted
runner minutes are free and uncapped on public repos regardless of the 2x/10x-vs-Linux
multiplier that applies to private-repo paid quotas — the only real cost is wall-clock time,
not money. Windows has no equivalent full-install job of this kind anymore — the native
launcher's own install+launch validation is a real MSIX package install + app launch, covered
by `package-native-launcher-msix`'s own smoke test (see the `launcher-native/` entry of this file's
"Installer test coverage policy" section), not this Podman-based flow at all (issue #84 removed the old
WSL2/Podman `test-windows-install` job along with the install path it tested).

**Gated by `detect-installer-changes`, not run on every release.** A full install test is
expensive relative to a routine backend/frontend-only release where the installer's own code
provably didn't move. That job diffs `installer/`, `packaging/`, `compose-prod.yaml`, and the
two workflow files themselves against the *previous* release tag (`git describe --tags
--abbrev=0 "${GITHUB_REF_NAME}~1"`); no previous tag (first-ever release) defaults to "changed"
rather than silently skipping. If that path didn't move, the gated `test-linux-install` job is
skipped — `test-macos` is **not** gated by this (it always runs, but only ever does a
`version` smoke test, never a full install, see below) — and the cheap cross-compile checks
(`ci.yml`) and the Linux/macOS `version` smoke tests still always run regardless.

**Linux runs on `ubuntu-latest`, deliberately not a Fedora-flavored environment**, even though
Fedora is this project's actual reference distro. GitHub has no Fedora-hosted runner; running
Fedora-in-a-container would need privileged nested-Podman setup (Podman managing its own
containers from inside a container) for little real benefit — `install.go`/`start.go` have no
Fedora-specific logic beyond the `dnf install` error message text, and the actual Podman/
compose behavior under test is distro-agnostic. The one genuinely Fedora-specific thing this
project has (the `:z` SELinux volume flag in `compose-prod.yaml`) is inert on Ubuntu, not a
divergent code path — same file, same behavior either way.

**`test-macos` never attempts a full `install` run — deliberately, permanently.** GitHub's own
docs state nested virtualization is unsupported on GitHub-hosted macOS runners (Intel or
Apple Silicon alike): ["Nested-virtualization is not supported due to the limitation of
Apple's Virtualization
Framework"](https://docs.github.com/en/actions/reference/runners/github-hosted-runners), also
tracked as open, unresolved feature requests
([actions/runner-images#9460](https://github.com/actions/runner-images/issues/9460),
[#13505](https://github.com/actions/runner-images/issues/13505)). Podman Machine's `podman
machine start` needs exactly that (krunkit/Hypervisor.framework) — confirmed live, every
time: `Error: krunkit exited unexpectedly with exit code 1` /
`podman machine start: exit status 125`, right after Podman itself installed and `machine
init` succeeded. This is a **permanent platform limitation, not a flakiness problem to
iterate on** — do not re-add a full-install step to `test-macos` expecting a future fix to
make it pass; `continue-on-error` would only hide a test that can never succeed. The `version`
smoke test is the full extent of macOS CI coverage; a genuine full-install validation needs
the user's own Apple Silicon Mac.

**`test-linux-install` is `continue-on-error: true` — informational, not a release gate, until
proven reliable across a few real releases.** Lower risk than the old Windows job ever was (no
elevation dance, no nested hypervisor), but new and unproven when first added — kept
`continue-on-error` for that reason, tighten once stable. The job installs `podman-compose`
explicitly (`pip install podman-compose`, matching `ci.yml`'s own compose-syntax step) —
without it, `detectComposeCmd()` falls back to the `podman compose` subcommand, which on this
runner image auto-delegates to Docker's pre-installed compose CLI plugin instead of using
Podman's own compose implementation, and that plugin can't reach a Docker daemon (confirmed
live). A real end-user machine without Docker installed alongside Podman wouldn't hit this.

Once it has run clean across a handful of real releases, remove its `continue-on-error: true`
to make it a real release gate — don't leave it soft-failing forever just because it started
that way.

**`test-linux-install` polls Quay.io before pulling — `publish-images.yml` fires off the same
tag push with no ordering guarantee** (`git log --grep 'wait for Quay.io'`, issue #16). A "Wait
for images to be published to Quay.io" step (polls the public `quay.io/api/v1/repository/.../
tag/` endpoint, 10-minute timeout) runs before invoking the installer — chosen over reordering
the two workflows via `workflow_run` (ref/context quirks) or merging them into one (bigger
restructure for a timing bug).

**`workflow_dispatch` lets this whole pipeline run on demand without creating a release**
(`git log --grep 'dispatch-test image version'`). `build` computes `VERSION` once — a real tag
version on `push`; on a manual run, the **latest already-published release's version** instead
of a made-up placeholder, since no container image exists on Quay.io for a version nobody ever
published — and exposes it as a job output so every downstream job reads the same value instead
of re-deriving it from `GITHUB_REF_NAME` (a branch name on manual runs, which can contain `/` and
would break filenames built from it). The "Create GitHub Release" and "Delete obsolete releases"
steps are both gated `if: github.event_name == 'push'` — a manual dispatch builds and
installer-tests both Linux and macOS but never touches GitHub Releases or Quay.io.

**`test-linux-upgrade` installs the previous release, seeds it through the API
(`installer/testing/seed-upgrade-data.sh`: a broker, an ETF, trades with linked fees, the demo
portfolio), runs this release's installer over it and diffs `snapshot-data.sh`'s output before
and after**, with the same gate and `continue-on-error` as `test-linux-install`. A snapshot with
no transaction fails: seeding the demo alone on a fresh install used to compare empty lists.
When the PostgreSQL major changed in between, it also checks that the old volume and the migration dump are still there: it is
the only CI run of `pg_migrate.go`'s container steps. The previous installer is built from its
tag, since the `build` job deletes every older GitHub release before this job runs.

### Changelog generation

`CHANGELOG.md` is regenerated by `git-cliff` (`cliff.toml`) on every tag push — committed to
`main` **after** the release is created and its binaries uploaded, and never fails the job on a
push error, since documentation must never block the release itself. Its newest entry is also
appended to the GitHub Release body — this is what actually survives the "Delete obsolete
releases" cleanup above, since that step only prunes GitHub Release objects, not git history.
Generation is restricted to the `v1.0.21..` commit range: tags `v1.0.1`–`v1.0.20` were deleted
during early iteration and no longer exist, so `cliff.toml`'s static **footer** (rendered last,
oldest-entry-last like every other entry, per Keep a Changelog convention) hand-documents the
initial release through `v1.0.21` as one combined entry instead of guessing at the lost
boundaries — see issue #15. Every release from `v1.0.22` onward is generated automatically and
is accurate. Commit messages must stay Conventional-Commits-formatted (`type(scope): message`)
for this to keep working — `feat`→Added, `refactor`/`perf`→Changed, `fix`→Fixed (Keep a
Changelog section order); `docs`/`chore`/`ci`/`build`/`test`/`style`/merge commits are
intentionally omitted from the changelog.

## Installer test coverage policy

The Go installer (`installer/`) splits into **fully testable** (pure logic, 100% covered) and
**intentionally untestable** (real process/OS interaction, covered by CI smoke tests, never by
mocking `podman`/`exec.Command`). Apply the same split to any new installer code.

**`installer/` (container-based, Linux/macOS):**
- Fully testable, in the untagged files shared by Linux/macOS (see "Installer structure" below and
  `.claude/rules/distribution.md`): `findAvailablePort`, `envAppPort`, `readAppPort`, `installPort`, `readInstalledVersion`,
  `updateEnvPort`, `detectComposeCmd`, `copyFile`, `githubLatestAssetURL`, `downloadFile`,
  `composePostgresMajor`, `composeImageRef`, `postgresMajorMismatch`, and `pg_migrate.go`'s
  planning and checking (`composeProjectName`, `composePgVolumeKey`, `composePgVolumeName`,
  `envValue`, `readPgCredentials`, `planPostgresMigration`, `majorLess`, `pgMigrationDumpName`,
  `compareFingerprints`, `printManualMigration`; see `.claude/rules/containers-and-backup.md`),
  `writeInstallConfig`, `selfUpdateBinary`, `shouldRemoveImageTag`, `startup_status.go`
  (`startupStatus`, `lastNonBlankLine`). Each file's tests sit in its
  `<file>_test.go` (`//go:build linux`). `pullImages` pre-pulls the exact Postgres and HAProxy
  references (tag + `@sha256:` digest) parsed from the embedded `compose-prod.yaml` by
  `composeImageRef`, never a hand-written tag: a floating tag like `haproxy:alpine` pulled an
  image compose never started, while the pinned one was fetched again at `compose up`.
- Untestable (exec `podman`/OS directly — covered by the CI `go build + ./pie-manager version`
  smoke test): `runInstall`, `runStartWithCompose`, `forceRecreate`, `notify`,
  `podmanImageExists`, `focusExistingWindow`, `openBrowser`, `pgVersionMajor`, `confirmUpgrade`,
  `pullImages`, `removeOldImageVersions`, `backendLastLogLine`, `symlinkBinaryIntoLocalBin`, `performInstall` (thin
  sequencing glue — every decision it makes is covered by testing the pure functions it calls),
  `pg_migrate.go`'s container steps (`migratePostgresIfNeeded`, `runPostgresMigration` and its
  helpers, covered by the release's upgrade test), and everything in
  `install_darwin.go`/`start_darwin.go`.

**Installer structure:**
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
- `launcher-native/` — separate Go module (issue #82): a native Windows launcher with no
  Podman, orchestrating a bundled Postgres + Python backend directly. Same fully-tested/
  untestable split as above; packaging assets (`AppxManifest.xml`,
  `gen-assets/`, `winres/`) live in this module.
  - Fully tested: `paths.go`, `ports.go`, the arg-builder functions in `postgres.go`/`backend.go`/
    `pg_migrate.go` (`buildInitdbArgs`, `buildPostgresArgs`, `buildPgCtlStopArgs`, `buildCreateDbArgs`,
    `buildPgDumpArgs`, `buildPgRestoreArgs`, `buildPsqlArgs`, `databaseURL`, `buildUvicornArgs`,
    `healthURL`, `buildPgqueuerArgs`), `runCapturedCommand`, `stopChildProcess`, `waitForHealth`,
    `readPidFromFile`, `hideWindow`, every `pgCluster` method (`postgres.go`: `initdb`, `start`,
    `waitReady`, `stop`, `stopOrphan`, `createAppDatabase`, `startAndWait`),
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
  - Non-obvious facts worth keeping (see `git log --grep '#<issue>'` for fix history):
    - Data lives under `%USERPROFILE%\PieManager\`, never `AppData`/`LocalAppData` — MSIX
      transparently redirects any write under `AppData` to a location wiped on uninstall.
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
      failed the launch until the user relaunched. The wait ends as soon as the backend answers.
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
    - `staging.go` re-stages the bundled pgsql/Python payloads on a version mismatch, tracked via
      a `bundle-id.txt` manifest derived from each payload's actual build inputs — never this
      app's own release `Version`, which changes every release regardless of whether these large
      (~150-250MB), rarely-changing payloads did. Re-staging first clears any orphaned
      `postgres.exe`/`python.exe` from an unclean previous session (Windows locks a directory a
      running executable still holds open), tracked via a self-written `backend.pid`/`worker.pid`
      record re-verified by process start time before being killed — closing the PID-reuse
      false-positive gap `isPidRunning` otherwise has for a non-Postgres process.
    - PostgreSQL follows the containers' major (19), and a major bump migrates the data directory
      at first launch with the previous major's binaries bundled alongside (`pg_migrate.go`, see
      "Bundled PostgreSQL and its major-version upgrades" above). `pg_version_guard.go` only
      reads the two majors now: the bundled `postgres.exe --version` and `pgdata\PG_VERSION`.
- `testing/` — reproducible scripts to recreate the win11 libvirt/QEMU test VM from scratch on
  a fresh Fedora host (not part of the shipped product; see its own `README.md`)
- `testing/msix-loopback-poc/` — throwaway diagnostic confirming a full-trust MSIX-packaged
  WebView2 control can reach `localhost` (the gating question for issue #63); not part of the
  shipped product, see its own `README.md`
