// SPDX-License-Identifier: AGPL-3.0-or-later

// The installer binary itself: self-update and the ~/.local/bin symlink.

package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
)

// copyFile copies src to dst, creating/truncating dst with the given permissions.
func copyFile(src, dst string, perm os.FileMode) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, perm)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, in)
	return err
}

// selfUpdateBinary copies the running installer binary to destBinary, via a
// rename-old/copy-new/remove-old dance so a partially-written copy never leaves destBinary in
// a broken state and so overwriting a currently-executing binary never hits "text file busy".
// A no-op if selfPath and destBinary already resolve to the same file (e.g. re-running the
// already-installed binary in place).
func selfUpdateBinary(selfPath, destBinary string) error {
	selfResolved, _ := filepath.EvalSymlinks(selfPath)
	destResolved, _ := filepath.EvalSymlinks(destBinary)
	if selfResolved == destResolved {
		return nil
	}
	// A first install has no binary to move aside yet.
	if err := os.Rename(destBinary, destBinary+".old"); err != nil && !os.IsNotExist(err) {
		return fmt.Errorf("moving %s aside: %w", destBinary, err)
	}
	if err := copyFile(selfPath, destBinary, 0755); err != nil {
		// Best effort: put the previous binary back (a first install has none).
		os.Rename(destBinary+".old", destBinary) //nolint:errcheck
		return err
	}
	os.Remove(destBinary + ".old") //nolint:errcheck // a leftover .old copy is harmless
	return nil
}

// symlinkBinaryIntoLocalBin symlinks the installed binary into ~/.local/bin so `pie-manager`
// works from a shell with no PATH changes on distros that already include it (Fedora,
// Ubuntu). Best-effort: a failure here (unwritable home, etc.) doesn't block the install,
// since the desktop entry/icon remain the primary launch path regardless.
func symlinkBinaryIntoLocalBin(home, destBinary string) {
	localBin := filepath.Join(home, ".local/bin")
	os.MkdirAll(localBin, 0755) //nolint:errcheck
	symlink := filepath.Join(localBin, "pie-manager")
	os.Remove(symlink)              //nolint:errcheck
	os.Symlink(destBinary, symlink) //nolint:errcheck
}
