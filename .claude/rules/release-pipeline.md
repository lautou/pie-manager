---
paths:
  - ".github/workflows/build-installer.yml"
  - ".github/workflows/publish-images.yml"
  - "cliff.toml"
  - "installer/testing/seed-upgrade-data.sh"
  - "installer/testing/snapshot-data.sh"
---

## Release pipeline

A `vX.Y.Z` tag push runs `publish-images.yml` (container images to Quay.io) and
`build-installer.yml` (installers, GitHub release, then the Store submission described in
`windows-launcher.md`). Workflow-file conventions (action pins, `&&` chains, artifacts) are in
`github-actions-ci.md`.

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

### Install-flow CI testing (Linux full install; macOS/native-Windows smoke tests)

`build-installer.yml` runs a **real `install` invocation** (Podman setup, image pull, compose
up, health-check poll) for Linux at release time — not just a cross-compile check or a
`version` smoke test. This only exists because the repo is **public**: standard GitHub-hosted
runner minutes are free and uncapped on public repos regardless of the 2x/10x-vs-Linux
multiplier that applies to private-repo paid quotas — the only real cost is wall-clock time,
not money. Windows has no equivalent full-install job of this kind anymore — the native
launcher's own install+launch validation is a real MSIX package install + app launch, covered
by `package-native-launcher-msix`'s own smoke test (see `windows-launcher.md`'s "Test coverage and
non-obvious facts"), not this Podman-based flow at all (issue #84 removed the old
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
