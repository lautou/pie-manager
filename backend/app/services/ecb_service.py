# SPDX-License-Identifier: AGPL-3.0-or-later
"""European Central Bank reference rates, for the transaction form's "ECB rate" button.

The rate a transaction records is the broker's contractual one: the button only proposes the
ECB reference rate of the transaction's date when the user asks for it, for a broker
statement that shows no rate. Only the currency and the date leave the app.

ECB rates are quoted as units of the currency per EUR (1 EUR = 1.18 USD); a transaction's
exchange_rate is EUR per unit of its currency, hence the inversion. The ECB publishes no rate
on weekends and TARGET holidays: `lastNObservations=1` with `endPeriod` returns the last
business day's rate on or before the date.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date

import httpx

ECB_URL = "https://data-api.ecb.europa.eu/service/data/EXR/D.{currency}.EUR.SP00.A"
_TIMEOUT_S = 10.0
# Significant digits kept from the inverted rate: the ECB publishes 5-6, and a fixed number of
# decimals would lose precision on small rates (1 JPY ≈ 0.00575 EUR)
_RATE_SIGNIFICANT_DIGITS = 6


class EcbRateNotFound(Exception):
    """The ECB publishes no reference rate for this currency (on or before the date)."""


class EcbUnavailable(Exception):
    """The ECB service couldn't be reached or answered unexpectedly."""


@dataclass
class EcbRate:
    rate: float       # EUR per unit of the currency, as a transaction's exchange_rate
    ecb_value: float  # the published value: units of the currency per EUR
    ecb_date: date    # the business day the value was published for


async def fetch_ecb_rate(currency: str, on_date: date) -> EcbRate:
    params = {"endPeriod": on_date.isoformat(), "lastNObservations": "1", "format": "jsondata"}
    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT_S) as client:
            response = await client.get(ECB_URL.format(currency=currency), params=params)
    except httpx.HTTPError as exc:
        # Some httpx errors (a read timeout, for one) carry no message: name the error instead,
        # so the user never sees "ECB rate unavailable: " with nothing after it.
        raise EcbUnavailable(str(exc) or type(exc).__name__) from exc
    if response.status_code == 404:
        raise EcbRateNotFound(currency)
    if response.status_code != 200:
        raise EcbUnavailable(f"HTTP {response.status_code}")
    try:
        data = response.json()
        series = next(iter(data["dataSets"][0]["series"].values()))
        value = float(next(iter(series["observations"].values()))[0])
        published = date.fromisoformat(data["structure"]["dimensions"]["observation"][0]["values"][0]["id"])
    except (ValueError, KeyError, IndexError, StopIteration, TypeError) as exc:
        raise EcbUnavailable(f"unexpected response: {exc}") from exc
    rate = float(f"{1 / value:.{_RATE_SIGNIFICANT_DIGITS}g}")
    return EcbRate(rate=rate, ecb_value=value, ecb_date=published)
