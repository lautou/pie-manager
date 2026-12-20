---
paths:
  - "backend/Containerfile"
  - "frontend/Containerfile"
  - "compose.yaml"
  - "compose-prod.yaml"
  - ".github/dependabot.yml"
  - ".github/workflows/ci.yml"
  - "installer/config.go"
  - "installer/images.go"
  - "installer/pg_guard.go"
  - "installer/pg_migrate.go"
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

### Dependabot + pinned base image digests

`.github/dependabot.yml` covers 6 ecosystems: `pip`/`npm`/`docker` (backend and frontend each),
`docker-compose` (root, covers both `compose.yaml` and `compose-prod.yaml`), and
`github-actions`. Every base image (`Containerfile` `FROM` lines, `compose.yaml`/
`compose-prod.yaml` `image:` lines) carries a `@sha256:` digest pin alongside its tag — without a
digest, Dependabot's `docker`/`docker-compose` ecosystems have nothing discrete to bump, and the
base image silently drifts underneath a floating tag (see #11/#19: a Trivy-flagged package was
already gone from a same-tag rebuild days later). If a Dependabot PR changes the tag itself (not
just refreshes the digest on the same tag), the "match CI's Python version" verification rule
(root `CLAUDE.md`) still applies — a passing CI job doesn't prove the Containerfile itself still builds.
`backend/Containerfile` has **two** `FROM` lines since its multi-stage refactor (#20, both
pinned to the same base+digest) — a Dependabot PR bumping one must bump both, or the
`builder` stage's `ldd`-computed shared-library closure ends up staged for a different glibc
than the `runtime` stage actually ships. `frontend/Containerfile` also has two `FROM` lines
since its own multi-stage refactor (#13) — same rule: bump both together.

### Development (compose.yaml)

```
compose.yaml
├── postgres (PostgreSQL 19)
├── backend (FastAPI)
├── pgq-worker (PgQueuer, `pgq run app.tasks.pgq_app:main`)
└── frontend (Vite dev server, port 5173)
```

### Production (compose-prod.yaml)

```
compose-prod.yaml
├── postgres (PostgreSQL 19)             restart: unless-stopped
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
- Endpoint `POST /api/admin/restore` (`restore_dump` in `app/services/backup_service.py`) →
  `pg_restore --file=-` only renders the dump as SQL; `psql --single-transaction -v
  ON_ERROR_STOP=1` then runs `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` followed by
  that SQL, as **one transaction**
- Format `.dump` (custom binary pg_dump, compressed)

**Why the schema is reset, not left to `pg_restore --clean --if-exists`**
(`git log --grep 'reset public schema'`): `--clean --if-exists` only drops/recreates
objects that are present *in the dump file itself* — it never touches a table that exists in
the live database but is absent from the dump. Restoring a backup older than a migration that
has since added a table therefore leaves that newer table in place (orphaned) while
`alembic_version` reverts to the backup's older revision, so the next app startup tries to
re-run that migration and fails with a duplicate-object error. Dropping and recreating the
schema first guarantees the post-restore state matches the dump exactly, with no leftover
objects of any kind — a fix at the restore endpoint itself, not a one-off manual `DROP TABLE`.

**Why one transaction (issue #321):** `pgq-worker` keeps running during a restore. Done in steps
(reset, then `pg_restore`), the worker's startup jobs inserted `job_runs` rows into a freshly
restored table before its primary key was rebuilt, and the restore failed on "could not create
unique index" (4 failures in 28 restores started right after a backend start, against
production-sized data; 0 in 28 in one transaction). `DROP SCHEMA` could also deadlock with it.
In one transaction the other sessions wait for the `COMMIT` and never see a half-restored
database. A deadlock rolls everything back and is retried (`RESTORE_ATTEMPTS`); `psql` runs with
`VERBOSITY=verbose` so it is matched by its SQLSTATE `40P01`, never by the message, which a
non-English server translates. `--single-transaction` used to be avoided because a newer
pg_dump's `SET transaction_timeout` failed against PostgreSQL 16; every install now runs 18 or
later, which knows the setting.
- `backend/Containerfile` pins `postgresql-client-${PG_MAJOR}` (its global `ARG PG_MAJOR`, 19)
  to match the server — a
  mismatched client version produces dumps the server's own pg_restore can't read, and an
  OLDER client outright refuses to dump a NEWER server at all

**Known bug, fixed (issue #163, `git log --grep 'stage psql'`): `POST /api/admin/restore`
was broken on every container-based install (Linux/macOS Podman) from v1.8.1 through v1.8.4.**
The restore (`backup_service.py`) calls `psql`, but the multi-stage build's runtime-stage `COPY` only ever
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

## PostgreSQL major-version bumps (16→18 in #58, 18→19 automated)

**A PostgreSQL major-version bump is never a simple image-tag swap — never merge one via
Dependabot** (the `.github/dependabot.yml` `library/postgres` ignore rule blocks the next major
for that reason; `git log --grep '#58'` for the 16→18 walkthrough). Three problems, each with
its own fix:

1. **Mount/PGDATA convention.** Since 18, the official image defaults `PGDATA` to
   `/var/lib/postgresql/<major>/docker` under a `VOLUME /var/lib/postgresql`. Up to 18 the
   compose files mounted the volume at `/var/lib/postgresql/data` with `PGDATA` pinned to it;
   the image then gave its `VOLUME` an anonymous volume, a new one on every container creation
   (58 such leftovers on one dev machine). From 19 the volume is mounted at
   `/var/lib/postgresql` with `PGDATA` left at its default, the image's own layout, which also
   keeps `pg_upgrade --link` possible later. The migration handles both layouts
   (`composePgVolume`, `composePgVersionFile`, `pgDataEnv`), and a test fails if a compose file
   pins `PGDATA` again.
2. **Client compatibility.** An older `pg_dump`/`pg_restore` refuses a newer server
   (`aborting because of server version mismatch`), so `backend/Containerfile`'s `PG_MAJOR`
   moves with the server, never on its own.
3. **Existing installs.** A new major can't read the old on-disk format. **The installer
   migrates the data itself (`installer/pg_migrate.go`), following PostgreSQL's own
   dump/restore upgrade procedure** (docs/19/upgrading.html): the data volume is named after
   the major (`postgres19_data`), so a bump gives the new server a new, empty volume and leaves
   the old one untouched. `planPostgresMigration` reads the volume and image names from the
   installed `compose-prod.yaml` and the embedded new one, and the old volume's `PG_VERSION`
   (`pgVersionMajor`). After the new images are pulled, `runPostgresMigration` stops the stack,
   runs the old and new servers side by side on a private network, dumps the old one with the
   **new** `pg_dump` (`-Fc --quote-all-identifiers`, as the docs recommend for a cross-version
   dump), keeps the dump in `<install dir>/backups/`, restores it with `--no-owner
   --no-privileges --single-transaction --exit-on-error` (the role comes from the image's
   `POSTGRES_USER`), runs `ANALYZE` (statistics aren't dumped by default), and compares a
   per-table fingerprint (row count plus md5 of the rows, `COLLATE "C"`) before and after. Any
   failure stops before the new compose file or `VERSION` is written, so the installed version
   still starts as is. Deliberate deviation from the docs: it dumps the one app database, not
   `pg_dumpall`; there are no other databases, roles or `pg_hba.conf` changes to carry over.
   Rollback is re-running the previous installer: it uses the old volume, and an installer
   older than this mechanism finds that volume by its `_postgres_data` suffix, so its own guard
   passes. The installer prints the `podman volume rm` command for the old volume and never
   removes it itself. The native Windows launcher does the same with its own data directory and
   bundled binaries (`pg_migrate.go` in `installer/launcher-native/`, see
   `.claude/rules/windows-launcher.md`).

**Checklist for the next bump (20+):** `PG_MAJOR` in `backend/Containerfile`; the image digest
and the `postgres<N>_data` volume name in both compose files (a reused name makes
`planPostgresMigration` refuse); the `postgres:<N>-alpine` service images in `ci.yml` and
`publish-images.yml`; the Dependabot ignore rule; the Windows bundle (the EDB URL for `pgsql`,
and `pgsql<old>` moved to the major being left: the launcher migrates from whichever previous
major the package bundles). Then run the full upgrade test (install the previous release, seed
it with `installer/testing/seed-upgrade-data.sh`, run the new installer, compare
`snapshot-data.sh`'s output before and after, re-run, roll back) in an isolated nested Podman
(`quay.io/podman/stable`, `--privileged --device /dev/fuse`): the production volume shares its name with the one the
test creates, so never run it against this machine's own Podman.

**The dev stack is not migrated by anything.** After a bump, `compose.yaml` names a new, empty
volume. Copy the data over by hand, the same way: start the old image on the old volume
(`pie-manager-dev_postgres_data` for 18) with `PGDATA` set, dump it with the new `pg_dump`,
restore into the new volume, `ANALYZE`, and keep the old volume until the copy is checked. Never
`podman-compose up` the dev stack to read the old data: it starts the new, empty volume instead.

