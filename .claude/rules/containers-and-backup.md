---
paths:
  - "backend/Containerfile"
  - "frontend/Containerfile"
  - "compose.yaml"
  - "compose-prod.yaml"
  - ".github/dependabot.yml"
  - ".github/workflows/ci.yml"
  - "installer/assets/haproxy.cfg"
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

**`backend/Containerfile` is a multi-stage build** (`builder` → `runtime`, #20) — the final
image carries no `pip`, `setuptools`, `build-essential`, `curl` or `gnupg`, none of which the app
needs after `pip install` finishes at build time. This structurally closes a class of Trivy
finding that `requirements.txt` has no lever to fix: HIGH CVEs in pip's own vendored `msgpack`
(pip ships pre-installed in the `python:3.15-slim` base image). `builder` installs Python deps
into an isolated `--prefix=/install` (kept separate from the base image's own pip) and stages
`pg_dump`/`pg_restore`/`psql` plus their full transitive shared-library closure into
`/pg-runtime/` via an `ldd`-based walk (self-computing on every build, not a hand-maintained
`.so` list that goes stale). `runtime` starts fresh from the same base+digest, removes the base
image's own pip (`python -m pip uninstall -y pip` — uses pip's own RECORD manifest so its
companion files are removed correctly; if a future base image brings `setuptools`/`wheel` back,
add them to that command again), then copies both artifacts in. A `RUN` step at the end of the
`runtime` stage — a real import of `app.main`/`app.tasks.pgq_app` plus `pg_dump`/`pg_restore`/
`psql --version` — fails the build itself if either copy is incomplete, instead of only
surfacing at container start.

**Every client binary the backend runs must be staged and self-tested.** The restore calls
`psql`; when only `pg_dump`/`pg_restore` were staged, restore was broken on every container
install from v1.8.1 to v1.8.4 (#163), visible only as `publish-images.yml`'s
`smoke-test-backend` failing softly (it was still `continue-on-error`; it now blocks, see
`release-pipeline.md`).

**Both `Containerfile`s pull OS security patches at build time** (`apt-get upgrade -y` for
backend/Debian, `apk upgrade --no-cache` for frontend/Alpine; #21) — a digest-pinned base image
is frozen at whatever OS package snapshot existed when that digest was built, so a fix already
published in the distro's security repo can lag behind the next base-image rebuild and still
block a Trivy-gated release.

**`backend/Containerfile` runs as a non-root user (`appuser`, UID/GID 1000)** (#17). `appuser`
never needs write access to the application source tree: `pg_dump`/`pg_restore` (admin
backup/restore) and the Excel import only ever touch `/tmp` or memory. This also sidesteps
host/container UID mismatches on the dev bind-mount (`./backend:/app:z`), since reading it only
relies on standard "other" read permission bits, not an exact UID match.

**`frontend/Containerfile` runs `node:26-alpine`**, matching `node-version: '26'` in both
`ci.yml` and `build-installer.yml` (the Windows MSIX job builds the frontend with it) — keep all
three on the same major. Node only serves the Vite dev server, builds and tests here; the app
itself runs in the browser, so a Node major bump is a support-lifecycle move, not a feature one.
Track Active LTS lines only (https://github.com/nodejs/Release); never take an odd-numbered or
pre-LTS "Current" line into this image, since it's the published production image. An EOL
runtime's official image silently stops receiving OS-level rebuilds (Node 20's did, freezing a
vulnerable OpenSSL), so before answering a CVE report with "just rebuild it", check the base
tag's last-push date on Docker Hub.

**`frontend/Containerfile` is a multi-stage build** (`builder` → `runtime`, #13): `builder` runs
`npm ci` (copies `package-lock.json` before install, not just `package.json` — otherwise `npm
install` silently ignores the pinned lockfile and re-resolves from the registry at build time)
and the app source; `runtime` starts fresh from the same base+digest, deletes the base image's
own bundled npm CLI (`/usr/local/lib/node_modules/npm`, `/usr/local/bin/npm`,
`/usr/local/bin/npx`) before copying in `builder`'s `/app`. This removes a class of Trivy finding
`package.json` has no lever to fix: CVEs in npm's own vendored dependencies, pre-installed in the
base image. Safe because the dev server is invoked via its own binary (`node_modules/.bin/vite`,
both in the Containerfile's `CMD` and in `compose.yaml`'s dev override), never via `npm run`.

**Keep `frontend/.containerignore` and `backend/.containerignore`.** Both Containerfiles end their
build stage with `COPY . .`. Before these files existed, a local build copied the checkout's own
`node_modules` over the one `npm ci` had just installed, so a dev image ran stale packages.
CI builds from a fresh checkout and was never affected. After changing frontend dependencies,
the dev stack also needs its `frontend_node_modules` volume recreated: a named volume is filled
from the image only while empty.

### Dependabot + pinned base image digests

`.github/dependabot.yml` has 6 entries: `pip` (backend), `npm` (frontend), `docker` (backend,
frontend), `docker-compose` (root, covers both `compose.yaml` and `compose-prod.yaml`) and
`github-actions`. The two installer Go modules have no `gomod` entry, so their dependencies and
Go version are bumped by hand. Every base image (`Containerfile` `FROM` lines,
`compose.yaml`/`compose-prod.yaml` `image:` lines) carries a `@sha256:` digest pin alongside its
tag — without a digest, Dependabot's `docker`/`docker-compose` ecosystems have nothing discrete
to bump, and the base image silently drifts underneath a floating tag (#11/#19). If a Dependabot
PR changes the tag itself (not just the digest), the Python-version-bump rule in "Container
architecture" above applies: run `podman build`, a green CI doesn't prove the Containerfile
builds.

**Both Containerfiles have two `FROM` lines pinned to the same base+digest: a PR bumping one must
bump both.** In the backend, the `builder` stage's `ldd`-computed library closure would otherwise
be staged for a different glibc than the `runtime` stage ships.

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

In production, **HAProxy** (`installer/assets/haproxy.cfg`) is the single public entry point.
Backend and frontend containers have no exposed ports. It routes:
- `/api/*` → `backend:8000` (FastAPI), with an active health check: `option httpchk` on
  `GET /api/admin/health` every 2s (`inter 2s rise 2 fall 3`), independent of incoming requests
- `/*` → `frontend:5173` (Vite dev server)

Its `resolvers` section uses `parse-resolv-conf` (the container's own `/etc/resolv.conf`, so it
works under both Docker and Podman DNS), and each server line `resolve-prefer ipv4` (avoids the
dual-stack IPv6 issue in rootless Podman) and `init-addr libc,none` (HAProxy starts before the
backend is up).

### The backend image's CMD

`backend/Containerfile` ends with the backend service's command, `sh -c "alembic upgrade head &&
exec uvicorn ..."`. `compose-prod.yaml`'s `backend` and the release smoke test run the image with
no command, so both start exactly this; `pgq-worker` and the dev `compose.yaml` (which adds
`--reload`) override it. Keep the `exec` in every variant: it makes uvicorn the container's PID 1.
Without it `sh` stayed PID 1, never forwarded SIGTERM, and every `podman stop` (stop, restart,
upgrade) waited 10 s, then killed uvicorn instead of letting it shut down (until v1.12.0). The
smoke test's "Backend stops on SIGTERM" step fails if a stop takes 5 s or more.

### Replacing one container of a running stack

podman-compose turns each `depends_on` into `--requires`, so `podman rm` of `backend` (e.g. to
swap in a locally-built image before publishing it) fails with "has dependent containers" while
`frontend`, `haproxy` or `pgq-worker` exist. Remove the dependents first, then recreate each
container by hand with `--network pie-manager_default` and `--network-alias <service>` for the
services others reach by name.

### Explicit compose project names — `compose.yaml` vs `compose-prod.yaml`

Both files pin a top-level `name:` (`pie-manager-dev` / `pie-manager`) instead of letting
`podman-compose`/`docker-compose` derive the project name from the containing directory's
basename. Without it, the dev checkout (`~/workspace/pie-manager`) and a production install
(`~/.local/share/pie-manager`) share a project name, so the same container and volume names. It
happened once (`git log --grep 'project names'`): a dev compose run ran `alembic upgrade head`
against the real production volume.

**Rule:** never remove either `name:` key, and give any other throwaway compose stack (a clone, a
test checkout) its own explicit `name:` too.

### Port selection (production)

Default port: **14943** (constant `defaultPort` in `installer/common.go`, port logic in
`installer/config.go`).

At install time, `installPort` keeps the `APP_PORT` already in the install directory's `.env` (an
upgrade never moves the app, #320), otherwise `findAvailablePort(14943)` takes the first free TCP
port from 14943 upward. At each start, `performStart` (`installer/flow.go`) checks that the port
is still free and, if not, picks the next free one and rewrites `.env`.

The port is published on `${APP_BIND:-127.0.0.1}` only: the API has no authentication, so a
LAN-wide bind would expose backup download and upload to the network. `APP_BIND=0.0.0.0` in
`.env` is the user's explicit opt-in. The port-free probes (`findAvailablePort`, `performStart`)
still listen on all interfaces, the stricter check.

`.env` also holds `APP_VERSION` and `INSTALLER_VERSION` (`writeInstallConfig`).
`compose-prod.yaml` reads `${APP_PORT:-14943}`, tags its images `${APP_VERSION:-latest}` and
passes `APP_VERSION: ${APP_VERSION:-dev}` to the backend.

## Database backup

- Endpoint `GET /api/admin/backup` → calls `pg_dump` via `subprocess` from the backend container
- Endpoint `POST /api/admin/restore` (`restore_dump` in `app/services/backup_service.py`) →
  `pg_restore --file=-` only renders the dump as SQL; `psql --single-transaction -v
  ON_ERROR_STOP=1` then runs `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` followed by
  that SQL, as **one transaction**
- Format `.dump` (custom binary pg_dump, compressed)
- `backend/Containerfile` pins `postgresql-client-${PG_MAJOR}` (its global `ARG PG_MAJOR`, 19)
  to match the server — a mismatched client version produces dumps the server's own pg_restore
  can't read, and an OLDER client outright refuses to dump a NEWER server at all

**Why the schema is reset, not left to `pg_restore --clean --if-exists`**
(`git log --grep 'reset public schema'`): `--clean --if-exists` only drops/recreates
objects that are present *in the dump file itself* — it never touches a table that exists in
the live database but is absent from the dump. Restoring a backup older than a migration that
has since added a table therefore leaves that newer table in place (orphaned) while
`alembic_version` reverts to the backup's older revision, so the next app startup tries to
re-run that migration and fails with a duplicate-object error.

**Why one transaction (issue #321):** `pgq-worker` keeps running during a restore. Done in steps
(reset, then `pg_restore`), the worker's startup jobs inserted `job_runs` rows into a freshly
restored table before its primary key was rebuilt, and the restore failed on "could not create
unique index". `DROP SCHEMA` could also deadlock with it. In one transaction the other sessions
wait for the `COMMIT` and never see a half-restored database. A deadlock rolls everything back
and is retried (`RESTORE_ATTEMPTS`); `psql` runs with `VERBOSITY=verbose` so it is matched by
its SQLSTATE `40P01`, never by the message, which a non-English server translates.

## PostgreSQL major-version bumps

**A PostgreSQL major-version bump is never a simple image-tag swap — never merge one via
Dependabot** (the `.github/dependabot.yml` `library/postgres` ignore rule blocks the next major
for that reason). Three problems, each with its own fix:

1. **Mount/PGDATA convention.** Since 18, the official image defaults `PGDATA` to
   `/var/lib/postgresql/<major>/docker` under a `VOLUME /var/lib/postgresql`. Up to 18 the
   compose files mounted the volume at `/var/lib/postgresql/data` with `PGDATA` pinned to it;
   the image then gave its `VOLUME` an anonymous volume, a new one on every container creation.
   From 19 the volume is mounted at `/var/lib/postgresql` with `PGDATA` left at its default, the
   image's own layout, which also keeps `pg_upgrade --link` possible later. The migration
   handles both layouts (`composePgVolume`, `composePgVersionFile`, `pgDataEnv`), and a test
   fails if a compose file pins `PGDATA` again.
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
