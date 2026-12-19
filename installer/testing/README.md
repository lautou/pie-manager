# Windows 11 test VM — reproducible setup

Scripts to recreate the libvirt/QEMU Windows 11 VM used to test the PIE Manager Windows
installer end-to-end, from a fresh Fedora host. Built from the actual working configuration
reached after extensive live debugging — the *why* behind each tuning choice is inlined as
comments directly in `01-create-vm.sh` (NOCOW disk placement, the specific CPU model) rather
than referenced externally, so this stays reproducible from a fresh clone alone. See also the
root repo's `.claude/rules/distribution.md` "Local win11 test VM" section for the higher-level
maintenance overview (script roles, the ISO-download mechanism's fragility caveat).

## Prerequisites

- Fedora with `virt-install`, `swtpm`, `genisoimage`, and the `virtio-win` package installed,
  libvirt/KVM set up, and your user in the `libvirt` group.
- A Windows 11 x64 ISO — see step 0 below to fetch it directly from Microsoft, no manual
  browser download needed.
- `sudo` access **only the very first time ever** on a given host (see step 1) — every
  subsequent rebuild needs no root at all.

## Steps

0. **`./00-download-win11-iso.py [--lang French] [--out win11.iso]`** — downloads the real,
   official Windows 11 multi-edition x64 ISO straight from Microsoft's own CDN, by replaying
   the same internal API calls the official download page's own JavaScript makes (session
   whitelisting + an anti-bot handshake, then the software-download-connector API for the
   real, time-limited link) — the same technique the well-known open-source tool
   [Fido](https://github.com/pbatard/Fido) uses, ported to plain Python (no dependencies
   beyond the standard library) since Fido's own command-line mode explicitly refuses to run
   on non-Windows platforms. If Microsoft changes this flow and the script starts failing,
   re-derive the current sequence from Fido's own up-to-date source rather than guessing.

1. **`./01-create-vm.sh <path-to-win11.iso>`** — creates the VM (NOCOW disk, correct CPU model,
   TPM 2.0, UEFI Secure Boot, guest-agent channel) and runs a **fully unattended** Windows
   install via `autounattend.xml` (issue #61): virtio driver injection, a local account instead
   of a Microsoft account, a silent `virtio-win-guest-tools` install, and an automatic shutdown
   once done — no GUI, no manual clicks. The script polls for that shutdown and returns once
   it happens (20-40+ minutes; several in-between reboots are normal). It's also fully
   idempotent: re-running it tears down any existing VM of the same name first, so "start over
   from scratch" is always just this one command. `sudo` is only required the first time ever
   on a host, to prepare the NOCOW disk directory — every rebuild after that runs unprivileged
   (libvirtd does the actual privileged work via its own socket).

2. **`./02-tune-and-snapshot.sh`** — applies the hyperv enlightenment set (fixes nested-Hyper-V
   crashes under KVM), verifies it landed, boots the VM, pushes and runs `tune-guest.ps1`
   (debloat + Defender exclusions + High Performance power plan), shuts down, and takes a
   `base-clean-tuned-<date>` snapshot — the reusable baseline for future installer test runs.
   This baseline has zero pre-trusted certificates and zero private keys (verified live via
   `Get-ChildItem Cert:\LocalMachine\Root, Cert:\LocalMachine\TrustedPublisher, Cert:\
   LocalMachine\My` — 18 stock Windows root CAs, nothing else) — a genuinely fresh Windows
   machine's state, not the "PIEManager cert + private key pre-imported" pollution issue #62
   found on an earlier, undocumented, manually-modified copy of this VM.

3. **`./03-upgrade-test.py OLD.msix NEW.msix [--snapshot NAME]`**: the native launcher's
   upgrade test, unattended. It reverts the VM to the snapshot, uploads both packages, their
   `.cer` (same name, next to each MSIX) and `upgrade-test.ps1`, then reboots into the `tester`
   session, where `upgrade-test.ps1` installs the old package, seeds fictional data through the
   API (a broker, an ETF, a deposit, a buy and a sell with fees, the demo portfolio), installs the
   new one and compares the data before, after and after a relaunch. On a PostgreSQL major
   change it also checks the old data directory, the dump and the fingerprints. The result is
   printed, the VM switched off and reverted; the exit code is 0 only on a full pass. Needs
   `python3-libvirt`. Keep the previous release's MSIX and `.cer` before tagging: the tag push
   deletes every older GitHub release.

   `seed-upgrade-data.sh` and `snapshot-data.sh` are the same seed and snapshot for the Linux
   upgrade test (`build-installer.yml`'s `test-linux-upgrade`); keep the PowerShell copy in
   step with them.

## Notes

- Pitfalls `03-upgrade-test.py` works around, all met on 2026-12-19:
  - the install ISOs (`win11.iso`, and the answer-file ISO `01-create-vm.sh` writes under
    `/tmp`) stay attached to the VM: once one is gone, the VM no longer starts. The script
    ejects any CD whose file is missing;
  - the snapshot's `tester` password expires 42 days after it was taken, and Windows 11's
    passwordless sign-in (`DevicePasswordLessBuildVersion=2`) turns automatic logon off. Both
    leave the VM on the lock screen with no error; the script resets both;
  - after a revert the guest clock ran an hour late (the domain's clock is `localtime`; cause
    not found). A certificate generated the same day was then "not yet valid" and
    `Add-AppxPackage` failed with `0x800B0101`, keeping the old version installed. The script
    resynchronises the clock over NTP first, and the test fails when the version didn't change;
  - guest-agent messages must stay small: a 1 MiB `guest-file-write` hung the agent until
    reboot. The upload uses 48 KiB chunks;
  - `cmd` reads a batch file line by line, so a Startup script that deletes itself before its
    last line stops there.
  - releases up to 1.10.0 gave the backend 30s to answer (`healthTimeout`), and a cold first
    start on this VM takes up to 3 minutes: the launcher then shows "Failed to start PIE
    Manager". `upgrade-test.ps1` relaunches the old version once; the new one gets no retry.
- On a fresh install the demo portfolio used to have no transaction (no broker, no product),
  so a test seeding only the demo compared empty lists. The snapshot now fails on zero
  transactions.

- OneDrive disable in `tune-guest.ps1` uses the standard, well-known
  `DisableFileSyncNGSC` Group Policy method. This is **not verified** against whatever command
  was actually used originally (not recoverable from session history) — review before relying
  on it.
- `autounattend.xml`'s local-account bypass (`HideOnlineAccountScreens` +
  `UserAccounts/LocalAccounts`) was validated live on the French x64 multi-edition ISO fetched
  by step 0 — confirmed via `Get-LocalUser` showing only the `tester` account,
  `PrincipalSource: Local`. If a future Windows 11 build changes this behavior, re-validate the
  same way before assuming the answer file still works.
- Re-running `02-tune-and-snapshot.sh` is safe/idempotent (each edit no-ops if already applied)
  except for the snapshot itself, which always creates a new one — pass a different
  `SNAPSHOT_NAME` or delete the old one first if re-running.
