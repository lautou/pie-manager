# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Capital gains service using the WACOP (Weighted Average Cost Of Purchase) method
(known as CUMP in France — Coût Unitaire Moyen Pondéré).

Business rules:
- CUMP is computed per (portfolio_id, ticker) pair.
- Standard assets (Actif): BUY = qty < 0 / SELL = qty > 0.
- Cash forex (JPYEUR=X etc.): sign is INVERTED — qty > 0 = holding position
  (buying JPY), qty < 0 = reducing position (selling JPY). Detected by
  instrument_type='Cash' AND ticker does NOT start with 'LIQUIDITE.'.
- LIQUIDITE.* tickers (LIQUIDITE.EURO, LIQUIDITE.USD, …) are pure cash-account
  entries — not financial instruments — and are excluded entirely.
- CUMP resets to 0 when position reaches 0 (full sell or below tolerance).
- Realized PV per sell = total_amount_eur (exact proceeds) - cump_at_sell × qty_sold,
  minus the linked disposal fee when `force_include_fees=True` (fiscal callers
  only — see `compute_capital_gains`'s own docstring). Proceeds intentionally
  come from total_amount_eur, not unit_price_eur × qty_sold: unit_price_eur is
  stored rounded to 2 decimals while real broker execution prices can carry
  3+ decimals, and that rounding error is amplified by quantity on large sales.
- Cumulative realized PV is tracked across cycles (never resets).
- Transactions of type 'Frais' and 'Revenu' are ignored, except as a linked-fee
  cost/deduction folded into their parent Achat/Vente (see `_fees_by_parent`).
- Products with instrument_type='Or physique' (OR.PHYSIQUE) are excluded.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import select, func as sa_func
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.product import Product
from app.models.transaction import Transaction

# Floating-point tolerance: positions below this are treated as zero.
_QTY_EPSILON = 0.001


@dataclass
class CapitalGainsEvent:
    """A single realized gain/loss event (one sell transaction)."""
    date: date
    ticker: str
    product_name: str
    qty_sold: float
    cump_at_sell: float
    sell_price_eur: float
    realized_pv: float
    account_id: int
    sell_price: float       # execution price in the transaction's own currency
    sell_currency: str


@dataclass
class TickerCapitalGains:
    """Aggregated capital gains data for a single (portfolio, ticker) pair."""
    ticker: str
    product_name: str
    cump: float                 # Current CUMP (0.0 if no position held)
    qty_held: float             # Current quantity held (units)
    cost_basis_eur: float       # cump × qty_held
    current_value_eur: float    # Filled by the endpoint (0.0 here)
    unrealized_pv: float        # current_value_eur - cost_basis_eur (filled by endpoint)
    realized_pv_total: float    # Cumulative realized PV across all cycles
    events: list[CapitalGainsEvent] = field(default_factory=list)


@dataclass
class PortfolioCapitalGains:
    """Full capital gains report for a portfolio (optionally filtered by account)."""
    portfolio_id: int
    tickers: list[TickerCapitalGains]
    total_unrealized_pv: float  # Sum over tickers (filled by endpoint)
    total_realized_pv: float    # Sum of all realized PV events
    total_pv: float             # total_unrealized_pv + total_realized_pv (filled by endpoint)


@dataclass
class _CapitalGainsInputs:
    """Everything the CUMP computation reads, loaded once per portfolio for every account."""
    product_map: dict[str, Product]
    transactions: list[Transaction]          # chronological, every account
    fees: list[tuple[int, int, float]]       # (parent transaction id, fee account id, |EUR amount|)
    fees_in_cump_accounts: set[int]          # accounts whose include_fees_in_cump is set


async def _load_capital_gains_inputs(db: AsyncSession, portfolio_id: int) -> _CapitalGainsInputs:
    from app.models.broker import Broker
    from app.models.portfolio_account import PortfolioAccount

    products_result = await db.execute(select(Product))
    product_map = {p.ticker: p for p in products_result.scalars().all()}

    acct_result = await db.execute(
        select(Broker.id)
        .join(PortfolioAccount, PortfolioAccount.broker_id == Broker.id)
        .where(PortfolioAccount.portfolio_id == portfolio_id, Broker.include_fees_in_cump.is_(True))
    )
    fees_in_cump_accounts = {row[0] for row in acct_result.all()}

    tx_result = await db.execute(
        select(Transaction)
        .where(Transaction.portfolio_id == portfolio_id)
        .order_by(Transaction.date.asc(), Transaction.id.asc())
    )
    transactions = list(tx_result.scalars().all())

    # Linked fees (brokerage + TTF) per parent transaction and fee account
    fee_rows = await db.execute(
        select(
            Transaction.linked_transaction_id,
            Transaction.account_id,
            sa_func.sum(sa_func.abs(Transaction.total_amount_eur)),
        )
        .where(
            Transaction.portfolio_id == portfolio_id,
            Transaction.type == "Frais",
            Transaction.linked_transaction_id.isnot(None),
        )
        .group_by(Transaction.linked_transaction_id, Transaction.account_id)
    )
    fees = [(r[0], r[1], float(r[2])) for r in fee_rows.all()]
    return _CapitalGainsInputs(product_map, transactions, fees, fees_in_cump_accounts)


async def compute_capital_gains(
    db: AsyncSession,
    portfolio_id: int,
    account_id: int | None = None,
    force_include_fees: bool = False,
) -> PortfolioCapitalGains:
    """
    Compute CUMP-based capital gains for all eligible tickers in the portfolio.

    Args:
        db: Async SQLAlchemy session.
        portfolio_id: Portfolio to analyse.
        account_id: If provided, restrict to transactions on that account only.
        force_include_fees: For fiscal/tax-declaration callers only (see
            `app.api.routers.fiscal`) — always fold acquisition fees into CUMP and
            always deduct disposal fees from realized PV, regardless of each
            broker's own `include_fees_in_cump` setting. Degiro's own documentation
            confirms this asymmetry: their live "PRU"/unrealized P&L deliberately
            excludes brokerage fees/TTF (what `include_fees_in_cump=False` mirrors
            for the main capital-gains page), but their realized P&L always
            includes them — a real 2025 Degiro annual report reconciled exactly
            with this app's numbers only once both fee corrections were applied
            unconditionally. Must default to False so `app.api.routers.pv`'s
            existing capital-gains page behavior is completely unaffected.

    Returns:
        PortfolioCapitalGains with current_value_eur=0.0 and unrealized_pv=0.0
        for each ticker (the endpoint is responsible for filling those fields from
        live prices).
    """
    return _compute_capital_gains(
        portfolio_id, await _load_capital_gains_inputs(db, portfolio_id), account_id, force_include_fees,
    )


async def compute_capital_gains_by_account(
    db: AsyncSession,
    portfolio_id: int,
    account_ids: list["AccountScope"],
    force_include_fees: bool = False,
) -> dict:
    """compute_capital_gains for several account scopes (see AccountScope), from a single
    load of the portfolio's products, transactions and fees: {scope: PortfolioCapitalGains}."""
    inputs = await _load_capital_gains_inputs(db, portfolio_id)
    return {aid: _compute_capital_gains(portfolio_id, inputs, aid, force_include_fees) for aid in account_ids}


@dataclass
class _TickerCumpState:
    """Running CUMP state of one ticker while replaying its transactions."""
    cump: float = 0.0
    qty_held: float = 0.0
    realized_pv: float = 0.0
    events: list[CapitalGainsEvent] = field(default_factory=list)


# Which accounts a CUMP replay covers: None = the whole portfolio, an id = that account, a
# frozenset of ids = those accounts replayed together (the tax page's CTO accounts: French tax
# computes one weighted average price over every securities account but the PEA).
AccountScope = int | frozenset[int] | None


def _in_scope(account_id: int, scope: AccountScope) -> bool:
    if scope is None:
        return True
    if isinstance(scope, frozenset):
        return account_id in scope
    return account_id == scope


def _fees_by_parent(
    inputs: _CapitalGainsInputs, account_id: AccountScope, force_include_fees: bool,
) -> dict[int, float]:
    """Linked fees per parent transaction id. They count only for accounts where
    include_fees_in_cump = True, unless force_include_fees (fiscal callers), and only the
    fees booked on the account analysed."""
    fees_by_parent: dict[int, float] = {}
    for parent_id, fee_account, amount in inputs.fees:
        if not _in_scope(fee_account, account_id):
            continue
        if not force_include_fees and fee_account not in inputs.fees_in_cump_accounts:
            continue
        fees_by_parent[parent_id] = fees_by_parent.get(parent_id, 0.0) + amount
    return fees_by_parent


def _affects_cump(tx: Transaction, product: Product | None) -> bool:
    """Whether a transaction moves a ticker's CUMP at all."""
    # Skip fee/dividend transactions — they don't affect CUMP
    if tx.type in ("Frais", "Revenu"):
        return False

    # Skip Or physique products (OR.PHYSIQUE) — special total-value pricing
    if product is not None and product.instrument_type == "Or physique":
        return False

    # Skip LIQUIDITE.* tickers — pure cash-account entries (deposits /
    # withdrawals), not financial instruments with capital gains.
    # Covers LIQUIDITE.EURO, LIQUIDITE.USD, LIQUIDITE.JPY, etc.
    if tx.ticker.startswith("LIQUIDITE."):
        return False
    return True


def _apply_buy(state: _TickerCumpState, tx: Transaction, fees_by_parent: dict[int, float]) -> None:
    # Include linked Frais (courtage + TTF) in the cost basis
    cost = abs(tx.total_amount_eur) + fees_by_parent.get(tx.id, 0.0)
    qty_bought = abs(tx.quantity)
    new_qty = state.qty_held + qty_bought
    if new_qty > 0:  # pragma: no branch
        state.cump = (state.cump * state.qty_held + cost) / new_qty
    state.qty_held = new_qty


def _apply_sell(
    state: _TickerCumpState,
    tx: Transaction,
    product: Product | None,
    fees_by_parent: dict[int, float],
    force_include_fees: bool,
) -> None:
    # Proceeds come from total_amount_eur (exact), not unit_price_eur * qty:
    # unit_price_eur is stored rounded to 2 decimals while the real broker
    # execution price can have 3+ decimals — on a large-quantity sale this
    # rounding, multiplied by quantity, produces a real, non-negligible
    # error (e.g. 0.75€ off on a 250-unit sale). See
    # `.claude/rules/capital-gains.md`.
    qty_sold = abs(tx.quantity)
    proceeds = abs(tx.total_amount_eur)
    pv = proceeds - state.cump * qty_sold
    if force_include_fees:
        pv -= fees_by_parent.get(tx.id, 0.0)
    state.realized_pv += pv

    state.events.append(
        CapitalGainsEvent(
            date=tx.date,
            ticker=tx.ticker,
            product_name=product.name if product else tx.ticker,
            qty_sold=qty_sold,
            cump_at_sell=state.cump,
            sell_price_eur=tx.unit_price_eur,
            realized_pv=pv,
            account_id=tx.account_id,
            sell_price=tx.unit_price,
            sell_currency=tx.currency,
        )
    )
    state.qty_held -= qty_sold
    if state.qty_held <= _QTY_EPSILON:
        state.qty_held = 0.0
        state.cump = 0.0  # Full position closed → reset CUMP


def _replay_cump(
    transactions: list[Transaction],
    product_map: dict[str, Product],
    fees_by_parent: dict[int, float],
    force_include_fees: bool,
) -> dict[str, _TickerCumpState]:
    """The CUMP algorithm per ticker: replays the transactions chronologically, keyed by
    ticker in first-encounter order."""
    states: dict[str, _TickerCumpState] = {}
    for tx in transactions:
        product = product_map.get(tx.ticker)
        if not _affects_cump(tx, product):
            continue

        # Determine sign convention.
        # Cash forex products (JPYEUR=X, USDEUR=X …) hold qty > 0 = position.
        # Their BUY/SELL is the opposite of standard assets.
        is_cash_forex = (product is not None and product.instrument_type == "Cash")
        is_buy  = (tx.quantity > 0) if is_cash_forex else (tx.quantity < 0)
        is_sell = (tx.quantity < 0) if is_cash_forex else (tx.quantity > 0)

        # Initialise state for first encounter
        state = states.setdefault(tx.ticker, _TickerCumpState())
        if is_buy:
            _apply_buy(state, tx, fees_by_parent)
        elif is_sell:
            _apply_sell(state, tx, product, fees_by_parent, force_include_fees)
    return states


def _compute_capital_gains(
    portfolio_id: int,
    inputs: _CapitalGainsInputs,
    account_id: AccountScope,
    force_include_fees: bool,
) -> PortfolioCapitalGains:
    """The CUMP computation over pre-loaded inputs (see compute_capital_gains)."""
    product_map = inputs.product_map
    transactions = [tx for tx in inputs.transactions if _in_scope(tx.account_id, account_id)]
    fees_by_parent = _fees_by_parent(inputs, account_id, force_include_fees)
    states = _replay_cump(transactions, product_map, fees_by_parent, force_include_fees)

    # ── Result objects ────────────────────────────────────────────────────────
    ticker_results: list[TickerCapitalGains] = []
    total_realized_pv = 0.0

    for ticker, state in states.items():
        total_realized_pv += state.realized_pv
        cost_basis_eur = state.cump * state.qty_held

        product = product_map.get(ticker)
        product_name = product.name if product else ticker

        ticker_results.append(
            TickerCapitalGains(
                ticker=ticker,
                product_name=product_name,
                cump=round(state.cump, 6),
                qty_held=round(state.qty_held, 6),
                cost_basis_eur=round(cost_basis_eur, 2),
                current_value_eur=0.0,   # filled by endpoint
                unrealized_pv=0.0,       # filled by endpoint
                realized_pv_total=round(state.realized_pv, 2),
                events=state.events,
            )
        )

    # Sort by ticker for deterministic output
    ticker_results.sort(key=lambda t: t.ticker)

    return PortfolioCapitalGains(
        portfolio_id=portfolio_id,
        tickers=ticker_results,
        total_unrealized_pv=0.0,   # filled by endpoint
        total_realized_pv=round(total_realized_pv, 2),
        total_pv=0.0,              # filled by endpoint
    )


async def build_capital_gains_report(
    db: AsyncSession, portfolio_id: int, account_id: int | None = None,
) -> dict:
    """The capital gains page (`GET /api/pv/`): realized PV from the full history, plus each
    open position valued at its latest price (current value and unrealized PV)."""
    from app.services.price_service import get_latest_prices, get_spot_rates, to_eur, r2

    result = await compute_capital_gains(db, portfolio_id, account_id)

    open_tickers = [t.ticker for t in result.tickers if t.qty_held > 0]
    prices = await get_latest_prices(db, open_tickers) if open_tickers else {}
    spot_rates = await get_spot_rates(db) if open_tickers else {}

    total_unrealized_pv = 0.0
    tickers_out: list[dict] = []
    for t in result.tickers:
        current_value_eur = 0.0
        if t.qty_held > 0 and t.ticker in prices:
            native_price, currency = prices[t.ticker]
            current_value_eur = r2(t.qty_held * to_eur(native_price, currency, spot_rates))

        unrealized_pv = r2(current_value_eur - t.cost_basis_eur) if t.qty_held > 0 else 0.0
        total_unrealized_pv += unrealized_pv
        tickers_out.append({
            "ticker": t.ticker,
            "product_name": t.product_name,
            "cump": t.cump,
            "qty_held": t.qty_held,
            "cost_basis_eur": t.cost_basis_eur,
            "current_value_eur": current_value_eur,
            "unrealized_pv": unrealized_pv,
            "realized_pv_total": t.realized_pv_total,
            "events": [
                {
                    "date": e.date,
                    "ticker": e.ticker,
                    "product_name": e.product_name,
                    "qty_sold": e.qty_sold,
                    "cump_at_sell": e.cump_at_sell,
                    "sell_price_eur": e.sell_price_eur,
                    "realized_pv": e.realized_pv,
                    "account_id": e.account_id,
                }
                for e in t.events
            ],
        })

    return {
        "portfolio_id": portfolio_id,
        "tickers": tickers_out,
        "total_unrealized_pv": r2(total_unrealized_pv),
        "total_realized_pv": result.total_realized_pv,
        "total_pv": r2(total_unrealized_pv + result.total_realized_pv),
    }
