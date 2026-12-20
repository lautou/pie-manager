---
paths:
  - "backend/app/services/cash_service.py"
  - "backend/app/services/transaction_service.py"
  - "backend/app/services/transaction_balances.py"
  - "backend/app/services/transaction_fees.py"
  - "backend/app/services/transaction_update_steps.py"
  - "backend/app/services/transaction_schemas.py"
  - "backend/app/services/accounts_summary_service.py"
  - "backend/app/services/dashboard_service.py"
  - "backend/app/services/price_service.py"
  - "backend/app/services/broker_service.py"
  - "backend/app/api/routers/transactions.py"
  - "backend/app/api/routers/brokers.py"
  - "backend/app/models/transaction.py"
  - "backend/tests/test_transactions*.py"
  - "backend/tests/test_cash_wallets.py"
  - "backend/tests/test_accounts_summary*.py"
  - "frontend/src/pages/transactions/**"
  - "frontend/src/pages/TransactionsPage*.tsx"
  - "frontend/src/pages/AccountsSummaryPage*.tsx"
  - "frontend/src/pages/accounts/**"
  - "frontend/src/api/transactions.ts"
  - "frontend/src/utils/commission*.ts"
  - "frontend/src/hooks/useTransactionForm*.ts"
  - "frontend/src/utils/transactionFormRules*.ts"
  - "frontend/src/utils/feeLines*.ts"
---

# Cash wallets, linked fees, forex positions and running balances

The root `CLAUDE.md` keeps the data model overview, the product/transaction typology and the
sign conventions.

## Cash wallets per currency (issue #186) — critical business rule

`account_cash_balances(portfolio_id, broker_id, currency, balance)` is the single source of truth
for cash: one wallet per account and currency, `balance` in that currency, never converted. Never
sum LIQUIDITE.* transactions. All logic is in `app/services/cash_service.py`:
- An account holds wallets in its broker's main currency (`Broker.currency`, editable) plus
  `Broker.cash_currencies`. `check_wallets_change` refuses removing a wallet that still holds
  cash or that a transaction still records, and a wallet in a currency the broker holds a
  `XXXEUR=X` forex position in (the two can't share an account).
- Taking a portfolio off a broker (`broker_service.set_broker_portfolios`) deletes its account
  and, by cascade, its wallets: refused (400, `broker.account_has_transactions` /
  `broker.account_has_cash`) while a transaction records the account or a wallet holds at
  least `ZERO_BALANCE_TOLERANCE`.
- `settlement_currency` picks the wallet a new row moves: none for a forex-position row (not a
  fee) or a share grant; the row's currency if the account holds it (native `total_amount`);
  otherwise the EUR wallet by `total_amount_eur` on a EUR broker; otherwise a 400.
- The row records it in `transactions.cash_currency`; edit and delete reverse that recorded
  wallet. An edit re-decides it only when currency/ticker/type/operation really changed.
  Creating a forex-position row, or editing one into it (that re-decision), is refused where
  the account holds that currency in cash (`check_forex_position_allowed`).
- Totals (`cash_balance_eur` in the accounts summary, dashboard liquidity, rebalancing) value
  every wallet at today's `<CUR>EUR=X` rate. The price sync creates and fetches that rate for
  every currency in use (`get_active_tickers`); `price_service.to_eur` logs a missing rate once.
- `balance_currency` (non-EUR chain) only follows rows whose currency's money really moved
  (`transaction_balances.tracks_currency_balance`): a USD trade a EUR broker settled in EUR has none.
- LIQUIDITE.* rows are excluded from holdings and positions everywhere (`cash_ticker_clause`),
  and they are the external flows of performance and IRR (every currency, in EUR; see
  "Performance measures the whole portfolio" in `.claude/rules/performance-and-allocation.md`).

**Transaction ledger logic lives in `app/services/transaction_service.py`, not the router.** It is the routers' single entry point; the steps
it runs live in `transaction_balances.py` (running-balance chains), `transaction_fees.py` (linked
fees) and `transaction_update_steps.py` (the steps of an edit). `create_transaction_core`/
`update_transaction_core`/`delete_transaction_core` hold everything each mutating endpoint does
up to (not including) commit/refresh/snapshot-trigger; the router's own endpoint functions are
thin wrappers: fetch-or-404, call the `*_core` function, commit/refresh,
`trigger_snapshot_recompute`. The list endpoint calls `list_transactions` (filters, ordering,
pagination). `TransactionCreate`/`TransactionUpdate` (including
`TransactionCreate`'s derived-field validator) live in `transaction_schemas.py`, imported by
`transaction_service` (routers import them from there), to avoid a router-imports-service /
service-imports-router cycle; `TransactionOut` (the response schema) stays in the router, since
the service needs nothing from it. The bulk import (`import_service.commit_import`) goes through
`create_transaction_core` too.

## Linked fees

**Linked fees are fee lines, each entered in its own currency (issue #173).** A transaction
carries `fees: list[FeeLine{ticker, amount}]` (`transaction_schemas.py`, logic in
`transaction_fees.py`). Rules:
- A line's currency is its fee product's currency, which must be EUR or the transaction's own
  currency. Its EUR equivalent is `amount × tx.exchange_rate`, so a broker's USD fee is typed
  exactly as shown, never converted by hand.
- Only an `Actif` transaction that isn't an Attribution may carry fees (deposits and
  withdrawals included). `FRAIS.COURTAGE.EUR`/`FRAIS.TTF.EUR` are auto-created if missing,
  since no migration seeds them.
- On update, `fees=None` leaves linked fees alone. A list is synced diff-based: a fee matching
  a line (ticker, amount, date, and parent rate unchanged for a non-EUR fee) is never
  rewritten. Stored fees can carry slightly different rates or roundings, and re-saving must
  keep them byte-identical. The form therefore loads each fee by its own ticker
  and `unit_price` (the native amount, `quantity` is always -1).
- The edit form fetches the edited row's fees on their own (`useLinkedFees`,
  `GET /api/transactions/?linked_transaction_id=`), never from the page's list: that list is
  filtered by ticker/currency, and a form built from it would send `fees: []` and delete the
  fees it never saw. If they fail to load, the form omits `fees` (left untouched).
- `update_transaction_core` recomputes derived EUR amounts only when `exchange_rate`,
  `quantity` or `unit_price` actually changed, not merely because they were resent.
- A broker's `default_fee_tickers` (saved with the rest of the broker modal by
  `PUT /api/brokers/{id}`) pre-fills empty lines on a new trade. The commission estimate only
  ever fills the EUR courtage/TTF lines, the TTF at the `ttf_rate` system setting (Configuration
  générale, `utils/commission.ts`'s `resolveTtfRate`, `TTF_RATE` = 0.4% when unset). In edit
  mode, the withdrawal-fee and Revolut FX auto-fills never run.

Linked fees use dedicated `FRAIS.*` tickers, never the parent's ticker. A past regression reused
the parent asset's ticker for a while; migration `mm66nn77oo88` retargets those rows. Before
touching that retargeting SQL, read `.claude/rules/alembic-migrations.md`.

## Forex position adjustment (fees and income) — critical business rule

A forex position (e.g. `JPYEUR=X`) is moved by two kinds of row besides its own Actif rows:
- Fees denominated in that currency (e.g. `FRAIS.COURTAGE.JPY`, type=Frais, currency=JPY)
  are deducted from it. In fee rows `quantity` is the number of fee events, not currency
  units; `total_amount` holds the actual amount.
- Income booked on the forex ticker itself in that currency (interest credited in JPY:
  type=Revenu, ticker=`JPYEUR=X`, currency=JPY) is added to it (issue #179). A dividend on a
  share is never matched: only `instrument_type='Cash'` tickers are adjusted.

A fee linked to a non-Cash parent (e.g. a JPY commission on a share trade) is excluded: the
broker charges it on the trade, not by drawing on the forex position (issue #173).

`price_service.get_forex_position_adjustments()` computes both amounts;
`dashboard_service.get_holdings()` and `accounts_summary_service.build_accounts_summary()`
(per account) apply them. The Dashboard computes each broker's position separately, clamps it
at 0, then sums, so one broker's leftover fees can't eat into another broker's holding. Both
pass zero-sum and negative Cash positions to it too, since a position whose Actif rows net to
zero can still be held thanks to its income alone.

## Transaction running-balance display — `balance_eur` vs `balance_currency` (do not confuse)

Each `Transaction` row carries two running-balance columns computed at create/update time:
- `balance_eur` — a naive cumulative sum, `prev_balance_eur + total_amount_eur`, scoped per
  `(portfolio_id, account_id)` **across all currencies mixed together**. This is *not* a
  reliable "EUR cash on hand" figure once an account trades both EUR assets and a foreign
  currency (JPYEUR=X): buying/selling the forex position also feeds into this same additive
  chain, so treating it as a checkbook balance is misleading.
- `balance_currency` — the same running sum but scoped per `(portfolio_id, account_id,
  currency)`, i.e. one chain per native currency (e.g. a pure JPY ledger for JPYEUR=X trades).

**Critical: the frontend does NOT always display `balance_eur`.** In
`pages/transactions/transactionsTable.utils.ts` (`balanceEurCell`), the "Contrevaleur solde EUR"
column shows, on a day's closing row only (see below):
```
tx.currency !== 'EUR' && tx.balance_currency != null
  ? formatEUR(tx.balance_currency * tx.exchange_rate)   // non-EUR rows
  : formatEUR(tx.balance_eur)                            // EUR rows ("—" when null)
```
So for any non-EUR-currency transaction (JPYEUR=X, etc.), the displayed value is
`balance_currency × exchange_rate` — the raw `balance_eur` column is computed and stored but
**never shown on screen** for those rows. Do not use `balance_eur` to judge correctness on a
non-EUR row; recompute `balance_currency × exchange_rate` instead.

**Also critical: only one row per day is ever displayed.** `endOfDayCurrencyIds` in
`pages/transactions/transactionsTable.utils.ts` shows a balance only on the transaction with the **highest id** for a
given `(account, date, currency)` group (the day's closing state; balances chain per account, so
with no account filter two accounts' same-day EUR rows each keep their own closing row). Every
other row of the group shows "—" whatever its own `balance_eur`/`balance_currency` hold. A raw-data "chain consistency" check
(`balance == prev + amount`) will flag many rows that are never rendered at all.

**Forex-position rows (a `XXXEUR=X` ticker, not a fee) move no wallet**
(`cash_service._moves_no_cash`): a forex buy/sell tracks a *currency conversion*, whose EUR side
is the separate, manually-entered LIQUIDITE.EURO row. A fee sharing that ticker still moves cash
(a real cost). Adding every row's `total_amount_eur` to the cash balance once made a broker
mixing EUR activity with a forex position diverge from its real EUR cash.

**A stored balance is a running total shaped by years of deleted and edited transactions; it
cannot be rebuilt from today's transactions.** No single SQL formula reconstructs the true EUR
cash across brokers: `SUM(total_amount_eur) WHERE currency='EUR'` matched one broker's real
balance and missed another's, because brokers settle currency activity differently in ways the
data model doesn't capture. So:
- **when a "wrong balance" is reported, verify the number against the user's brokerage app or
  statement before proposing any fix**, formula included;
- correct a wrong wallet with a one-time, targeted `UPDATE account_cash_balances SET balance =
  <verified value>` on that one `(portfolio_id, broker_id, currency)` row, never a formula or a
  bulk rewrite (CLAUDE.md's production-database rule: only after the user confirms the value);
- a bulk correction of historical `balance_eur`/`balance_currency` is only safe on a 100% EUR
  account with no forex activity. Some accounts mixing EUR and a foreign currency keep
  uncorrected transaction-level running balances from an old bug (lookups filtered by
  `account_id` without `portfolio_id`, fixed: `git log --grep 'scope balance_eur'`); don't
  bulk-fix them without re-deriving the exact formula first.

**A linked fee shifts later rows' running balances like any other row**
(`create_fee_transaction`, through `insert_row`), and `propagate_balance_eur_delta` keeps an EUR
row's `balance_currency` equal to its `balance_eur` (`git log --grep 'propagate fee delta'`).

**An edit reconciles the wallets once, after both branches**
(`transaction_update_steps.move_wallet_after_update`), so editing date and amount together keeps
the amount's cash impact.

**A running balance starts from zero only when its chain has no earlier row at all** (issue
#209, `transaction_balances._prev_balance`): a new account's first row, or a backfill dated
before its first row.
When earlier rows exist but none carries a balance (legacy history), the row stays NULL ("—")
rather than restarting from zero. Attributions are never part of a chain, and the
`balance_currency` chain only counts rows whose money moved in that currency.

**Every new row goes through `transaction_balances.insert_row`** (`enter_running_balances`, then
its wallet), a trade, each of its fractional executions and each linked fee alike: it sets the
row's balances and shifts every later row's by its amount, even when the row itself has nothing
to build its own balance on (a backdated non-EUR row with no balance of its own still shifts its
currency chain; every execution of a multi-execution order shifts it, not only the first).

**A shift never touches the row it starts from** (`propagate_balance_eur_delta` and
`propagate_balance_currency_delta` both exclude `after_id`): a row whose date moved later sits
after its own old position, so undoing that position must not change its own stored balance.

**Edits and deletes keep both chains in line** (issue #213):
`transaction_update_steps.sync_currency_chain` moves a non-EUR row's amount through its currency
chain on edit, the counterpart of the `balance_eur` logic, and `transaction_balances.remove_row`
takes a deleted row (and its fees and fractional executions) out of both chains. An edit that changes nothing affecting a chain never rewrites a stored balance.
`propagate_balance_eur_delta` sets an EUR row's `balance_currency` to its `balance_eur`, so a
backdated row realigns legacy EUR rows whose two columns disagreed.

