# SPDX-License-Identifier: AGPL-3.0-or-later
"""Unit tests of app/tasks/series_store.py's store_fetched_series."""
from datetime import date
from unittest.mock import AsyncMock, patch

import pytest

from app.tasks.series_store import store_fetched_series

P1 = [(date(2024, 1, 2), 10.0)]
P2 = [(date(2024, 1, 2), 20.0)]


async def test_two_series_sharing_a_ticker_are_both_stored():
    """Results are paired with their series by position: a ticker -> series map used to keep
    only the last series of a shared ticker, so the first was never written."""
    db = AsyncMock()
    tickers_by_series = {"aa_bond": "SHARED", "bb_bond": "SHARED", "oil": "CL=F"}
    results = [("SHARED", P1, None), ("SHARED", P2, None), ("CL=F", None, "HTTP 500")]
    with patch("app.tasks.series_store.replace_series_prices", new_callable=AsyncMock) as replace:
        succeeded, failed = await store_fetched_series(db, tickers_by_series, results)
    assert [c.args[1:] for c in replace.call_args_list] == [("aa_bond", P1), ("bb_bond", P2)]
    assert succeeded == ["aa_bond", "bb_bond"]
    assert failed == ["oil(CL=F):HTTP 500"]
    db.commit.assert_awaited_once()


async def test_a_result_count_mismatch_is_an_error():
    with pytest.raises(ValueError):
        await store_fetched_series(AsyncMock(), {"a": "X", "b": "Y"}, [("X", P1, None)])
