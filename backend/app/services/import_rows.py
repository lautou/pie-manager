# SPDX-License-Identifier: AGPL-3.0-or-later
"""Resolving one row of the bulk transaction import: `resolve_row` is a pure function (no DB
access) that maps one raw spreadsheet row to a fully-resolved, signed set of Transaction fields
or a list of validation errors, against the reference data loaded once per import. It is the
highest-risk piece of the import: every "Sens" value's mapping to type/operation/sign comes
from SENS_RULES (app.services.import_rules). Also holds the result types the rest of the
import passes around."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date as Date, datetime
from typing import Optional

from app.core.errors import error_detail
from app.models import Broker, Portfolio, Product
from app.services.import_rules import (
    ASSET_INSTRUMENT_TYPES, CASH_INSTRUMENT_TYPE, FLOAT_TOL, FOREX_TICKER_RE, LEGACY_FEE_COLUMNS,
    OR_PHYSIQUE_INSTRUMENT_TYPE, SENS_RULES, TICKER_KIND_LABELS, SensRule,
)


@dataclass
class ResolvedFee:
    ticker: str
    amount: float          # in the fee product's own currency, as on the broker statement
    currency: str


@dataclass
class ResolvedTransaction:
    portfolio_id: int
    account_id: int
    portfolio_name: str
    account_name: str
    date: Date
    type: str
    operation: Optional[str]
    ticker: str
    currency: str
    exchange_rate: float
    quantity: float
    unit_price: float
    # Linked fee lines: from the legacy Courtage (EUR)/TTF (EUR) columns, then from the
    # "Frais lié" rows below this one (attached by validate_import).
    fees: list[ResolvedFee] = field(default_factory=list)
    # Set on a "Frais lié" row: the row number of the transaction it is linked to.
    linked_to_row: Optional[int] = None
    # True when `fees` came from the legacy columns (mixing them with "Frais lié" rows is refused).
    has_legacy_fees: bool = False


@dataclass
class DuplicateRef:
    kind: str            # "db" | "file"
    transaction_id: Optional[int] = None
    row_number: Optional[int] = None


@dataclass
class RowResult:
    row_number: int
    status: str           # "ok" | "error" | "duplicate"
    sens: Optional[str]
    resolved: Optional[ResolvedTransaction] = None
    # Coded details ({code, message, params}, app.core.errors.error_detail): the frontend
    # translates each one under apiErrors.<code>.
    errors: list[dict] = field(default_factory=list)
    warnings: list[dict] = field(default_factory=list)
    duplicate_of: Optional[DuplicateRef] = None


@dataclass
class ImportSummary:
    total_rows: int
    ok: int
    errors: int
    duplicates: int


@dataclass
class ValidateResult:
    rows: list[RowResult]
    summary: ImportSummary


@dataclass
class ReferenceData:
    portfolios_by_name: dict[str, Portfolio]
    brokers_by_name: dict[str, list[Broker]]
    portfolio_account_pairs: set[tuple[int, int]]   # (portfolio_id, broker_id)
    products_by_ticker: dict[str, Product]


def _parse_float(value: object) -> Optional[float]:
    """Returns None for a blank cell, a float otherwise, or raises ValueError."""
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return float(value)
    return float(str(value).strip().replace(",", "."))


def _parse_date(value: object) -> Optional[Date]:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, Date):
        return value
    return Date.fromisoformat(str(value).strip())


def _expected_currency(ticker: str, product: Product) -> str:
    """A forex-position ticker (JPYEUR=X, USDEUR=X...) is held in its own 3-letter prefix
    currency, not Product.currency (stored as EUR, the reference currency) — see
    TransactionsPage.tsx's handleTickerChange and CLAUDE.md's forex-position section."""
    match = FOREX_TICKER_RE.match(ticker)
    return match.group(1) if match else product.currency


def _display(value: object) -> str:
    """Renders a raw cell value for an error message — a blank cell reads as Python None,
    which must never surface as the literal text "None" in a user-facing error. A dash, not a
    word, so it reads the same in every UI language."""
    return "—" if value is None or value == "" else str(value)


def clean_str(value: object) -> object:
    """Strips leading/trailing whitespace from a text cell — copy-pasting a broker statement
    into Excel commonly introduces stray spaces, which would otherwise fail an exact-match
    lookup (Portefeuille/Compte/Ticker/Devise) even though the entity genuinely exists.
    Non-string values (numbers, dates, None) pass through unchanged."""
    return value.strip() if isinstance(value, str) else value


def _parse_numeric_field(raw: dict, field: str, errors: list[dict]) -> Optional[float]:
    """Parses one numeric cell, appending a user-facing error (and returning None) on failure
    instead of raising — shared by every numeric column (Quantité, Prix unitaire, Taux de
    change, Courtage, TTF) so the same accept/reject wording and comma-decimal handling
    (_parse_float) applies uniformly across all five."""
    try:
        return _parse_float(raw.get(field))
    except ValueError:
        errors.append(error_detail(
            "import.invalid_number", "{field} '{value}' is not a number.", field=field, value=_display(raw.get(field)),
        ))
        return None


def _resolve_sens(raw: dict, errors: list[dict]) -> tuple[object, Optional[SensRule]]:
    """Looks up the row's Sens in SENS_RULES (None and an error when unknown)."""
    sens = clean_str(raw.get("Sens"))
    rule = SENS_RULES.get(sens) if isinstance(sens, str) else None
    if rule is None:
        errors.append(error_detail(
            "import.invalid_sens", "Invalid Sens '{sens}', allowed values: {allowed}.",
            sens=_display(sens), allowed=", ".join(SENS_RULES),
        ))
    return sens, rule


def _resolve_portfolio_and_broker(
    raw: dict, ref: ReferenceData, errors: list[dict]
) -> tuple[Optional[Portfolio], Optional[Broker]]:
    """Resolves Portefeuille and Compte by name; the broker must be attached to the portfolio."""
    portfolio_name = clean_str(raw.get("Portefeuille"))
    portfolio = ref.portfolios_by_name.get(portfolio_name) if portfolio_name else None
    if portfolio is None:
        errors.append(error_detail(
            "import.portfolio_not_found", "Portfolio '{portfolio}' not found: create it in the app first.",
            portfolio=_display(portfolio_name),
        ))

    broker_name = clean_str(raw.get("Compte"))
    brokers = ref.brokers_by_name.get(broker_name, []) if broker_name else []
    broker: Optional[Broker] = None
    if not brokers:
        errors.append(error_detail(
            "import.account_not_found", "Account '{account}' not found: create it in the app first.",
            account=_display(broker_name),
        ))
    elif len(brokers) > 1:
        errors.append(error_detail(
            "import.account_ambiguous", "Account '{account}' is ambiguous: several accounts have this name.",
            account=broker_name,
        ))
    else:
        broker = brokers[0]
        if portfolio is not None and (portfolio.id, broker.id) not in ref.portfolio_account_pairs:
            errors.append(error_detail(
                "import.account_not_in_portfolio", "Account '{account}' is not attached to portfolio '{portfolio}'.",
                account=broker_name, portfolio=portfolio_name,
            ))
            broker = None
    return portfolio, broker


def _resolve_product(
    raw: dict, ref: ReferenceData, sens: object, rule: Optional[SensRule], errors: list[dict]
) -> tuple[object, Optional[Product]]:
    """Resolves the Ticker and checks its product kind matches what the Sens expects."""
    ticker = clean_str(raw.get("Ticker"))
    product = ref.products_by_ticker.get(ticker) if ticker else None
    if product is None:
        errors.append(error_detail(
            "import.ticker_not_found", "Ticker '{ticker}' not found: create it in Products and fees first.",
            ticker=_display(ticker),
        ))

    if rule is not None and product is not None:
        kind = rule.ticker_kind
        compatible = (
            (kind == "asset" and product.category == "Actif" and product.instrument_type in ASSET_INSTRUMENT_TYPES)
            or (kind == "or_physique" and product.category == "Actif" and product.instrument_type == OR_PHYSIQUE_INSTRUMENT_TYPE)
            or (kind == "cash" and product.category == "Actif" and product.instrument_type == CASH_INSTRUMENT_TYPE)
            or (kind == "frais" and product.category == "Frais")
        )
        if not compatible:
            errors.append(error_detail(
                "import.ticker_kind_mismatch", "Sens '{sens}' does not fit ticker '{ticker}' (expected: {expected}).",
                sens=sens, ticker=ticker, expected=TICKER_KIND_LABELS[kind],
            ))
    return ticker, product


def _parse_row_date(raw: dict, errors: list[dict]) -> Optional[Date]:
    """Parses the Date cell, appending an error (and returning None) when missing or invalid."""
    try:
        tx_date = _parse_date(raw.get("Date"))
        if tx_date is None:
            errors.append(error_detail("import.missing_date", "Missing date."))
    except ValueError:
        errors.append(error_detail("import.invalid_date", "Invalid date '{value}'.", value=_display(raw.get("Date"))))
        tx_date = None
    return tx_date


def _apply_quantity_and_price_rule(
    rule: SensRule,
    sens: object,
    quantity_input: Optional[float],
    price_input: Optional[float],
    errors: list[dict],
) -> tuple[Optional[float], Optional[float]]:
    """Checks Quantité and Prix unitaire against the Sens rule, returning them with the rule's
    fixed/default values applied."""
    if rule.qty_fixed is not None:
        if quantity_input is not None and abs(quantity_input - rule.qty_fixed) > FLOAT_TOL:
            errors.append(error_detail(
                "import.quantity_must_be_fixed", "Quantité must be {expected} (or blank) for Sens '{sens}'.",
                expected=rule.qty_fixed, sens=sens,
            ))
        quantity_input = rule.qty_fixed
    elif quantity_input is None or quantity_input <= 0:
        errors.append(error_detail("import.quantity_not_positive", "Quantité must be a number above zero."))

    if rule.price_mode == "forced_one":
        if price_input is not None and abs(price_input - 1.0) > FLOAT_TOL:
            errors.append(error_detail(
                "import.price_must_be_one", "Prix unitaire must be 1.0 (or blank) for Sens '{sens}'.", sens=sens,
            ))
        price_input = 1.0
    elif rule.price_mode == "optional_zero":
        if price_input is None:
            price_input = 0.0
        elif price_input < 0:
            errors.append(error_detail("import.price_negative", "Prix unitaire cannot be negative."))
    else:  # as_entered
        if price_input is None or price_input <= 0:
            errors.append(error_detail("import.price_not_positive", "Prix unitaire must be a number above zero."))
    return quantity_input, price_input


def _check_legacy_fee_amounts(
    rule: SensRule,
    sens: object,
    courtage_input: float,
    ttf_input: float,
    product: Optional[Product],
    ticker: object,
    errors: list[dict],
    warnings: list[dict],
) -> None:
    """Checks the legacy Courtage (EUR)/TTF (EUR) columns against the Sens rule."""
    for (column, _), amount, allowed in zip(
        LEGACY_FEE_COLUMNS, (courtage_input, ttf_input), (rule.courtage_allowed, rule.ttf_allowed)
    ):
        if amount < 0:
            errors.append(error_detail("import.legacy_fee_negative", "{field} cannot be negative.", field=column))
        elif amount > 0 and not allowed:
            errors.append(error_detail(
                "import.legacy_fee_not_allowed", "{field} must be zero for Sens '{sens}'.", field=column, sens=sens,
            ))
    if ttf_input > 0 and rule.ttf_allowed and product is not None and not product.is_ttf_eligible:
        warnings.append(error_detail(
            "import.ttf_not_eligible", "TTF (EUR) is filled in but product '{ticker}' is not marked TTF-eligible.",
            ticker=ticker,
        ))


def _check_currency_and_rate(
    ticker: str, product: Product, devise: object, rate_input: Optional[float], errors: list[dict]
) -> Optional[float]:
    """Checks Devise against the product's expected currency and the exchange rate against it,
    returning the rate (1.0 when left blank on a EUR row)."""
    expected_currency = _expected_currency(ticker, product)
    if devise != expected_currency:
        errors.append(error_detail(
            "import.wrong_currency", "Devise '{currency}' is wrong for '{ticker}': expected '{expected}'.",
            currency=_display(devise), ticker=ticker, expected=expected_currency,
        ))
    if rate_input is None:
        if expected_currency == "EUR":
            rate_input = 1.0
        else:
            errors.append(error_detail("import.rate_required", "Taux de change is required for a non-EUR currency."))
    elif rate_input <= 0:
        errors.append(error_detail("import.rate_not_positive", "Taux de change must be above zero."))
    elif expected_currency == "EUR" and abs(rate_input - 1.0) > FLOAT_TOL:
        errors.append(error_detail("import.rate_must_be_one", "Taux de change must be 1.0 for a EUR transaction."))
    return rate_input


def resolve_row(row_number: int, raw: dict, ref: ReferenceData) -> RowResult:
    """Pure function: maps one raw spreadsheet row to a resolved transaction or errors.
    Never touches the database — duplicate detection happens separately, after every row
    has been independently resolved."""
    errors: list[dict] = []
    warnings: list[dict] = []

    sens, rule = _resolve_sens(raw, errors)
    portfolio, broker = _resolve_portfolio_and_broker(raw, ref, errors)
    ticker, product = _resolve_product(raw, ref, sens, rule, errors)

    quantity_input = _parse_numeric_field(raw, "Quantité", errors)
    price_input = _parse_numeric_field(raw, "Prix unitaire", errors)
    rate_input = _parse_numeric_field(raw, "Taux de change", errors)
    courtage_input = _parse_numeric_field(raw, "Courtage (EUR)", errors) or 0.0
    ttf_input = _parse_numeric_field(raw, "TTF (EUR)", errors) or 0.0

    tx_date = _parse_row_date(raw, errors)

    devise = clean_str(raw.get("Devise"))

    if rule is not None:
        quantity_input, price_input = _apply_quantity_and_price_rule(
            rule, sens, quantity_input, price_input, errors
        )
        _check_legacy_fee_amounts(rule, sens, courtage_input, ttf_input, product, ticker, errors, warnings)

    if product is not None:
        rate_input = _check_currency_and_rate(ticker, product, devise, rate_input, errors)

    if errors:
        return RowResult(row_number=row_number, status="error", sens=sens, errors=errors, warnings=warnings)

    fees = [
        ResolvedFee(ticker=fee_ticker, amount=amount, currency="EUR")
        for amount, (_, fee_ticker) in zip((courtage_input, ttf_input), LEGACY_FEE_COLUMNS)
        if amount > 0
    ]
    resolved = ResolvedTransaction(
        portfolio_id=portfolio.id,
        account_id=broker.id,
        portfolio_name=portfolio.name,
        account_name=broker.name,
        date=tx_date,
        type=rule.type,
        operation=rule.operation,
        ticker=ticker,
        currency=devise,
        exchange_rate=rate_input,
        quantity=rule.qty_sign * abs(quantity_input),
        unit_price=price_input,
        fees=fees,
        has_legacy_fees=bool(fees),
    )
    return RowResult(row_number=row_number, status="ok", sens=sens, resolved=resolved, warnings=warnings)
