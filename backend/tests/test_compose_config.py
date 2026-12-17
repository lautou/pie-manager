# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Tests for compose.yaml and CI workflow configuration.

These are pure unit tests — no containers needed, just YAML parsing.

Key regression: the PostgreSQL healthcheck must specify -d <dbname> to avoid
the "database pie does not exist" FATAL that occurs every ~6 s when pg_isready
connects without a database name and PostgreSQL defaults to using the username
as the database name.
"""

import pathlib
import re

import pytest
import yaml

_ROOT = pathlib.Path(__file__).parent.parent.parent


def _load_compose() -> dict:
    with open(_ROOT / "compose.yaml") as f:
        return yaml.safe_load(f)


def _load_ci_workflow() -> str:
    with open(_ROOT / ".github" / "workflows" / "ci.yml") as f:
        return f.read()


def _postgres_healthcheck() -> str:
    hc = _load_compose()["services"]["postgres"]["healthcheck"]["test"]
    return " ".join(hc) if isinstance(hc, list) else hc


def _option(cmd: str, flag: str) -> str | None:
    """The value following `flag` (e.g. `-d`) in a command line, or None."""
    match = re.search(rf"(?:^|\s){re.escape(flag)}\s+(\S+)", cmd)
    return match.group(1) if match else None


def _depends_on(service: str) -> dict:
    """A service's depends_on as {dependency: options}, whether written as a list or a map."""
    deps = _load_compose()["services"][service]["depends_on"]
    return deps if isinstance(deps, dict) else {name: {} for name in deps}


# ---------------------------------------------------------------------------
# compose.yaml — postgres healthcheck
# ---------------------------------------------------------------------------

class TestComposeHealthcheck:
    def test_postgres_healthcheck_specifies_database(self):
        """
        Regression: pg_isready without -d <dbname> tries to connect to a DB
        named after the user ('pie'), which doesn't exist, producing a FATAL
        error in the PostgreSQL logs every ~6 s.
        """
        assert _option(_postgres_healthcheck(), "-d") is not None, (
            "pg_isready must include -d <dbname> to avoid 'database pie does "
            "not exist' FATAL errors (compose.yaml postgres.healthcheck.test)"
        )

    def test_postgres_healthcheck_database_matches_env(self):
        """The -d value must reference POSTGRES_DB, not a hardcoded or wrong name."""
        assert _option(_postgres_healthcheck(), "-d") == "${POSTGRES_DB:-pie_db}", (
            "pg_isready -d must use the database name (${POSTGRES_DB}, pie_db by default), "
            "not the username"
        )

    def test_postgres_healthcheck_uses_pg_isready(self):
        """Healthcheck command must use pg_isready (not psql or custom script)."""
        assert "pg_isready" in _postgres_healthcheck()

    def test_postgres_healthcheck_specifies_user(self):
        """pg_isready must specify -U to avoid ambiguity."""
        assert _option(_postgres_healthcheck(), "-U") == "${POSTGRES_USER:-pie}"

    def test_backend_depends_on_postgres_without_health_condition(self):
        """Backend depends on postgres but deliberately without `condition:
        service_healthy` — that condition was found to hang podman-compose 1.6.0 /
        podman 4.9.3 in CI indefinitely right after the postgres image pull (see git
        history for the full writeup). Startup ordering safety instead relies on the
        app's own crash-and-restart resilience (`restart: unless-stopped`) plus
        HAProxy's independent active health-checking (`/api/admin/health` every 2s)
        before it ever routes real traffic to backend."""
        assert "condition" not in _depends_on("backend")["postgres"]

    def test_pgq_worker_depends_on_backend_without_health_condition(self):
        """pgq-worker (the only background-job worker since Celery's removal, issue #66)
        depends on `backend`, also without a `condition: service_healthy` — same
        rationale as backend's own postgres dependency above: that condition is what
        hung CI, not which service it targets or how many services poll it."""
        assert "condition" not in _depends_on("pgq-worker")["backend"]

    def test_backend_applies_migrations_before_serving(self):
        """The dev backend runs `alembic upgrade head` before uvicorn, like
        compose-prod.yaml. Without it a fresh dev volume never gets its schema: every
        endpoint returns 500 and pgq-worker exits on its missing tables."""
        command = _load_compose()["services"]["backend"]["command"]
        assert "alembic upgrade head &&" in command
        assert command.index("alembic upgrade head") < command.index("uvicorn")

    @pytest.mark.parametrize("service", ["backend", "pgq-worker"])
    def test_backend_and_worker_restart_after_startup_race(self, service):
        """depends_on doesn't wait for readiness (see the two tests above), so the
        backend can start before postgres accepts connections and the worker before
        the migrations have created its tables. A restart policy lets both recover."""
        assert _load_compose()["services"][service]["restart"] == "unless-stopped"


# ---------------------------------------------------------------------------
# CI workflow — postgres healthcheck
# ---------------------------------------------------------------------------

class TestCIWorkflowHealthcheck:
    def test_ci_postgres_healthcheck_specifies_database(self):
        """
        Same regression check for the CI workflow: the --health-cmd must
        pass -d <dbname> to pg_isready so GitHub Actions doesn't produce
        'database pie does not exist' errors during test setup.
        """
        ci = _load_ci_workflow()
        # Find the health-cmd line
        match = re.search(r"--health-cmd\s+(.+)", ci)
        assert match, "--health-cmd not found in ci.yml"
        health_cmd = match.group(1).strip().strip('"').strip("'")
        assert _option(health_cmd, "-d") is not None, (
            f"CI pg_isready must include -d <dbname>. Found: {health_cmd!r}"
        )

    def test_ci_postgres_healthcheck_database_matches_env(self):
        """CI health-cmd -d must reference the CI test database name."""
        ci = _load_ci_workflow()
        match = re.search(r"--health-cmd\s+(.+)", ci)
        assert match
        health_cmd = match.group(1).strip().strip('"').strip("'")
        assert _option(health_cmd, "-d") == "pie_test", (
            "CI healthcheck -d should reference the CI database (pie_test)"
        )
