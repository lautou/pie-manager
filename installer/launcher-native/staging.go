// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"bytes"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

// copyFileContents copies the content of src into dst, creating/truncating dst with src's
// permission bits (meaningless on Windows, but they keep a staged tool executable where the
// tests run it).
func copyFileContents(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	mode := os.FileMode(0o644)
	if info, statErr := in.Stat(); statErr == nil {
		mode = info.Mode().Perm()
	}
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, mode)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, in)
	return err
}

// copyTree recursively copies src to dst, creating directories as needed, and calls onFile
// (when set) after each copied file. src may also be a single file, copied to dst. Used to stage
// the package's own bundled pgsql/ and python/ folders (read-only, cannot execute in place from
// inside the MSIX's install directory - confirmed live in #76's poc) into this app's writable
// data directory. A native Go implementation, not a robocopy shell-out or PowerShell
// Copy-Item: the hang #76's poc hit with Copy-Item -Recurse on a many-small-files tree was
// specific to that PowerShell cmdlet's own implementation, not a general Windows filesystem
// behavior Go's plain os/io calls would have any reason to inherit.
func copyTree(src, dst string, onFile func()) error {
	return filepath.WalkDir(src, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return fmt.Errorf("walking %s: %w", path, err)
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return fmt.Errorf("computing relative path for %s: %w", path, err)
		}
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		if err := copyFileContents(path, target); err != nil {
			return fmt.Errorf("copying %s to %s: %w", path, target, err)
		}
		if onFile != nil {
			onFile()
		}
		return nil
	})
}

// countFiles returns how many files copyTree(root, ...) would copy.
func countFiles(root string) (int, error) {
	n := 0
	err := filepath.WalkDir(root, func(_ string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.IsDir() {
			n++
		}
		return nil
	})
	return n, err
}

// pgsqlBundleIDPath / pythonBundleIDPath point at a small file build-installer.yml drops
// directly into the package, recording an identifier derived from that payload's actual build
// inputs (the pinned download URL for pgsql; the pinned Python version + a hash of
// requirements.txt for python - see that workflow's own comments). Deliberately NOT this app's
// own release Version (backend.go): Version changes on every single release regardless of
// whether pgsql/the interpreter+site-packages actually changed, which would force a needless
// ~150-250MB re-copy on every update if used here - the whole point of #119's version-aware
// re-staging is to only pay that cost when the bundled content itself actually changed.
func pgsqlBundleIDPath(pkgRoot string) string {
	return filepath.Join(pkgRoot, "pgsql", "bundle-id.txt")
}
func pythonBundleIDPath(pkgRoot string) string {
	return filepath.Join(pkgRoot, "python", "bundle-id.txt")
}

// pgsqlStagedBundleIDPath / pythonStagedBundleIDPath record, inside the writable data directory,
// which bundle-id was actually staged there - written only after the copy fully succeeds (see
// runStagingJobs), never before. This also closes a latent gap the old exe-presence-only
// marker had: filepath.WalkDir visits a directory's entries in lexical order, so pgsql's own
// bin/postgres.exe (alphabetically before lib/, share/) could already exist even after a copy
// interrupted partway through - the old marker would have misread that as "fully staged".
func pgsqlStagedBundleIDPath(home string) string {
	return filepath.Join(dataDir(home), "pgsql", "staged-bundle-id.txt")
}
func pythonStagedBundleIDPath(home string) string {
	return filepath.Join(pythonDir(home), "staged-bundle-id.txt")
}

// stagingJob copies one tree (or one file) from the package into the data directory, wiping the
// destination first so nothing removed from the package lingers. A job with a bundleID records
// it at stagedIDPath once its copy has fully succeeded.
type stagingJob struct {
	name         string
	src, dst     string
	bundleID     []byte
	stagedIDPath string
}

// bundleJob returns the job staging a content-gated payload (pgsql, the Python interpreter), or
// nil when the package's bundle-id matches the one already staged. No staged id at all also
// re-stages, which covers an install that predates this mechanism (issue #119): its first launch
// after the fix shipped paid one full re-stage, since there was no way to tell before.
func bundleJob(name, src, dst, bundleIDPath, stagedIDPath string) (*stagingJob, error) {
	wantID, err := os.ReadFile(bundleIDPath)
	if err != nil {
		return nil, fmt.Errorf("staging %s: reading bundle id from package: %w", name, err)
	}
	gotID, _ := os.ReadFile(stagedIDPath) // missing/unreadable => empty => always mismatches below
	if bytes.Equal(wantID, gotID) {
		return nil, nil
	}
	return &stagingJob{name: name, src: src, dst: dst, bundleID: wantID, stagedIDPath: stagedIDPath}, nil
}

// plannedStagingJobs lists what stageBundledFiles copies, in order. pgsql/the interpreter only
// when their bundle-id changed; the backend app source and frontend_dist every launch.
//
// pgsql/the Python interpreter+site-packages are large (~150-250MB combined) and, unlike the app
// source below, only rarely actually change between releases (PostgreSQL/Python versions are
// project-wide pinned invariants, and requirements.txt only moves on a Dependabot bump) - so
// gating them behind a real content-based check, rather than unconditionally re-copying like
// frontend_dist, avoids paying that cost on every ordinary release.
//
// frontend_dist and the backend app source always re-stage, after real silent-staleness bugs
// were found in the field: frontend_dist after issue #118's follow-up investigation found every
// MSIX upgrade was silently still serving the very first version's frontend forever, and the
// backend app source (issue #121) after finding the old exe-presence marker gated the FastAPI
// "app" package and Alembic migration scripts too. orchestrator.go's runMigrations runs
// "alembic upgrade head" against these exact staged scripts on every launch: a frozen alembic/
// tree means a new migration is never applied at all for an existing user, not just never
// displayed. Both are small, rebuilt-every-release plain source/asset trees - cheap enough to
// wipe and re-copy on every launch, which also guarantees no stale content-hashed asset file
// (e.g. an old index-XXXXXXXX.js) or removed migration script ever lingers alongside newer
// content.
//
// The interpreter job comes before the app source jobs: pkgRoot/python bundles app/, alembic/
// and alembic.ini in the same tree (see build-installer.yml's packaging step), so re-staging the
// interpreter wipes them too, and the jobs after it copy them back.
func plannedStagingJobs(pkgRoot, home string) ([]stagingJob, error) {
	var jobs []stagingJob
	for _, b := range []struct{ name, src, dst, bundleIDPath, stagedIDPath string }{
		{"pgsql", filepath.Join(pkgRoot, "pgsql"), filepath.Join(dataDir(home), "pgsql"),
			pgsqlBundleIDPath(pkgRoot), pgsqlStagedBundleIDPath(home)},
		{"python", filepath.Join(pkgRoot, "python"), pythonDir(home),
			pythonBundleIDPath(pkgRoot), pythonStagedBundleIDPath(home)},
	} {
		job, err := bundleJob(b.name, b.src, b.dst, b.bundleIDPath, b.stagedIDPath)
		if err != nil {
			return nil, err
		}
		if job != nil {
			jobs = append(jobs, *job)
		}
	}
	appDir := backendAppDir(home)
	for _, name := range []string{"app", "alembic", "alembic.ini"} {
		jobs = append(jobs, stagingJob{
			name: "backend " + name, src: filepath.Join(pkgRoot, "python", name), dst: filepath.Join(appDir, name),
		})
	}
	return append(jobs, stagingJob{
		name: "frontend_dist", src: filepath.Join(pkgRoot, "frontend_dist"), dst: frontendDistDir(home),
	}), nil
}

// runStagingJobs counts every job's files first, so a missing source fails before anything is
// touched and onProgress (when set) can report "done of total" as the copies go.
func runStagingJobs(jobs []stagingJob, onProgress func(done, total int)) error {
	total := 0
	for _, job := range jobs {
		n, err := countFiles(job.src)
		if err != nil {
			return fmt.Errorf("staging %s: %w", job.name, err)
		}
		total += n
	}
	done := 0
	onFile := func() {
		done++
		if onProgress != nil {
			onProgress(done, total)
		}
	}
	for _, job := range jobs {
		if err := job.run(onFile); err != nil {
			return fmt.Errorf("staging %s: %w", job.name, err)
		}
	}
	return nil
}

func (j stagingJob) run(onFile func()) error {
	if err := os.RemoveAll(j.dst); err != nil {
		return fmt.Errorf("clearing stale content: %w", err)
	}
	if err := copyTree(j.src, j.dst, onFile); err != nil {
		return fmt.Errorf("copying: %w", err)
	}
	if j.bundleID == nil {
		return nil
	}
	if err := os.WriteFile(j.stagedIDPath, j.bundleID, 0o644); err != nil {
		return fmt.Errorf("recording staged bundle id: %w", err)
	}
	return nil
}

// stageBundledFiles copies pgsql/, the Python interpreter, the backend's own app source, and
// frontend_dist/ from the package's own read-only install directory (pkgRoot) into this app's
// writable data directory (see plannedStagingJobs for what is copied when). onProgress, when
// set, gets the files copied so far out of the total.
func stageBundledFiles(pkgRoot, home string, onProgress func(done, total int)) error {
	jobs, err := plannedStagingJobs(pkgRoot, home)
	if err != nil {
		return err
	}
	return runStagingJobs(jobs, onProgress)
}
