---
paths:
  - "backend/app/api/routers/transaction_import.py"
  - "backend/app/services/import_service.py"
  - "backend/app/services/import_rules.py"
  - "backend/app/services/import_rows.py"
  - "backend/app/services/import_workbook.py"
  - "backend/app/services/transaction_service.py"
  - "backend/tests/test_transaction_import*.py"
  - "backend/tests/test_import_*.py"
  - "frontend/src/pages/TransactionImportPage*.tsx"
  - "frontend/src/pages/PortfolioSelectPage.tsx"
---

## Bulk transaction import (Excel)

`POST/GET /api/transactions/import/{template,validate,commit}`
(`backend/app/api/routers/transaction_import.py`; `backend/app/services/import_service.py`
for validate/commit, `import_rules.py` for the Sens rules, `import_rows.py` for `resolve_row`,
`import_workbook.py` for the .xlsx parsing and template): a recurring-use import for reloading a broker
statement without re-keying every row in the UI. This is a deliberate, narrow exception to
"all data entry goes through the UI": the import **always** funnels through
`create_transaction_core` (see below), never a parallel write path, so every existing
sign/fee/balance rule and its existing test coverage apply unchanged.

**Frontend entry points**: `TransactionImportPage.tsx`, routed at
`/portfolio/:portfolioId/import`, reachable via the "Importer" sidebar nav item (between
Transactions and Performance) **and** a shortcut button directly on each portfolio's card on
`PortfolioSelectPage.tsx` (next to Ouvrir/Renommer/Supprimer), so a new user sees the import
path from the portfolio-selection screen.

**One DB transaction for the whole batch.** The commit endpoint (`import_service.commit_import`)
calls `create_transaction_core` (which never commits, see
`.claude/rules/cash-and-transactions.md`) once per row and commits, then triggers the snapshot
recompute, once at the end if every row succeeded.

**`trigger_snapshot_recompute(portfolio_id, from_date, queries)` ignores its `portfolio_id`
parameter** — it only enqueues PgQueuer's `compute_daily_snapshots_all_users` (`payload=
from_date.isoformat().encode()`, see `.claude/rules/background-jobs.md`), which recomputes
every portfolio from that date to today regardless of which one is passed. The import commit
endpoint exploits this: it calls this once after the batch commit, with `from_date = min(date
across all imported rows)`, regardless of how many portfolios/accounts the batch touched — no
need to trigger once per portfolio.

**The "Sens" column is the whole design** — the Excel template never asks the user to type a
signed quantity or pick an internal `type`/`operation`; a single human-friendly "Sens" column
drives all three, per `SENS_RULES` in `import_rules.py`:

| Sens | `type` | `operation` | Ticker requis | Quantité | Prix unitaire | "Frais lié" rows |
|---|---|---|---|---|---|---|
| Achat | Actif | Achat | ETF/SICAV-FCP/Action/Obligation | signe `-` | tel quel | ✓ |
| Vente | Actif | Vente | idem | signe `+` | tel quel | ✓ |
| Achat/Vente Or physique | Actif | Achat/Vente | Or physique | forcé `∓1` | **valeur totale**, pas un prix unitaire | ✓ |
| Attribution | Actif | Attribution | idem Achat | signe `-` | optionnel (0 par défaut) | ✗ (rejet) |
| Dépôt/Retrait | Actif | `None` | Cash (`LIQUIDITE.*`, `*EUR=X`) | signe `+`/`-` | forcé `1.0` | ✓ |
| Revenu | Revenu | `None` | idem Achat | signe `+` | tel quel | ✗ |
| Frais | Frais | `None` | `category='Frais'` | forcé `-1` | montant du frais | ✗ |
| Frais lié | (fee line of the row above) | — | `category='Frais'`, EUR or the parent's currency | — | montant du frais, in the product's currency | n/a |

**"Frais lié" rows (issue #173)** attach to the nearest preceding non-"Frais lié" row as one of
its fee lines, entered exactly as the broker statement shows them (a Morgan Stanley USD sale
gets its USD commission and SEC fee as two "Frais lié" rows, no conversion). Blank
Portefeuille, Compte, Date (and the rate, when the fee is in the parent's currency) are
inherited from the parent. A rejected fee row also rejects its parent, a fee row mirrors its
parent's duplicate status, and commit never imports a fee row as a transaction of its own: it
goes in with its parent, so the preview's checkbox for it just mirrors the parent's. The
legacy "Courtage (EUR)"/"TTF (EUR)" columns are still accepted (an old filled-in template
keeps working), but mixing them with "Frais lié" rows in one file is an error; the template no
longer has them.

Attribution's `quantity` sign matches Achat's; Revenu's `quantity`/`unit_price` are positive; Or
physique's `quantity` is always `±1` with `unit_price` holding the total value
(`valuation_service` values it at its price, never `qty × price`). Dépôt and Retrait accept fee
lines (a real broker deposit or withdrawal fee), while Attribution, Revenu and Frais reject the
row with a validation error rather than silently dropping the fee.

**Forex-ticker Devise special case**: for a ticker matching `^[A-Z]{3}[A-Z]{3}=X$` (e.g.
`JPYEUR=X`), the expected Devise is the ticker's own 3-letter prefix (`JPY`), never
`Product.currency` (stored as `EUR`, the reference currency, for these tickers) — a naive
"Devise must equal Product.currency" rule would reject every legitimate Dépôt/Retrait row on
a forex position.

**Row errors and warnings are coded, never sentences.** `resolve_row` and
`import_service._attach_linked_fees` append `error_detail("import.<snake_case>", "<English
fallback>", **params)` dicts (`app/core/errors.py`), never a French string: the preview
(`TransactionImportPage.tsx`) translates each one under `apiErrors.import.*` through
`utils/errors.ts`'s `translateCodedDetail`, and `test_api_error_codes.py` checks every such code
is in each locale file. Column names (`Quantité`, `Courtage (EUR)`...) and Sens values stay as
they are in the template, as params. When commit refuses a row in error, `import.row_invalid`
carries that row's coded errors as its `errors` param; `error_detail` joins their English
messages into its own fallback and the frontend translates them one by one.

**Duplicate detection key** (both in-DB and in-file):
`(portfolio_id, account_id, date, ticker, operation, quantity, unit_price, currency)`
with a `0.005` float tolerance, deliberately excluding fees and
`exchange_rate` — the question is "does this exact trade already exist", not "with identical
fees", so re-importing the same trade with a corrected fee still flags as a duplicate for the
user to review rather than silently creating a second transaction.

**Validate/commit are two independent HTTP calls, not a stateful session.** `/validate`
parses+checks the uploaded file and returns a full per-row preview (`status: "ok"|"error"|
"duplicate"`) without ever writing to the DB. `/commit` takes the **same file re-uploaded**
(never trusts client-echoed resolved data) plus an explicit `include_rows` array of row
numbers to actually import — this is also how a flagged duplicate gets force-included:
put its row number in `include_rows`. Commit re-validates from scratch against the fresh
upload; if any included row comes back `"error"` on this second pass (e.g. a broker was
deleted between the two calls), the whole commit is rejected before a single row is
inserted. If a row fails mid-loop for any other reason, the whole batch is rolled back.

**Rows are always reordered chronologically before commit** (`(portfolio_id, account_id,
date, original_row_number)`) — the file is never required to be pre-sorted, and an unsorted
file is never rejected. This matters because `create_transaction_core`'s running-balance
chain (`balance_eur`) is computed incrementally from the previous row's balance at insertion
time; inserting out of date order would corrupt that chain.

**The downloadable template is generated from live DB data, not fake placeholders** — this
is a personal, local single-user app, so the file never leaves the machine. Example rows are
built by querying real portfolios/brokers/products (`_build_example_rows` in
`import_workbook.py`), one row per Sens value that has a matching product available; a Sens
with no matching product in the current DB (e.g. a fresh install with no Or physique
holding) is simply skipped, never a crash. The single highest-value test for this feature
(`test_template_example_rows_pass_self_consistency_validation`) generates the template and
immediately re-submits its own example rows through `/validate`, asserting every one comes
back `status="ok"` — a structural guard against the template ever drifting out of sync with
the validation rules in `resolve_row`.

**Input handling rules** (each found by live testing, each with a regression test):
- A non-`.xlsx` upload (wrong file, corrupted file) raises `zipfile.BadZipFile`/
  `openpyxl.utils.exceptions.InvalidFileException` — neither is a `ValueError` subclass, so a
  bare `except ValueError` would let it escape as a 500. `parse_uploaded_workbook` catches them
  and raises `ApiError(400, "import.unreadable_file")`.
- A blank Portefeuille/Compte/Devise cell reads as Python `None`: render it in a message through
  `_display()` (`—`, the same in every UI language), never as `'None'`.
- Text cells (Portefeuille, Compte, Ticker, Devise, Sens, **and the header row itself**) all
  go through `clean_str()` (`import_rows.py`, and the header row in `parse_uploaded_workbook`): a
  trailing space from a pasted statement (`"Portfolio 1 "`) or a retyped header
  (`"Portefeuille "`) would fail the exact-match lookup.
- The template's filename is in the URL path (`GET /template/{filename}`, the segment is
  otherwise unused): some WebKit-based browsers (Epiphany, the Linux fallback window, see
  `.claude/rules/distribution.md`) ignore `Content-Disposition` for a synthetic `<a download>`
  click and save it under a random UUID name.

Malformed input (injection-style strings, very long tickers, formula cells, short rows) already
degrades to a per-row validation error; no extra defensive code is needed.
