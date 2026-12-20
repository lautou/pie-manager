---
paths:
  - "installer/*_darwin.go"
  - "packaging/pie-manager-macos-info.plist"
---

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
(`launcher-native/pg_migrate.go`, see `windows-launcher.md`'s "Bundled PostgreSQL and its major-version upgrades").

### Installed files (macOS)
```
~/Library/Application Support/PieManager/   compose-prod.yaml, haproxy.cfg, .env, pie-manager (binary), VERSION
~/Library/LaunchAgents/                     com.pie-manager.podman-start.plist
~/Applications/                             PIE Manager.app  (Contents/MacOS/pie-manager-launcher)
~/.local/bin/                               pie-manager (symlink)
```
