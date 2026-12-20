---
paths:
  - "installer/*_darwin.go"
  - "packaging/pie-manager-macos-info.plist"
---

## macOS installation architecture

**Apple Silicon (arm64) only — no Intel/amd64 build.** Apple announced macOS 26 Tahoe as the
last release for Intel Macs, and GitHub's macOS runners are arm64. Building an amd64 binary would
cost nothing (Go cross-compiles it) but nothing could test it, so it's not built.

**Target macOS version: 14 Sonoma minimum, 15 Sequoia recommended.** The installer doesn't
pass a `--provider` flag to `podman machine init`, so it relies on whatever Podman's own
current default is for macOS — **`libkrun`, not `applehv`** (verified against
docs.podman.io: `libkrun` is the starred/default provider for macOS in current Podman
releases; `applehv` is only the alternative). Either provider requires macOS 13 Ventura at
minimum, but Ventura no longer gets security updates, so Sonoma is the documented floor. The
installer has no OS-version check of its own: it lets Podman fail with its own error on an
unsupported OS.

**No local test VM.** arm64 macOS only virtualizes on Apple Silicon hardware, so it can't run on
this x86_64 machine. CI's `test-macos` job (`macos-26` runner) only checks that the binary runs
(`version`); a full install can only be tested on a real Mac (see `release-pipeline.md`).

**No code signing or notarization — the binary is unsigned.** Signing and notarization need a
paid Apple Developer Program account, which this project doesn't have. Gatekeeper blocks the
first launch of an unsigned binary ("cannot be opened" / "is damaged"); the fix is `xattr -d
com.apple.quarantine <binary>` (the right-click bypass doesn't apply to a plain CLI binary).
README's "Sécurité et signature de code" has the user-facing wording.

**Podman itself is auto-installed via its own official `.pkg`, not Homebrew.** Homebrew was
considered and rejected as the bootstrap mechanism: installing Homebrew itself requires Xcode
Command Line Tools, whose install pops up an interactive GUI dialog with no reliable silent
mode. Instead, `installPodmanFromGitHub()` in `install_darwin.go` takes the official package
straight from GitHub (`githubLatestAssetURL`/`downloadFile` from `download.go`): it downloads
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

**The darwin files reuse the untagged shared files** (`config.go`, `images.go`, `binary.go`,
`flow.go`...; see `distribution.md`'s "Installer structure"), never a copy of them.

**PostgreSQL major-version migration, Linux + macOS.** On an upgrade that changes the
PostgreSQL major, `performInstall` dumps the old data volume and restores it into a new one
(`pg_migrate.go`) right after the new images are pulled, before any installed file changes; see
`.claude/rules/containers-and-backup.md`'s "PostgreSQL major-version bumps" for the mechanism.
The upgrade confirmation prompt (`confirmUpgrade`) and macOS's Podman Machine start both run
before it, since it reads volumes. The native Windows launcher migrates its own data directory
(`launcher-native/pg_migrate.go`, see `windows-launcher.md`'s "Bundled PostgreSQL and its major-version upgrades").

### Installed files (macOS)
```
~/Library/Application Support/PieManager/   compose-prod.yaml, haproxy.cfg, .env, pie-manager (binary), VERSION
~/Library/LaunchAgents/                     com.pie-manager.podman-start.plist
~/Applications/                             PIE Manager.app  (Contents/MacOS/pie-manager-launcher)
~/.local/bin/                               pie-manager (symlink)
```
