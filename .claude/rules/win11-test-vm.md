---
paths:
  - "installer/testing/0*"
  - "installer/testing/*.ps1"
  - "installer/testing/autounattend.xml"
  - "installer/testing/README.md"
---

## Local win11 test VM (`installer/testing/`)

### Building the VM

A local libvirt/QEMU Windows 11 VM tests what CI can't: the native launcher's MSIX install, first
launch and upgrade (CI's `package-native-launcher-msix` only installs the package, see
`windows-launcher.md`). `installer/testing/README.md` has the scripts (`00-download-win11-iso.py`,
`01-create-vm.sh`, `02-tune-and-snapshot.sh`), their prerequisites and pitfalls. Facts found live
that the scripts depend on:
- `00-download-win11-iso.py` replays Microsoft's undocumented download API, like
  [Fido](https://github.com/pbatard/Fido); when it breaks, re-derive the sequence from Fido's
  current source rather than patching symptoms.
- `01-create-vm.sh` tears down only the VM's own qcow2 volume, never `virsh undefine
  --remove-all-storage`, which also deletes the shared `virtio-win.iso` pool volume.
- The unprivileged `qemu` process needs search (`x`) permission on every ancestor directory of the
  ISO path (libvirt's `dynamic_ownership`): a `710` home directory blocked it silently, hence the
  script's `setfacl` loop.
- `bootmgfw.efi`'s "press any key to boot from CD" prompt has a short timeout: the script spams
  `KEY_ENTER` for about 30s after the domain starts, since one timed `send-key` missed it.

**`03-upgrade-test.py OLD.msix NEW.msix`** runs the native launcher's upgrade test on the
built VM, unattended (fictional data, the old then the new MSIX, data and PostgreSQL checks,
snapshot reverted at the end). It is step 2 of a deferred Store release (`windows-launcher.md`);
its pitfalls are in `installer/testing/README.md`.

#### Automating win11 test VM checks: `virsh`/guest-agent is the default, RDP is a last resort

**Default for essentially all non-regression testing: `virsh qemu-agent-command` (the
guest-agent channel already configured on this VM, see the channel device in its domain XML) —
transferring files, running installers, checking process/service state, reading logs, polling a
health endpoint. This needs no extra host packages.** Guest-agent alone drives snapshot revert, boot-readiness polling, chunked file transfer (`guest-file-open`/
`guest-file-write`/`guest-file-close` — small chunks, ~48 KiB; a 512 KiB chunk hit the host
shell's own `ARG_MAX` via `subprocess.run`'s argument list, not a QGA limit), PowerShell
execution, and process/log inspection, entirely unattended (`03-upgrade-test.py` does all of it).

**The one thing guest-agent structurally cannot do: answer any question that requires a real,
visible GUI session.** Two independent, unrelated Windows OS restrictions make this a hard wall,
not a scripting gap to work around:
1. `Add-AppxPackage` (installing a Store app's MSIX, or any AppX operation) refuses outright
   under the SYSTEM account guest-agent always runs as — confirmed live, "le compte Système
   local n'est pas autorisé à effectuer cette opération."
2. SYSTEM's guest-agent process runs in **Session 0**, which is deliberately isolated from the
   interactive user's session (Microsoft's Session 0 Isolation): it sees no window (a
   SYSTEM-side `EnumWindows` returned none with windows on screen) and gets no keyboard or
   mouse input.

**Two escalation tiers below full RDP, try both first:**
- **`virsh screenshot <vm> out.png`** reads the emulated video device's framebuffer directly —
  this is *not* subject to Session 0 isolation at all, since it's a hypervisor-level capture, not
  a Windows API call. Sufficient for "does the expected screen/dialog look right" checks with no
  interactive control needed.
- **A guest-agent-written Startup-folder script** (`%USERPROFILE%\...\Startup\*.cmd`, one-shot,
  runs automatically when the target user's session starts) combined with **`virsh send-key`**
  to log that user in (numeric/PIN-style password strongly recommended — see the keyboard-layout
  gotcha below) gets a script running as a *real interactive user* without ever needing mouse
  control or an RDP client (`03-upgrade-test.py` uses a Startup-folder script with automatic logon
  instead of `send-key`). **Requires explicit, specifically-scoped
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
