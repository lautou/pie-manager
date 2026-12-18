# SPDX-License-Identifier: AGPL-3.0-or-later
"""Shared mocks for the background-task tests that fetch over HTTP and write through their own
engine and session (test_*_task.py, test_price_sync.py)."""
from unittest.mock import AsyncMock, MagicMock


def make_db_mocks():
    """Return (mock_engine, session_factory, mock_db) ready for async-with use."""
    mock_db = AsyncMock()
    mock_db.execute = AsyncMock()
    mock_db.commit = AsyncMock()

    session_instance = AsyncMock()
    session_instance.__aenter__ = AsyncMock(return_value=mock_db)
    session_instance.__aexit__ = AsyncMock(return_value=False)

    session_factory = MagicMock(return_value=session_instance)

    mock_eng = MagicMock()
    mock_eng.dispose = AsyncMock()

    return mock_eng, session_factory, mock_db


def make_httpx_mock():
    """Return a mock for httpx module that exposes AsyncClient as a no-op context manager."""
    mock_client_obj = AsyncMock()
    mock_httpx = MagicMock()
    mock_httpx.AsyncClient.return_value.__aenter__ = AsyncMock(return_value=mock_client_obj)
    mock_httpx.AsyncClient.return_value.__aexit__ = AsyncMock(return_value=False)
    return mock_httpx, mock_client_obj


def yahoo_no_data_payload():
    """Body Yahoo's quoteSummary endpoint returns for a ticker it has no data for."""
    return {"quoteSummary": {"result": [], "error": {"code": "Not Found"}}}
