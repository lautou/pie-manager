// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"os"
	"path/filepath"
	"testing"
)

func writeTestFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

// lockDirectory populates dir with a file then strips its permission bits, making it
// un-removable by os.RemoveAll (a permission-stripped directory can't be traversed/deleted) -
// shared by every "existing destination cannot be cleared" test below. Restores permissions via
// t.Cleanup so t.TempDir()'s own cleanup can still remove it afterward.
func lockDirectory(t *testing.T, dir string) {
	t.Helper()
	writeTestFile(t, filepath.Join(dir, "file.txt"), "content")
	if err := os.Chmod(dir, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
}

// writeBackendAppSourceFixtures populates pkgRoot/python's app/alembic content - shared by every
// stageBundledFiles test below that needs the backend app source jobs to succeed.
func writeBackendAppSourceFixtures(t *testing.T, pkgRoot string) {
	t.Helper()
	writeTestFile(t, filepath.Join(pkgRoot, "python", "app", "main.py"), "app-source")
	writeTestFile(t, filepath.Join(pkgRoot, "python", "alembic", "versions", "0001_init.py"), "migration")
	writeTestFile(t, filepath.Join(pkgRoot, "python", "alembic.ini"), "[alembic]")
}

// writePgsqlFixture / writePythonFixture populate pkgRoot with a real pgsql/python payload plus
// its bundle-id.txt manifest (see staging.go's pgsqlBundleIDPath/pythonBundleIDPath) - shared by
// every stageBundledFiles test below that needs pgsql/python to stage successfully in order to
// exercise a different, later job.
func writePgsqlFixture(t *testing.T, pkgRoot, bundleID string) {
	t.Helper()
	writeTestFile(t, filepath.Join(pkgRoot, "pgsql", "bin", "postgres.exe"), "pg-binary")
	writeTestFile(t, pgsqlBundleIDPath(pkgRoot), bundleID)
}

func writePythonFixture(t *testing.T, pkgRoot, bundleID string) {
	t.Helper()
	writeTestFile(t, filepath.Join(pkgRoot, "python", "python.exe"), "py-binary")
	writeTestFile(t, pythonBundleIDPath(pkgRoot), bundleID)
}

func TestCopyFileContents(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "src.txt")
	dst := filepath.Join(dir, "dst.txt")
	writeTestFile(t, src, "hello world")

	if err := copyFileContents(src, dst); err != nil {
		t.Fatalf("copyFileContents failed: %v", err)
	}
	got, err := os.ReadFile(dst)
	if err != nil {
		t.Fatalf("expected dst to exist: %v", err)
	}
	if string(got) != "hello world" {
		t.Errorf("dst content = %q, want %q", string(got), "hello world")
	}
}

func TestCopyFileContents_ErrorMissingSrc(t *testing.T) {
	dir := t.TempDir()
	if err := copyFileContents(filepath.Join(dir, "missing.txt"), filepath.Join(dir, "dst.txt")); err == nil {
		t.Error("expected an error for a missing source file")
	}
}

func TestCopyFileContents_ErrorDstIsDir(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "src.txt")
	writeTestFile(t, src, "content")
	dstDir := filepath.Join(dir, "dstdir")
	if err := os.MkdirAll(dstDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := copyFileContents(src, dstDir); err == nil {
		t.Error("expected an error when dst is an existing directory")
	}
}

// writeUnchangedBundles makes pgsql and python already staged at the package's bundle-id, with
// no payload under pkgRoot at all: a stageBundledFiles that tried to copy either would fail.
func writeUnchangedBundles(t *testing.T, pkgRoot, home string) {
	t.Helper()
	writeTestFile(t, pgsqlBundleIDPath(pkgRoot), "postgresql-16.14")
	writeTestFile(t, pythonBundleIDPath(pkgRoot), "3.14.0|abc123")
	writeTestFile(t, pgsqlStagedBundleIDPath(home), "postgresql-16.14")
	writeTestFile(t, pythonStagedBundleIDPath(home), "3.14.0|abc123")
}

// writeFullPackage populates pkgRoot with every payload stageBundledFiles copies.
func writeFullPackage(t *testing.T, pkgRoot string) {
	t.Helper()
	writePgsqlFixture(t, pkgRoot, "postgresql-16.14")
	writePythonFixture(t, pkgRoot, "3.14.0|abc123")
	writeBackendAppSourceFixtures(t, pkgRoot)
	writeTestFile(t, filepath.Join(pkgRoot, "frontend_dist", "index.html"), "<html></html>")
}

func assertFileContent(t *testing.T, path, want string) {
	t.Helper()
	got, err := os.ReadFile(path)
	if err != nil {
		t.Errorf("expected %s to exist: %v", path, err)
		return
	}
	if string(got) != want {
		t.Errorf("%s content = %q, want %q", path, string(got), want)
	}
}

func assertMissing(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Errorf("expected %s to be gone, stat error = %v", path, err)
	}
}

func TestCopyTree_CopiesNestedStructureAndReportsEachFile(t *testing.T) {
	src := t.TempDir()
	dst := filepath.Join(t.TempDir(), "dst")

	writeTestFile(t, filepath.Join(src, "bin", "postgres.exe"), "binary-content")
	writeTestFile(t, filepath.Join(src, "share", "postgres.bki"), "share-content")
	writeTestFile(t, filepath.Join(src, "lib", "nested", "deep.dll"), "deep-content")

	copied := 0
	if err := copyTree(src, dst, func() { copied++ }); err != nil {
		t.Fatalf("copyTree failed: %v", err)
	}

	assertFileContent(t, filepath.Join(dst, "bin", "postgres.exe"), "binary-content")
	assertFileContent(t, filepath.Join(dst, "share", "postgres.bki"), "share-content")
	assertFileContent(t, filepath.Join(dst, "lib", "nested", "deep.dll"), "deep-content")
	if copied != 3 {
		t.Errorf("onFile called %d times, want 3", copied)
	}
}

func TestCopyTree_CopiesASingleFileWithoutCallback(t *testing.T) {
	src := filepath.Join(t.TempDir(), "alembic.ini")
	writeTestFile(t, src, "[alembic]")
	dst := filepath.Join(t.TempDir(), "alembic.ini")

	if err := copyTree(src, dst, nil); err != nil {
		t.Fatalf("copyTree failed: %v", err)
	}
	assertFileContent(t, dst, "[alembic]")
}

func TestCopyTree_ErrorWhenDestinationFileBlockedByDirectory(t *testing.T) {
	src := t.TempDir()
	dst := filepath.Join(t.TempDir(), "dst")

	writeTestFile(t, filepath.Join(src, "file.txt"), "content")
	// Pre-create the destination path as a directory - copyFileContents' os.Create then fails
	// because you cannot open a directory for writing.
	if err := os.MkdirAll(filepath.Join(dst, "file.txt"), 0o755); err != nil {
		t.Fatal(err)
	}

	if err := copyTree(src, dst, nil); err == nil {
		t.Error("expected an error when a destination file path is blocked by an existing directory")
	}
}

func TestCopyTree_ErrorMissingSrc(t *testing.T) {
	dst := t.TempDir()
	if err := copyTree(filepath.Join(dst, "does-not-exist"), filepath.Join(dst, "dst"), nil); err == nil {
		t.Error("expected an error for a missing source tree")
	}
}

func TestCountFiles(t *testing.T) {
	root := t.TempDir()
	writeTestFile(t, filepath.Join(root, "a.txt"), "a")
	writeTestFile(t, filepath.Join(root, "sub", "b.txt"), "b")
	if err := os.MkdirAll(filepath.Join(root, "empty"), 0o755); err != nil {
		t.Fatal(err)
	}

	n, err := countFiles(root)
	if err != nil || n != 2 {
		t.Errorf("countFiles = %d, %v; want 2, nil", n, err)
	}
	if _, err := countFiles(filepath.Join(root, "missing")); err == nil {
		t.Error("expected an error for a missing root")
	}
}

func TestBundleJob(t *testing.T) {
	dir := t.TempDir()
	bundleIDPath := filepath.Join(dir, "bundle-id.txt")
	stagedIDPath := filepath.Join(dir, "staged-bundle-id.txt")
	writeTestFile(t, bundleIDPath, "v2")

	// No staged id yet: an install that predates issue #119 re-stages once.
	job, err := bundleJob("pgsql", "src", "dst", bundleIDPath, stagedIDPath)
	if err != nil || job == nil || string(job.bundleID) != "v2" || job.stagedIDPath != stagedIDPath {
		t.Fatalf("bundleJob with no staged id = %+v, %v; want a job recording v2", job, err)
	}

	writeTestFile(t, stagedIDPath, "v1")
	if job, err := bundleJob("pgsql", "src", "dst", bundleIDPath, stagedIDPath); err != nil || job == nil {
		t.Errorf("bundleJob with a changed id = %+v, %v; want a job", job, err)
	}

	writeTestFile(t, stagedIDPath, "v2")
	if job, err := bundleJob("pgsql", "src", "dst", bundleIDPath, stagedIDPath); err != nil || job != nil {
		t.Errorf("bundleJob with an unchanged id = %+v, %v; want nil, nil", job, err)
	}

	if _, err := bundleJob("pgsql", "src", "dst", filepath.Join(dir, "missing.txt"), stagedIDPath); err == nil {
		t.Error("expected an error when the package carries no bundle id at all")
	}
}

func TestStagingJobRun_WipesDestinationAndRecordsBundleID(t *testing.T) {
	src := t.TempDir()
	writeTestFile(t, filepath.Join(src, "bin", "tool.exe"), "new content")
	dst := t.TempDir()
	// A previously-staged file that's since been removed from the package entirely - proves
	// re-staging really wipes dst first, not just overlays new content onto the old tree.
	writeTestFile(t, filepath.Join(dst, "bin", "removed-tool.exe"), "gone now")
	stagedIDPath := filepath.Join(dst, "staged-bundle-id.txt")
	writeTestFile(t, stagedIDPath, "v1")

	job := stagingJob{name: "pgsql", src: src, dst: dst, bundleID: []byte("v2"), stagedIDPath: stagedIDPath}
	if err := job.run(nil); err != nil {
		t.Fatalf("run failed: %v", err)
	}
	assertFileContent(t, filepath.Join(dst, "bin", "tool.exe"), "new content")
	assertMissing(t, filepath.Join(dst, "bin", "removed-tool.exe"))
	assertFileContent(t, stagedIDPath, "v2")
}

func TestStagingJobRun_ErrorWhenDestinationCannotBeCleared(t *testing.T) {
	src := t.TempDir()
	writeTestFile(t, filepath.Join(src, "file.txt"), "content")
	dst := t.TempDir()
	lockDirectory(t, filepath.Join(dst, "locked"))

	if err := (stagingJob{name: "app", src: src, dst: dst}).run(nil); err == nil {
		t.Error("expected an error when the existing destination cannot be cleared")
	}
}

func TestStagingJobRun_ErrorWhenStagedIDCannotBeWritten(t *testing.T) {
	src := t.TempDir()
	writeTestFile(t, filepath.Join(src, "bin", "tool.exe"), "content")
	dst := t.TempDir()
	// A subdirectory the copy never creates - os.WriteFile doesn't create missing parent
	// directories, so writing here fails cleanly after a successful copy.
	stagedIDPath := filepath.Join(dst, "no-such-dir", "staged-bundle-id.txt")

	job := stagingJob{name: "pgsql", src: src, dst: dst, bundleID: []byte("v1"), stagedIDPath: stagedIDPath}
	if err := job.run(nil); err == nil {
		t.Error("expected an error when the staged bundle id cannot be written")
	}
	if _, err := os.Stat(filepath.Join(dst, "bin", "tool.exe")); err != nil {
		t.Errorf("expected the copy itself to have already succeeded: %v", err)
	}
}

func TestStagingJobRun_ErrorWhenSourceIsMissing(t *testing.T) {
	job := stagingJob{name: "app", src: filepath.Join(t.TempDir(), "missing"), dst: filepath.Join(t.TempDir(), "dst")}
	if err := job.run(nil); err == nil {
		t.Error("expected an error when the source tree is missing")
	}
}

func TestStageBundledFiles_StagesEverythingOnFirstCallAndReportsProgress(t *testing.T) {
	pkgRoot := t.TempDir()
	home := t.TempDir()
	writeFullPackage(t, pkgRoot)

	var calls [][2]int
	if err := stageBundledFiles(pkgRoot, home, func(done, total int) { calls = append(calls, [2]int{done, total}) }); err != nil {
		t.Fatalf("stageBundledFiles failed: %v", err)
	}

	assertFileContent(t, postgresExePath(home), "pg-binary")
	assertFileContent(t, pythonExePath(home), "py-binary")
	assertFileContent(t, filepath.Join(backendAppDir(home), "app", "main.py"), "app-source")
	assertFileContent(t, filepath.Join(backendAppDir(home), "alembic", "versions", "0001_init.py"), "migration")
	assertFileContent(t, filepath.Join(backendAppDir(home), "alembic.ini"), "[alembic]")
	assertFileContent(t, filepath.Join(frontendDistDir(home), "index.html"), "<html></html>")
	assertFileContent(t, pgsqlStagedBundleIDPath(home), "postgresql-16.14")
	assertFileContent(t, pythonStagedBundleIDPath(home), "3.14.0|abc123")

	// pgsql: postgres.exe + bundle-id.txt; python: python.exe + bundle-id.txt + app/alembic
	// fixtures (3); then app (1), alembic (1), alembic.ini (1), frontend_dist (1).
	const total = 2 + 5 + 4
	if len(calls) != total || calls[0] != [2]int{1, total} || calls[total-1] != [2]int{total, total} {
		t.Errorf("progress calls = %v, want 1..%d of %d", calls, total, total)
	}
}

func TestStageBundledFiles_SkipsPgsqlAndPythonWhenBundleIDUnchanged(t *testing.T) {
	pkgRoot := t.TempDir()
	home := t.TempDir()
	writeUnchangedBundles(t, pkgRoot, home)
	writeBackendAppSourceFixtures(t, pkgRoot)
	writeTestFile(t, filepath.Join(pkgRoot, "frontend_dist", "index.html"), "<html></html>")

	if err := stageBundledFiles(pkgRoot, home, nil); err != nil {
		t.Fatalf("stageBundledFiles failed: %v", err)
	}
	assertFileContent(t, pgsqlStagedBundleIDPath(home), "postgresql-16.14")
}

func TestStageBundledFiles_RestagesPgsqlAndPythonWhenBundleIDChanged(t *testing.T) {
	pkgRoot := t.TempDir()
	home := t.TempDir()
	writePgsqlFixture(t, pkgRoot, "postgresql-16.15")
	writePythonFixture(t, pkgRoot, "3.14.1|def456")
	writeBackendAppSourceFixtures(t, pkgRoot)
	writeTestFile(t, filepath.Join(pkgRoot, "frontend_dist", "index.html"), "<html></html>")

	// Simulate a previously-staged older bundle, including a pgsql tool that's since been
	// removed from the package entirely.
	writeTestFile(t, postgresExePath(home), "old-pg-binary")
	writeTestFile(t, filepath.Join(dataDir(home), "pgsql", "bin", "removed-tool.exe"), "gone now")
	writeTestFile(t, pgsqlStagedBundleIDPath(home), "postgresql-16.14")
	writeTestFile(t, pythonExePath(home), "old-py-binary")
	writeTestFile(t, pythonStagedBundleIDPath(home), "3.14.0|abc123")

	if err := stageBundledFiles(pkgRoot, home, nil); err != nil {
		t.Fatalf("stageBundledFiles failed: %v", err)
	}
	assertFileContent(t, postgresExePath(home), "pg-binary")
	assertMissing(t, filepath.Join(dataDir(home), "pgsql", "bin", "removed-tool.exe"))
	assertFileContent(t, pythonExePath(home), "py-binary")
	assertFileContent(t, pgsqlStagedBundleIDPath(home), "postgresql-16.15")
	// Re-staging the interpreter wipes app/ too; the app source jobs after it copy it back.
	assertFileContent(t, filepath.Join(backendAppDir(home), "app", "main.py"), "app-source")
}

func TestStageBundledFiles_AlwaysRestagesAppSourceAndFrontendDist(t *testing.T) {
	pkgRoot := t.TempDir()
	home := t.TempDir()
	writeUnchangedBundles(t, pkgRoot, home)
	writeTestFile(t, filepath.Join(pkgRoot, "python", "app", "main.py"), "new app source")
	writeTestFile(t, filepath.Join(pkgRoot, "python", "alembic", "versions", "0002_add_col.py"), "new migration")
	writeTestFile(t, filepath.Join(pkgRoot, "python", "alembic.ini"), "[alembic] new")
	writeTestFile(t, filepath.Join(pkgRoot, "frontend_dist", "index.html"), "<html>new build</html>")

	// A previous install's staged content, including a migration script and a content-hashed
	// asset that no longer exist in the new package: issue #121 (a frozen alembic/ tree never
	// applies new migrations) and #118's follow-up (an MSIX upgrade kept serving the first
	// frontend because a marker file already existed).
	appDir := backendAppDir(home)
	writeTestFile(t, filepath.Join(appDir, "app", "main.py"), "old app source")
	writeTestFile(t, filepath.Join(appDir, "alembic", "versions", "0001_init.py"), "old migration")
	writeTestFile(t, filepath.Join(appDir, "alembic.ini"), "[alembic] old")
	staged := frontendDistDir(home)
	writeTestFile(t, filepath.Join(staged, "index.html"), "<html>old build</html>")
	writeTestFile(t, filepath.Join(staged, "assets", "index-oldhash123.js"), "stale JS")

	if err := stageBundledFiles(pkgRoot, home, nil); err != nil {
		t.Fatalf("stageBundledFiles failed: %v", err)
	}
	assertFileContent(t, filepath.Join(appDir, "app", "main.py"), "new app source")
	assertFileContent(t, filepath.Join(appDir, "alembic", "versions", "0002_add_col.py"), "new migration")
	assertMissing(t, filepath.Join(appDir, "alembic", "versions", "0001_init.py"))
	assertFileContent(t, filepath.Join(appDir, "alembic.ini"), "[alembic] new")
	assertFileContent(t, filepath.Join(staged, "index.html"), "<html>new build</html>")
	assertMissing(t, filepath.Join(staged, "assets", "index-oldhash123.js"))
}

func TestStageBundledFiles_ErrorWhenPgsqlBundleIDMissing(t *testing.T) {
	pkgRoot := t.TempDir()
	home := t.TempDir()
	// pgsql/ has real content but no bundle-id.txt manifest: a malformed/broken package.
	writeTestFile(t, filepath.Join(pkgRoot, "pgsql", "bin", "postgres.exe"), "pg-binary")

	if err := stageBundledFiles(pkgRoot, home, nil); err == nil {
		t.Error("expected an error when the package's pgsql bundle id is missing")
	}
}

func TestStageBundledFiles_ErrorWhenPythonBundleIDMissing(t *testing.T) {
	pkgRoot := t.TempDir()
	home := t.TempDir()
	writePgsqlFixture(t, pkgRoot, "postgresql-16.14")

	if err := stageBundledFiles(pkgRoot, home, nil); err == nil {
		t.Error("expected an error when the package's python bundle id is missing")
	}
}

// A missing payload fails while counting, before any job has touched the data directory, so a
// broken package never leaves a half-staged install behind.
func TestStageBundledFiles_ErrorWhenASourceIsMissingTouchesNothing(t *testing.T) {
	for _, missing := range []string{
		filepath.Join("python", "app"),
		filepath.Join("python", "alembic"),
		filepath.Join("python", "alembic.ini"),
		"frontend_dist",
	} {
		t.Run(missing, func(t *testing.T) {
			pkgRoot := t.TempDir()
			home := t.TempDir()
			writeFullPackage(t, pkgRoot)
			if err := os.RemoveAll(filepath.Join(pkgRoot, missing)); err != nil {
				t.Fatal(err)
			}

			if err := stageBundledFiles(pkgRoot, home, nil); err == nil {
				t.Errorf("expected an error when %s is missing from the package", missing)
			}
			assertMissing(t, postgresExePath(home))
		})
	}
}

func TestStageBundledFiles_ErrorWhenAStagedTreeCannotBeCleared(t *testing.T) {
	for name, locked := range map[string]func(home string) string{
		"app":           func(home string) string { return filepath.Join(backendAppDir(home), "app", "locked") },
		"alembic":       func(home string) string { return filepath.Join(backendAppDir(home), "alembic", "locked") },
		"frontend_dist": func(home string) string { return filepath.Join(frontendDistDir(home), "locked") },
	} {
		t.Run(name, func(t *testing.T) {
			pkgRoot := t.TempDir()
			home := t.TempDir()
			writeUnchangedBundles(t, pkgRoot, home)
			writeBackendAppSourceFixtures(t, pkgRoot)
			writeTestFile(t, filepath.Join(pkgRoot, "frontend_dist", "index.html"), "<html></html>")
			lockDirectory(t, locked(home))

			if err := stageBundledFiles(pkgRoot, home, nil); err == nil {
				t.Errorf("expected an error when the staged %s cannot be cleared", name)
			}
		})
	}
}
