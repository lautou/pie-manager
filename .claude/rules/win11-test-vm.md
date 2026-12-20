---
paths:
  - "installer/testing/0*"
  - "installer/testing/*.ps1"
  - "installer/testing/autounattend.xml"
  - "installer/testing/README.md"
---

## Local win11 test VM (`installer/testing/`)

### Building the VM

A local libvirt/QEMU Windows 11 VM (separate from `package-native-launcher-msix`'s
GitHub-hosted CI runner, see `windows-launcher.md`) is used for hands-on, real-hardware-adjacent testing of the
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

**`03-upgrade-test.py OLD.msix NEW.msix`** runs the native launcher's upgrade test on the
built VM, unattended (fictional data, the old then the new MSIX, data and PostgreSQL checks,
snapshot reverted at the end). It is step 2 of a deferred Store release (`windows-launcher.md`);
its pitfalls are in `installer/testing/README.md`.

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
