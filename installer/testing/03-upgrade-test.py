#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Runs the native launcher's upgrade test on the win11 VM, unattended: old MSIX, fictional
data, new MSIX, data and PostgreSQL checks (upgrade-test.ps1), then puts the VM back.

    ./03-upgrade-test.py OLD.msix NEW.msix [--snapshot NAME] [--vm win11]

Each MSIX needs its signing certificate next to it, same name with .cer (the release assets).
Add-AppxPackage refuses the SYSTEM account the guest agent runs as, so the test runs in the
tester's own session: the VM logs tester in automatically and a one-shot Startup-folder script
starts upgrade-test.ps1. Both only live in the VM until the snapshot is reverted at the end.
"""
import argparse, base64, json, sys, time
import xml.etree.ElementTree as ET
from pathlib import Path

import libvirt, libvirt_qemu

HERE = Path(__file__).resolve().parent
GUEST_DIR = "C:\\pietest"
# Guest-agent messages above ~64 KiB stall the agent (1 MiB chunks hung it for good).
CHUNK = 48 * 1024
# autounattend.xml's tester account.
TESTER_PASSWORD = "PieManagerTest!2026"
STARTUP_DIR = r"C:\Users\tester\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup"
TEST_TIMEOUT = 40 * 60


def agent(dom, execute, args=None, timeout=120):
    payload = {"execute": execute, **({"arguments": args} if args is not None else {})}
    return json.loads(libvirt_qemu.qemuAgentCommand(dom, json.dumps(payload), timeout, 0)).get("return")


def wait_agent(dom, timeout=600):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            agent(dom, "guest-ping", timeout=5)
            return
        except libvirt.libvirtError:
            time.sleep(5)
    sys.exit("guest agent never answered")


def powershell(dom, script, timeout=600):
    """Runs a PowerShell script as SYSTEM, returns its stdout; exits on a non-zero code."""
    encoded = base64.b64encode(script.encode("utf-16-le")).decode()
    pid = agent(dom, "guest-exec", {"path": "powershell.exe", "capture-output": True,
                                     "arg": ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded]})["pid"]
    deadline = time.time() + timeout
    while time.time() < deadline:
        status = agent(dom, "guest-exec-status", {"pid": pid})
        if status.get("exited"):
            out = base64.b64decode(status.get("out-data", "")).decode("utf-8", "replace")
            if status.get("exitcode"):
                err = base64.b64decode(status.get("err-data", "")).decode("utf-8", "replace")
                sys.exit(f"guest script failed ({status['exitcode']}):\n{out}\n{err}")
            return out
        time.sleep(2)
    sys.exit("guest script timed out")


def upload(dom, src):
    handle = agent(dom, "guest-file-open", {"path": f"{GUEST_DIR}\\{src.name}", "mode": "wb"})
    try:
        with open(src, "rb") as f:
            while data := f.read(CHUNK):
                agent(dom, "guest-file-write", {"handle": handle, "buf-b64": base64.b64encode(data).decode()})
    finally:
        agent(dom, "guest-file-close", {"handle": handle})
    print(f"uploaded {src.name}")


def eject_stale_media(dom):
    """The install ISOs (Windows, answer file in /tmp) may be gone: a missing CD source stops the
    VM from starting at all. Only the virtio driver ISO is still needed."""
    for target, source in cdroms(dom):
        if source and not Path(source).exists():
            dom.updateDeviceFlags(f"<disk type='file' device='cdrom'><target dev='{target}'/></disk>",
                                  libvirt.VIR_DOMAIN_AFFECT_CONFIG)
            print(f"ejected missing {source}")


def cdroms(dom):
    for disk in ET.fromstring(dom.XMLDesc()).iter("disk"):
        if disk.get("device") == "cdrom":
            source = disk.find("source")
            yield disk.find("target").get("dev"), source.get("file") if source is not None else None


def reboot(dom):
    try:
        agent(dom, "guest-shutdown", {"mode": "reboot"})
    except libvirt.libvirtError:
        pass  # the agent goes away mid-command
    time.sleep(60)
    wait_agent(dom)


PREPARE = r"""
$ErrorActionPreference = 'Stop'
# The VM clock came back an hour late after a snapshot revert, which made a certificate
# generated the same morning "not yet valid" (0x800B0101) and silently kept the old version.
Start-Service w32time
w32tm /resync /force | Out-Null
foreach ($cer in Get-ChildItem '{dir}\*.cer') {{
  foreach ($store in 'TrustedPeople', 'Root') {{
    Import-Certificate -FilePath $cer.FullName -CertStoreLocation "Cert:\LocalMachine\$store" | Out-Null
  }}
}}
# The baseline's password expires 42 days after the snapshot, and Windows 11's passwordless
# sign-in turns automatic logon off: both silently leave the VM on the lock screen.
Set-LocalUser -Name tester -Password (ConvertTo-SecureString '{password}' -AsPlainText -Force) -PasswordNeverExpires $true
Set-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\PasswordLess\Device' DevicePasswordLessBuildVersion 0
$wl = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
Set-ItemProperty $wl AutoAdminLogon '1'
Set-ItemProperty $wl DefaultUserName 'tester'
Set-ItemProperty $wl DefaultPassword '{password}'
Set-ItemProperty $wl DefaultDomainName $env:COMPUTERNAME
New-Item -ItemType Directory -Force '{startup}' | Out-Null
# cmd reads a batch file from disk line by line: it deletes itself last, never before the test.
Set-Content '{startup}\pie-upgrade-test.cmd' -Encoding ASCII -Value @'
@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File {dir}\upgrade-test.ps1 -OldMsix {dir}\{old} -NewMsix {dir}\{new}
(goto) 2>nul & del "%~f0"
'@
"prepared, UTC " + (Get-Date).ToUniversalTime().ToString('s')
"""

RESULT = rf"""if (Test-Path {GUEST_DIR}\result.txt) {{ Get-Content {GUEST_DIR}\result.txt -Raw }}"""


def main():
    # libvirt prints every failed call to stderr, including the expected ones while waiting
    # for the agent; the errors still raise libvirtError.
    libvirt.registerErrorHandler(lambda _ctx, _err: None, None)
    sys.stdout.reconfigure(line_buffering=True)
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("old", type=Path)
    parser.add_argument("new", type=Path)
    parser.add_argument("--vm", default="win11")
    parser.add_argument("--snapshot", help="snapshot to revert to (default: the most recent one)")
    args = parser.parse_args()
    files = [args.old, args.new, args.old.with_suffix(".cer"), args.new.with_suffix(".cer"), HERE / "upgrade-test.ps1"]
    missing = [str(f) for f in files if not f.is_file()]
    if missing:
        sys.exit(f"missing: {', '.join(missing)}")

    dom = libvirt.open("qemu:///system").lookupByName(args.vm)
    snapshot = dom.snapshotLookupByName(args.snapshot) if args.snapshot else dom.snapshotCurrent()
    if dom.isActive():
        dom.destroy()
    dom.revertToSnapshot(snapshot)
    print(f"reverted to {snapshot.getName()}")
    eject_stale_media(dom)
    dom.create()
    wait_agent(dom)

    powershell(dom, f"New-Item -ItemType Directory -Force {GUEST_DIR} | Out-Null")
    for f in files:
        upload(dom, f)
    print(powershell(dom, PREPARE.format(dir=GUEST_DIR, password=TESTER_PASSWORD, startup=STARTUP_DIR,
                                         old=args.old.name, new=args.new.name)).strip())
    reboot(dom)

    deadline, result = time.time() + TEST_TIMEOUT, ""
    while time.time() < deadline and "DONE" not in result:
        time.sleep(20)
        result = powershell(dom, RESULT)
    print(result or "no result.txt: the tester session never started the test")

    dom.destroy()
    dom.revertToSnapshot(snapshot)
    eject_stale_media(dom)
    print(f"VM off, back on {snapshot.getName()}")
    # upgrade-test.ps1 logs FAILED and stops at the first failed check.
    passed = "DONE" in result and "FAILED" not in result
    sys.exit(0 if passed else 1)


if __name__ == "__main__":
    main()
