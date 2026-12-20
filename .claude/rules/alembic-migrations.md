---
paths: ["backend/alembic/versions/*.py"]
---

**The pytest suite never runs a migration.** `conftest.py` builds the schema with
`Base.metadata.create_all`, so a revision's `op.execute` UPDATE/backfill logic is untested until
it meets real data. Test any data-migrating revision against a throwaway database:
1. Start `docker.io/library/postgres:19-alpine` with `--rm`, its own name and its own host port,
   never a compose volume or a compose `postgres` service (see the root `CLAUDE.md`).
2. Point `DATABASE_URL` at it, run `alembic upgrade <previous revision>`, insert synthetic rows
   covering every branch of the migration's logic (invented values only).
3. Run `alembic upgrade <revision>` and check every row came out as expected, then
   `alembic downgrade` once if the revision has a downgrade.

**Why:** migration `mm66nn77oo88` retargeted fee-transaction rows with 3 sequential `UPDATE`s;
the 2nd one renamed a row out of the 3rd one's `WHERE`/`GROUP BY ... HAVING COUNT(*) = 2` filter
and silently dropped that group's TTF leg. Only a run against a real database caught it. Fixed by
computing all 3 target row-sets from one snapshot of the original data before any `UPDATE`: do
the same whenever one statement's write can change another's filter.
