---
paths:
  - "backend/Containerfile"
  - "frontend/Containerfile"
  - "compose.yaml"
  - "compose-prod.yaml"
  - ".github/workflows/ci.yml"
  - "installer/config.go"
  - "installer/images.go"
  - "installer/pg_guard.go"
  - "backend/app/services/backup_service.py"
---

## Container architecture

**`backend/Containerfile` runs Python 3.15** (matches CI's `integration-tests` job — see
the root `CLAUDE.md`'s "Backend tests" section). Bumping the Python version here is not risk-free just because CI's
test job already passes on that version: CI's job does a bare `pip install` on the GitHub
runner (which ships a lot of build tooling already), it never builds this Containerfile.
When `psycopg2-binary` was pinned to a version with no prebuilt wheel for 3.14, CI stayed
green while `podman build` failed outright trying to compile it from source. Always verify a
Python-version bump by actually running `podman build -f backend/Containerfile backend/`,
not just by trusting CI.

**`backend/Containerfile` is a multi-stage build** (`builder` → `runtime`; `git log --grep
'multi-stage build'`, closes #20) — the final image no longer carries `pip`, `setuptools`,
`build-essential`, `curl`, or `gnupg`, none of which the app needs after `pip install` finishes
at build time. This structurally closes a class of Trivy finding that `requirements.txt` has no
lever to fix: HIGH CVEs in pip's own vendored `msgpack` (pip ships pre-installed in the
`python:3.15-slim` base image, not from anything this Containerfile's own `RUN` steps add;
older bases also shipped `setuptools`/`wheel`, flagged for a CVE of their own, but the 3.15
images no longer do). `builder` installs Python deps into an isolated `--prefix=/install` (kept
separate from the base image's own pip) and stages `pg_dump`/`pg_restore` plus their full
transitive shared-library closure into `/pg-runtime/` via an `ldd`-based walk (self-computing on
every build, not a hand-maintained `.so` list that goes stale). `runtime` starts fresh from the
same base+digest, removes the base image's own pip
(`python -m pip uninstall -y pip` — uses pip's own RECORD manifest so its companion files are
removed correctly, not a `rm -rf` glob; if a future base image brings `setuptools`/`wheel`
back, add them to that command again), then copies both artifacts in. A `RUN` step at the end of the `runtime` stage — a real
import of `app.main`/`app.tasks.pgq_app` plus `pg_dump --version`/`pg_restore --version` —
fails the build itself immediately if either copy is incomplete, instead of only surfacing at
container start. **Both `FROM` lines must be bumped to the same digest together** — a future
Dependabot base-image PR that only updates one would silently run the `builder`'s `ldd`
closure against a different glibc than the `runtime` stage ships.

**Both `Containerfile`s pull OS security patches at build time** (`apt-get upgrade -y` for
backend/Debian, `apk upgrade --no-cache` for frontend/Alpine; `git log --grep '#21'`) — a
digest-pinned base image is frozen at whatever OS package snapshot existed when that digest was
built, so a fix already published in the distro's security repo can lag behind the next
base-image rebuild and still block a Trivy-gated release. `apt-get update && apt-get upgrade`/
`apk upgrade` pulls whatever's current in the distro's live package repos at build time,
decoupled from the base digest — standard practice for exactly this scenario, not a one-off
patch.

**`backend/Containerfile` runs as a non-root user (`appuser`, UID/GID 1000)** (`git log --grep
'non-root user'`, closes #17). `appuser` never needs write access to the application source
tree: `pg_dump`/`pg_restore` (admin backup/restore) and the Excel import only ever touch `/tmp`
or memory, and nothing else in the app writes to disk at all since Celery's removal (issue #66).
This also sidesteps host/container UID mismatches on the dev bind-mount (`./backend:/app:z`),
since reading it only relies on standard "other" read permission bits, not an exact UID match.

**`frontend/Containerfile` runs `node:26-alpine`**, matching `node-version: '26'` in both
`ci.yml` and `build-installer.yml` (the Windows MSIX job builds the frontend with it) — keep all
three on the same major. Node only serves the Vite dev server, builds and tests here; the app
itself runs in the browser, so a Node major bump is a support-lifecycle move, not a feature one.
Track Active LTS lines only (https://github.com/nodejs/Release): Node 26 moved to Active LTS on
2026-10-28 (#57), after Node 24 entered Maintenance on 2026-10-20. Don't take an odd-numbered or
pre-LTS "Current" line into this image, since it's the published production image.

History: bumped from `node:20-alpine` (`git log --grep CVE-2026-45447`) after Node 20 reached
EOL and Docker Hub stopped rebuilding it, freezing its baked-in Alpine OpenSSL packages pre-fix.
If a future CVE report on this image assumes "just rebuild it", check the base tag's actual
last-push date on Docker Hub first — an EOL runtime's official image can silently stop receiving
any OS-level security rebuilds.

**`frontend/Containerfile` is a multi-stage build** (`builder` → `runtime`; `git log --grep
'multi-stage frontend'`, closes #13), mirroring the backend's #20 refactor: `builder` runs
`npm ci` (copies `package-lock.json` before install, not just `package.json` — otherwise `npm
install` silently ignores the pinned lockfile and re-resolves from the registry at build time)
and the app source; `runtime` starts fresh from the same base+digest, deletes the base image's
own bundled npm CLI (`rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm
/usr/local/bin/npx`) before copying in `builder`'s `/app`. This structurally removes a class of
Trivy finding `package.json` has no lever to fix: HIGH/CRITICAL CVEs in npm's own vendored
`tar`/`brace-expansion`/`ip-address`/`undici` (pre-installed in the `node:26-alpine` base image
under `/usr/local/lib/node_modules/npm/node_modules/`, not `app/node_modules/`). Safe to remove
because the dev server is invoked via its own binary (`node_modules/.bin/vite`, both in the
Containerfile's `CMD` and in `compose.yaml`'s dev override), never via `npm run` — `node`
itself doesn't depend on npm's bundled `node_modules` at runtime. As with the backend, **both
`FROM` lines must be bumped to the same digest together** on a future base-image update.

**Keep `frontend/.containerignore` and `backend/.containerignore`.** Both Containerfiles end their
build stage with `COPY . .`. Before these files existed, a local build copied the checkout's own
`node_modules` over the one `npm ci` had just installed, so a dev image ran stale packages
(found when a regression test showed `victory-core` 37.3.6 in an image whose lockfile said
37.4.1). CI builds from a fresh checkout and was never affected. After changing frontend
dependencies, the dev stack also needs its `frontend_node_modules` volume recreated: a named
volume is filled from the image only while empty.

### Development (compose.yaml)

```
compose.yaml
├── postgres (PostgreSQL 18)
├── backend (FastAPI)
├── pgq-worker (PgQueuer, `pgq run app.tasks.pgq_app:main`)
└── frontend (Vite dev server, port 5173)
```

### Production (compose-prod.yaml)

```
compose-prod.yaml
├── postgres (PostgreSQL 18)             restart: unless-stopped
├── backend (FastAPI)                    restart: unless-stopped, no exposed ports
├── pgq-worker (PgQueuer)                restart: unless-stopped
├── frontend (Vite dev server)           restart: unless-stopped, no exposed ports
└── haproxy (reverse proxy)              restart: unless-stopped, port APP_BIND:APP_PORT:8080
```

In production, **HAProxy** is the single public entry point. It routes:
- `/api/*` → `backend:8000` (FastAPI) — active health check on `/api/admin/health`
- `/*` → `frontend:5173` (Vite dev server)

Backend and frontend containers have no exposed ports — all traffic flows through HAProxy.
HAProxy uses `parse-resolv-conf` + `resolve-prefer ipv4` to handle Podman's DNS correctly
on both Docker (127.0.0.11) and Podman (gateway IP) environments.

### Explicit compose project names — `compose.yaml` vs `compose-prod.yaml`

Both files pin a top-level `name:` (`pie-manager-dev` / `pie-manager`) instead of letting
`podman-compose`/`docker-compose` derive the project name from the containing directory's
basename. Without this, the dev checkout (`~/workspace/pie-manager`) and a real production
install (`~/.local/share/pie-manager`) resolve to the **same** project name ("pie-manager")
purely because both directories share that basename — meaning the same container names and
the same named volumes, even though the two compose files live at completely different paths.

**This is not theoretical — it happened** (`git log --grep 'project names'`, 2026-09-05): a dev
compose run resolved to the same project as the live production install and ran `alembic
upgrade head` against the **real production Postgres volume**, crash-looping production's
backend on an unreleased migration until a real release was cut. No data was lost that time
(the migrations involved were additive/widening, not destructive), but it could have gone the
other way.

**Rule:** never remove either `name:` key. If a third throwaway compose stack is ever spun up
from a directory that could also end up named "pie-manager" (a clone, a copy, a test checkout),
give it an explicit `name:` too — don't rely on directory basenames staying distinct.

### Port selection (production)

Default port: **14943** (constant `defaultPort` in `installer/common.go`, port logic in `installer/config.go`).

At install time, `findAvailablePort(14943)` scans from 14943 upward for the first free TCP port. The chosen port is written to `~/.local/share/pie-manager/.env` as `APP_PORT=<n>`. At subsequent starts, `runStart()` reads `APP_PORT` from `.env` and checks whether it is still free; if not, it picks a new port and rewrites `.env`.

The port is published on `${APP_BIND:-127.0.0.1}` only: the API has no authentication, so a LAN-wide bind would expose backup download and upload to the network. `APP_BIND=0.0.0.0` in `.env` is the user's explicit opt-in. The port-free probes (`findAvailablePort`, `runStart`) still listen on all interfaces, the stricter check.

The `.env` file also holds `APP_VERSION=<n>`. Both variables are consumed by `compose-prod.yaml` via `${APP_PORT:-14943}` and `${APP_VERSION:-dev}`.

## Database backup

- Endpoint `GET /api/admin/backup` → calls `pg_dump` via `subprocess` from the backend container
- Endpoint `POST /api/admin/restore` → first drops and recreates the `public` schema via `psql`
  (`reset_public_schema` in `app/services/backup_service.py`), then `pg_restore --clean --if-exists --no-owner
  --no-privileges` — deliberately **no** `--single-transaction`: it would fail the whole
  restore on a non-critical `transaction_timeout` error emitted by dumps taken with a pg_dump
  newer than the target server (a documented pg_restore quirk, not something to "fix" by
  adding the flag back)
- Format `.dump` (custom binary pg_dump, compressed)

**Why the schema is reset before `pg_restore` runs, not left to `--clean --if-exists`
alone** (`git log --grep 'reset public schema'`): `--clean --if-exists` only drops/recreates
objects that are present *in the dump file itself* — it never touches a table that exists in
the live database but is absent from the dump. Restoring a backup older than a migration that
has since added a table therefore leaves that newer table in place (orphaned) while
`alembic_version` reverts to the backup's older revision, so the next app startup tries to
re-run that migration and fails with a duplicate-object error. Dropping and recreating the
schema first guarantees the post-restore state matches the dump exactly, with no leftover
objects of any kind — a fix at the restore endpoint itself, not a one-off manual `DROP TABLE`.
- `backend/Containerfile` pins `postgresql-client-18` to match the server (PostgreSQL 18) — a
  mismatched client version produces dumps the server's own pg_restore can't read, and an
  OLDER client outright refuses to dump a NEWER server at all

**Known bug, fixed (issue #163, `git log --grep 'stage psql'`): `POST /api/admin/restore`
was broken on every container-based install (Linux/macOS Podman) from v1.8.1 through v1.8.4.**
`_reset_public_schema` calls `psql`, but the multi-stage build's runtime-stage `COPY` only ever
staged `pg_dump`/`pg_restore` plus their shared-library closure — `postgresql-client-18` is
installed in the `builder` stage (so the build-time self-test's `pg_dump --version`/
`pg_restore --version` passed, and the package install comment above reads as if `psql` were
covered), but `psql` itself was never copied into `/pg-runtime/`, so the runtime image never had
it. A restore attempt failed with `{"detail":"Could not launch psql: [Errno 2] No such file or
directory: 'psql'"}` — silent in normal use (nobody restores a backup often), but was already
visible in CI the whole time as `publish-images.yml`'s `smoke-test-backend` job failing on
"Restore backup" every release since v1.8.1 (masked as a known, `continue-on-error: true`
informational failure instead of being root-caused). Fixed by adding `psql` to the same
`ldd`-based staging step as `pg_dump`/`pg_restore`, and to the build-time self-test
(`psql --version`).

## PostgreSQL major-version bumps (16→18 done in #58 — template for any future bump)

**A PostgreSQL major-version bump is never a simple image-tag swap — never merge one via
Dependabot without redoing this whole exercise** (the `.github/dependabot.yml` `library/postgres`
ignore rule blocks the next major version specifically so this can't happen by accident;
`git log --grep '#58'` for the full #58 walkthrough). Three independent problems, each needing
its own fix:

1. **Mount/PGDATA convention change.** `postgres:18-alpine`'s official image defaults
   `PGDATA` to a version-scoped subdirectory (`/var/lib/postgresql/18/docker`) under a new
   `/var/lib/postgresql` `VOLUME` — it refuses to start on a **fresh, empty** volume mounted
   the old way (`/var/lib/postgresql/data` directly), let alone an existing data volume. Fix:
   pin `PGDATA: /var/lib/postgresql/data` explicitly in both compose files (a plain Postgres
   env var, honored regardless of the image's own new default), letting `postgres:18-alpine`
   start under the *exact same* mount layout already used for 16 — no volume restructuring
   needed. This trades away the new layout's own benefit (enabling `pg_upgrade --link` for a
   near-instant *future* major bump) for a much simpler *this* bump — a deliberate choice for a
   personal single-user app, revisit if that trade-off ever stops making sense.
2. **Client compatibility.** An older `pg_dump`/`pg_restore` client flatly refuses to touch a
   newer server (`aborting because of server version mismatch` — a hard PostgreSQL rule, not
   a bug) — `backend/Containerfile`'s pinned client version bump must happen in lockstep with
   the server bump, never independently.
3. **Existing installs.** Even with (1) fixed, a v18 binary still cannot read v16's on-disk
   catalog format — some data migration is mandatory. **`installer/pg_guard.go`'s
   `pgDataVolumeName`/`pgVersionMajor`/`composePostgresMajor`/`postgresMajorMismatch`
   implement a hard-stop guard**, wired into `install.go`/`install_darwin.go`'s upgrade path
   (Linux/macOS only — the native Windows launcher bundles fixed-version Postgres binaries
   rather than pulling an image tag, so this guard doesn't apply there the same way): before
   pulling any new image, it reads the existing volume's `PG_VERSION` file (found via `podman
   volume ls`, matched by a `_postgres_data` suffix — deliberately not reconstructing
   podman-compose's own project-name-derivation algorithm from the install directory's basename,
   which differs across platforms/compose implementations and this project has never needed to
   pin down) via a throwaway read-only `alpine` reader that never starts postgres itself, and
   compares it against the target major version parsed directly out of the embedded
   `compose-prod.yaml`'s image tag. On a real mismatch, it prints step-by-step manual migration
   instructions (back up via the still-running old version's Administration système page, remove
   the old volume, re-run the installer fresh, restore) and exits **before** touching anything —
   never a blind image swap that would otherwise crash the new postgres container against old-format
   data with no warning.

Treat any future postgres major bump (19+) as its own project repeating this same exercise
(mount/PGDATA compatibility check, client bump, installer guard re-verification, a real
dump/restore test against production-shaped data), never a routine dependency bump.

