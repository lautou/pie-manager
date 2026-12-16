# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Running balances kept in line when a row is edited or deleted (issue #213).

After an edit or a delete, every later row's balance_eur and balance_currency must match
what creating the remaining rows in order would have produced. The balance_currency chain
of a non-EUR row used to be left alone on edit, and a delete shifted no chain at all.
"""
import pytest

from tests.test_transactions_running_balance_start import _account, _balances, _body, _post, _rows


async def _put(client, tx_id, body):
    r = await client.put(f"/api/transactions/{tx_id}", json=body)
    assert r.status_code == 200, r.text
    return r.json()


async def _usd_pair(client, db_session):
    """A fresh USD account with 1000 USD on 2026-03-01 and 100 USD on 2026-03-05."""
    pid, aid = await _account(db_session, id(db_session))
    first = await _post(client, _body(pid, aid, "LIQUIDITE.USD", 1000, 1, d="2026-03-01"))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 100, 1, d="2026-03-05"))
    return pid, aid, first


# ── Edit ──────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_amount_edit_of_a_usd_row_shifts_its_usd_chain(client, db_session):
    pid, aid, first = await _usd_pair(client, db_session)
    await _put(client, first["id"], {"quantity": 900})
    assert _balances(await _rows(db_session, aid)) == [(810, 900), (900, 1000)]


@pytest.mark.asyncio
async def test_moving_a_usd_row_later_rebuilds_its_usd_balance(client, db_session):
    pid, aid, first = await _usd_pair(client, db_session)
    await _put(client, first["id"], {"date": "2026-03-10"})
    assert _balances(await _rows(db_session, aid)) == [(90, 100), (990, 1100)]


@pytest.mark.asyncio
async def test_moving_a_usd_row_earlier_shifts_the_rows_it_now_precedes(client, db_session):
    pid, aid, first = await _usd_pair(client, db_session)
    last = (await _rows(db_session, aid))[-1]
    await _put(client, last.id, {"date": "2026-02-01"})
    assert _balances(await _rows(db_session, aid)) == [(90, 100), (990, 1100)]


@pytest.mark.asyncio
async def test_an_edit_changing_nothing_rewrites_no_usd_balance(client, db_session):
    """The form resends every field: a stored balance that doesn't match a recomputation
    (shaped by older history) must survive an edit that changes nothing."""
    pid, aid, first = await _usd_pair(client, db_session)
    rows = await _rows(db_session, aid)
    rows[0].balance_currency = 1234.56
    await db_session.flush()
    await _put(client, first["id"], {"quantity": 1000, "unit_price": 1, "date": "2026-03-01"})
    assert [row.balance_currency for row in await _rows(db_session, aid)] == [1234.56, 1100]


@pytest.mark.asyncio
async def test_changing_a_row_from_usd_to_eur_leaves_the_usd_chain(client, db_session):
    pid, aid = await _account(db_session, id(db_session), currency="EUR", cash_currencies=["USD"])
    usd = await _post(client, _body(pid, aid, "LIQUIDITE.USD", 1000, 1, d="2026-03-01"))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 100, 1, d="2026-03-05"))
    edited = await _put(client, usd["id"], {"ticker": "LIQUIDITE.EURO", "currency": "EUR", "exchange_rate": 1})
    assert edited["balance_currency"] == edited["balance_eur"]
    assert (await _rows(db_session, aid))[-1].balance_currency == 100


@pytest.mark.asyncio
async def test_changing_a_row_from_eur_to_usd_joins_the_usd_chain(client, db_session):
    pid, aid = await _account(db_session, id(db_session), currency="EUR", cash_currencies=["USD"])
    eur = await _post(client, _body(pid, aid, "LIQUIDITE.EURO", 500, 1, d="2026-03-01", currency="EUR"))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 100, 1, d="2026-03-05"))
    edited = await _put(client, eur["id"], {"ticker": "LIQUIDITE.USD", "currency": "USD", "exchange_rate": 0.9})
    assert edited["balance_currency"] == 500
    assert (await _rows(db_session, aid))[-1].balance_currency == 600


@pytest.mark.asyncio
async def test_a_usd_row_leaving_the_usd_chain_loses_its_usd_balance(client, db_session):
    """Turning a USD purchase into a share grant takes it out of every chain."""
    pid, aid = await _account(db_session, id(db_session))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 1000, 1, d="2026-03-01"))
    buy = await _post(client, _body(pid, aid, "STKU.START", -2, 100, d="2026-03-02", operation="Achat"))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 100, 1, d="2026-03-05"))
    edited = await _put(client, buy["id"], {"operation": "Attribution"})
    assert edited["balance_currency"] is None
    assert (await _rows(db_session, aid))[-1].balance_currency == 1100


# ── Delete ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_deleting_earlier_rows_shifts_both_chains_back(client, db_session):
    pid, aid = await _account(db_session, id(db_session), currency="EUR", cash_currencies=["USD"])
    eur = await _post(client, _body(pid, aid, "LIQUIDITE.EURO", 1000, 1, d="2026-03-01", currency="EUR"))
    await _post(client, _body(pid, aid, "LIQUIDITE.EURO", 100, 1, d="2026-03-05", currency="EUR"))
    usd = await _post(client, _body(pid, aid, "LIQUIDITE.USD", 500, 1, d="2026-03-01"))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 50, 1, d="2026-03-05"))
    for tx in (eur, usd):
        assert (await client.delete(f"/api/transactions/{tx['id']}")).status_code == 204
    assert _balances(await _rows(db_session, aid)) == [(100, 100), (145, 50)]


@pytest.mark.asyncio
async def test_deleting_a_trade_takes_its_fees_and_executions_out_of_the_chains(client, db_session):
    pid, aid = await _account(db_session, id(db_session))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 1000, 1, d="2026-03-01"))
    buy = await _post(client, _body(pid, aid, "STKU.START", -2, 100, d="2026-03-02", operation="Achat",
                                    fees=[{"ticker": "FRAIS.COURTAGE.USD", "amount": 1}],
                                    additional_executions=[{"date": "2026-03-03", "quantity": -1, "unit_price": 101,
                                                            "exchange_rate": 0.9}]))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 100, 1, d="2026-03-05"))
    assert (await client.delete(f"/api/transactions/{buy['id']}")).status_code == 204
    assert _balances(await _rows(db_session, aid)) == [(900, 1000), (990, 1100)]


@pytest.mark.asyncio
async def test_deleting_a_share_grant_shifts_no_chain(client, db_session):
    pid, aid = await _account(db_session, id(db_session))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 1000, 1, d="2026-03-01"))
    grant = await _post(client, _body(pid, aid, "STKU.START", -3, 50, d="2026-03-02", operation="Attribution"))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 100, 1, d="2026-03-05"))
    assert (await client.delete(f"/api/transactions/{grant['id']}")).status_code == 204
    assert _balances(await _rows(db_session, aid)) == [(900, 1000), (990, 1100)]
