---
paths:
  - ".github/workflows/*.yml"
  - ".github/dependabot.yml"
---

### Workflow hardening rules (apply to any new step or workflow)
- Pin every action to a full commit SHA with its tag as a comment (`@<sha> # v7.0.1`);
  Dependabot's `github-actions` entry bumps both, so never record pinned versions in a doc.
- Each workflow sets `permissions: contents: read` at the top, since the repository default
  token is read-write; only a job that publishes a release raises its own permissions.
- `actions/checkout` uses `persist-credentials: false`, except in the release job that
  pushes `CHANGELOG.md`.
- The Go version lives only in the two installer `go.mod` files; `setup-go` reads it with
  `go-version-file`. Keep both modules on the same supported Go release.
- Every `setup-go` step with caching on also sets `cache-dependency-path` to its module's
  `go.sum`: both modules live in subdirectories, and without it `setup-go` looks for `go.sum` at
  the repository root, logs `Restore cache failed: Dependencies file is not found`, and never
  caches (the launcher's MSIX job did until v1.12.0).

### Never chain more than 2 commands with `&&` in a workflow `run:` block

Under GitHub Actions' default `set -e`, a failing command that is **not the last** member of
an AND-OR list (`cmd1 && cmd2 && cmd3`) is silently exempt from triggering errexit (POSIX
rule) — the step reports success even though `cmd1`/`cmd2` genuinely failed
(`git log --grep 'silently swallowing non-final'`). Fix: put each command on its own line (a
bare simple command IS correctly caught by `set -e`) instead of chaining with `&&`. A
2-command chain where only the trailing command's failure matters
(`sudo apt-get update && sudo apt-get install -y X`, tolerating a stale-but-working package
cache) is fine to leave as-is — the risk is specifically chains of 3+ commands, or any chain
where a *non-final* command's failure is the one that actually needs to fail the step.

### GitHub Actions artifact quota
`publish-images.yml` uses no GitHub Actions artifacts: it pushes images straight to Quay.io, a
separate registry outside this quota. The artifact uploads are:
- `ci.yml`: the backend coverage report (`retention-days: 1`, `continue-on-error: true`)
- `build-installer.yml`: the macOS and Linux binaries (`retention-days: 1`, handed to the
  install-test jobs) and the MSIX plus its `.cer` (`retention-days: 7`, kept for debugging)
- If the quota is exceeded: list and delete them through `gh api repos/lautou/pie-manager/actions/artifacts --paginate`

### `msstore publish` — `--uploadTimeout` is mandatory, not optional tuning

`publish-store.yml` (called by `build-installer.yml` after a tag push) publishes to the Microsoft Store via
`msstore publish ... --uploadTimeout 600`. Omitting `--uploadTimeout` silently defaults it to `0`
internally (`System.CommandLine` never runs the option's parser for an absent flag), which
`Azure.Storage.Blobs` turns into an instant `TaskCanceledException` on every upload attempt — the
job fails at "Uploading Bundle to Azure blob: 0%". Confirmed via
[microsoft/msstore-cli#162](https://github.com/microsoft/msstore-cli/issues/162). If that issue
is fixed upstream, the flag can stay; until then never drop it.

### Mandatory cleanup when deleting a tag/release
When deleting tags/releases (cleanup), always do all 3 actions:
1. `gh release delete vX.Y.Z --yes` — delete the GitHub release
2. `git tag -d vX.Y.Z && git push origin :refs/tags/vX.Y.Z` — delete the tag
3. Quay.io images: delete manually via Quay.io UI (no automatic cleanup configured)
   Registry: `quay.io/ltourreau/pie-manager-backend` and `quay.io/ltourreau/pie-manager-frontend`

### Expected noise in the workflow logs
These lines show up in the logs of green runs; none of them is something to fix.

From the Postgres service containers (`ci.yml`'s `integration-tests`, `publish-images.yml`'s
`smoke-test-backend`):
- `WARNING: no usable system locales were found`: Alpine ships no locale data, Postgres falls
  back to `C`, and no schema or query here is locale-sensitive.
- `initdb: warning: enabling "trust" authentication for local connections`: initdb's default for
  local Unix-socket connections when only `POSTGRES_PASSWORD` is set; the ephemeral container is
  never exposed.

From `integration-tests` only:
- `ERROR: duplicate key value violates unique constraint "uq_fiscal_carry_forward_portfolio_year"`:
  Postgres logs every constraint violation at `ERROR` before SQLAlchemy raises
  `IntegrityError`. A test exercises the carry-forward create endpoint's duplicate path, which
  `fiscal.py`'s `except IntegrityError` turns into a 400.

From the release workflows:
- `[DEP0005] DeprecationWarning: Buffer() is deprecated` in every step that downloads an artifact:
  emitted by `actions/download-artifact` itself
  ([actions/download-artifact#484](https://github.com/actions/download-artifact/issues/484)).
- `SalesUnsupportedWarning - The sales resource is no longer supported` in `publish-store`: the
  Store submission API's notice about a retired field; the submission goes through.
- git-cliff's `N commit(s) were skipped due to parse error(s)`: old merge commits and two
  `docs,feat(...)` commits from before squash merges, which the changelog deliberately leaves out.
- Vite's `Some chunks are larger than 500 kB` in the MSIX job's frontend build: the app ships as
  one bundle, which only the Windows launcher serves, from disk.
- `pip as the 'root' user`, `update-alternatives: warning: skip creation of ... .1.gz` and git's
  default-branch-name hint: image build and checkout chatter.
