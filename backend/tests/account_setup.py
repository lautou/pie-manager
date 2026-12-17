# SPDX-License-Identifier: AGPL-3.0-or-later
"""
One-account setup shared by the transaction running-balance and cash-wallet test files
(test_transactions_cash_balance_wallet.py, test_transactions_balance_eur_*.py,
test_transactions_balance_currency_create.py, test_transactions_balance_update.py).
"""
from app.models.portfolio_account import PortfolioAccount
from tests.factories import add_broker_account, add_portfolio


async def add_account(
    db,
    portfolio_name: str,
    broker_name: str,
    currency: str = "EUR",
    *,
    eur_balance: float | None = None,
) -> tuple[int, int, PortfolioAccount]:
    """A portfolio, a broker and its account (PortfolioAccount) in that portfolio.

    `eur_balance` seeds the account's EUR wallet (no wallet row when omitted). Returns
    `(portfolio_id, broker_id, account)`."""
    portfolio = await add_portfolio(db, portfolio_name)
    wallets = None if eur_balance is None else {"EUR": eur_balance}
    broker = await add_broker_account(db, portfolio.id, broker_name, currency, wallets=wallets)
    account = await db.get(PortfolioAccount, (portfolio.id, broker.id))
    return portfolio.id, broker.id, account
