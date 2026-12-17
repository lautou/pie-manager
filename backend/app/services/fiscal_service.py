# SPDX-License-Identifier: AGPL-3.0-or-later
"""Current-year realized PV for the tax return (CTO accounts only), the loss-harvesting
candidates (held CTO positions sitting at an unrealized loss right now), and the CRUD of the
carry-forward losses (moins-values reportables) behind the fiscal router.

Forex positions (any XXXEUR=X ticker, see cash_service.is_forex_ticker) are excluded:
movable property, a different tax regime.
"""
from __future__ import annotations

from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.broker import Broker
from app.models.fiscal import FiscalCarryForward
from app.models.portfolio_account import PortfolioAccount
from app.services.cash_service import is_forex_ticker
from app.services.price_service import get_latest_price_rows, get_spot_rates, to_eur, r2
from app.services.pv_service import PortfolioCapitalGains, compute_capital_gains_by_account


# ── Carry-forward losses (moins-values reportables) ───────────────────────────


async def list_carry_forwards(db: AsyncSession, portfolio_id: int) -> list[FiscalCarryForward]:
    """A portfolio's carry-forward entries, most recent tax year first."""
    result = await db.execute(
        select(FiscalCarryForward)
        .where(FiscalCarryForward.portfolio_id == portfolio_id)
        .order_by(FiscalCarryForward.tax_year.desc())
    )
    return list(result.scalars().all())


async def get_carry_forward(db: AsyncSession, entry_id: int) -> FiscalCarryForward | None:
    return await db.get(FiscalCarryForward, entry_id)


def create_carry_forward(
    db: AsyncSession, portfolio_id: int, tax_year: int, amount_eur: float,
) -> FiscalCarryForward:
    """Add an entry without flushing: the one-entry-per-portfolio-and-year constraint fires at
    the caller's commit, where the router turns its IntegrityError into a 400."""
    entry = FiscalCarryForward(portfolio_id=portfolio_id, tax_year=tax_year, amount_eur=amount_eur)
    db.add(entry)
    return entry


def update_carry_forward(entry: FiscalCarryForward, amount_eur: float) -> None:
    entry.amount_eur = amount_eur


async def delete_carry_forward(db: AsyncSession, entry: FiscalCarryForward) -> None:
    await db.delete(entry)


# ── Current-year realized PV and loss harvesting ──────────────────────────────


async def get_loss_harvesting_candidates(
    db: AsyncSession, cto_gains: dict[int, PortfolioCapitalGains],
) -> list[dict]:
    """Currently-held CTO positions (excl. forex) sitting at an unrealized loss right now:
    candidates the user could sell before year-end to realize more offsetting losses.

    One row per (account, ticker), deliberately NOT merged across accounts even when the same
    ticker is held on two CTO brokers: a sell-to-harvest executes on one specific broker,
    whose own commission must stay attributable to that account.
    """
    per_account: list[dict] = []
    all_tickers: set[str] = set()
    for cto_id, cto_pv in cto_gains.items():
        for t in cto_pv.tickers:
            if is_forex_ticker(t.ticker) or t.qty_held <= 0:
                continue
            per_account.append({
                "account_id": cto_id,
                "ticker": t.ticker,
                "product_name": t.product_name,
                "qty_held": t.qty_held,
                "cost_basis_eur": t.cost_basis_eur,
            })
            all_tickers.add(t.ticker)

    if not per_account:
        return []

    price_rows = await get_latest_price_rows(db, list(all_tickers))
    spot_rates = await get_spot_rates(db)

    candidates: list[dict] = []
    for entry in per_account:
        price_row = price_rows.get(entry["ticker"])
        if price_row is None:
            continue
        price_eur = to_eur(price_row.price, price_row.currency, spot_rates)
        current_value_eur = r2(entry["qty_held"] * price_eur)
        unrealized_pv = r2(current_value_eur - entry["cost_basis_eur"])
        if unrealized_pv < 0:
            # qty_held > 0 guaranteed by the skip above: no zero division.
            cump = entry["cost_basis_eur"] / entry["qty_held"]
            candidates.append({
                "account_id": entry["account_id"],
                "ticker": entry["ticker"],
                "product_name": entry["product_name"],
                "qty_held": round(entry["qty_held"], 6),
                "cump": round(cump, 6),
                "current_value_eur": current_value_eur,
                "unrealized_pv": unrealized_pv,
                "price": price_row.price,
                "price_currency": price_row.currency,
                "price_eur": round(price_eur, 6),
                "price_date": price_row.date,
            })

    candidates.sort(key=lambda c: c["unrealized_pv"])
    return candidates


async def compute_current_year_pv(db: AsyncSession, portfolio_id: int, year: int | None = None) -> dict:
    """Realized net PV of the tax year from CTO accounts only (excl. forex), plus the
    loss-harvesting candidates. Fees are always included (force_include_fees), see
    .claude/rules/capital-gains.md."""
    fiscal_year = year or date.today().year

    cto_result = await db.execute(
        select(Broker.id)
        .join(PortfolioAccount, PortfolioAccount.broker_id == Broker.id)
        .where(PortfolioAccount.portfolio_id == portfolio_id, Broker.is_cto.is_(True))
    )
    cto_ids = {row[0] for row in cto_result.all()}
    if not cto_ids:
        return {"year": fiscal_year, "net_realized_pv": 0.0, "details": [], "loss_harvesting_candidates": []}

    # One load for the whole portfolio's realized PV (filtered below by year and CTO account)
    # and each CTO account's own positions (loss-harvesting candidates).
    gains = await compute_capital_gains_by_account(
        db, portfolio_id, [None, *sorted(cto_ids)], force_include_fees=True,
    )
    pv_data = gains.pop(None)

    year_str = str(fiscal_year)
    details: list[dict] = []
    for ticker_data in pv_data.tickers:
        if is_forex_ticker(ticker_data.ticker):
            continue
        for ev in ticker_data.events:
            ev_year = ev.date[:4] if isinstance(ev.date, str) else str(ev.date)[:4]
            if ev_year == year_str and ev.account_id in cto_ids:
                details.append({
                    "date": str(ev.date),
                    "ticker": ev.ticker,
                    "product_name": ev.product_name,
                    "qty_sold": ev.qty_sold,
                    "realized_pv": ev.realized_pv,
                    "account_id": ev.account_id,
                    "sell_price": ev.sell_price,
                    "sell_currency": ev.sell_currency,
                    "sell_price_eur": ev.sell_price_eur,
                })

    details.sort(key=lambda d: d["date"], reverse=True)
    return {
        "year": fiscal_year,
        "net_realized_pv": round(sum(d["realized_pv"] for d in details), 2),
        "details": details,
        "loss_harvesting_candidates": await get_loss_harvesting_candidates(db, gains),
    }
