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
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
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
    which must never surface as the literal text "None" in a user-facing error."""
    return "(vide)" if value is None or value == "" else str(value)


def clean_str(value: object) -> object:
    """Strips leading/trailing whitespace from a text cell — copy-pasting a broker statement
    into Excel commonly introduces stray spaces, which would otherwise fail an exact-match
    lookup (Portefeuille/Compte/Ticker/Devise) even though the entity genuinely exists.
    Non-string values (numbers, dates, None) pass through unchanged."""
    return value.strip() if isinstance(value, str) else value


def _parse_numeric_field(raw: dict, field: str, errors: list[str]) -> Optional[float]:
    """Parses one numeric cell, appending a user-facing error (and returning None) on failure
    instead of raising — shared by every numeric column (Quantité, Prix unitaire, Taux de
    change, Courtage, TTF) so the same accept/reject wording and comma-decimal handling
    (_parse_float) applies uniformly across all five."""
    try:
        return _parse_float(raw.get(field))
    except ValueError:
        errors.append(f"{field} '{raw.get(field)}' invalide.")
        return None


def _resolve_sens(raw: dict, errors: list[str]) -> tuple[object, Optional[SensRule]]:
    """Looks up the row's Sens in SENS_RULES (None and an error when unknown)."""
    sens = clean_str(raw.get("Sens"))
    rule = SENS_RULES.get(sens) if isinstance(sens, str) else None
    if rule is None:
        errors.append(
            f"Sens '{_display(sens)}' invalide — valeurs autorisées : {', '.join(SENS_RULES)}."
        )
    return sens, rule


def _resolve_portfolio_and_broker(
    raw: dict, ref: ReferenceData, errors: list[str]
) -> tuple[Optional[Portfolio], Optional[Broker]]:
    """Resolves Portefeuille and Compte by name; the broker must be attached to the portfolio."""
    portfolio_name = clean_str(raw.get("Portefeuille"))
    portfolio = ref.portfolios_by_name.get(portfolio_name) if portfolio_name else None
    if portfolio is None:
        errors.append(
            f"Portefeuille '{_display(portfolio_name)}' introuvable — créez-le d'abord dans l'application."
        )

    broker_name = clean_str(raw.get("Compte"))
    brokers = ref.brokers_by_name.get(broker_name, []) if broker_name else []
    broker: Optional[Broker] = None
    if not brokers:
        errors.append(
            f"Compte '{_display(broker_name)}' introuvable — créez-le d'abord dans l'application."
        )
    elif len(brokers) > 1:
        errors.append(f"Compte '{_display(broker_name)}' ambigu — plusieurs comptes portent ce nom.")
    else:
        broker = brokers[0]
        if portfolio is not None and (portfolio.id, broker.id) not in ref.portfolio_account_pairs:
            errors.append(
                f"Le compte '{_display(broker_name)}' n'est pas rattaché au portefeuille '{_display(portfolio_name)}'."
            )
            broker = None
    return portfolio, broker


def _resolve_product(
    raw: dict, ref: ReferenceData, sens: object, rule: Optional[SensRule], errors: list[str]
) -> tuple[object, Optional[Product]]:
    """Resolves the Ticker and checks its product kind matches what the Sens expects."""
    ticker = clean_str(raw.get("Ticker"))
    product = ref.products_by_ticker.get(ticker) if ticker else None
    if product is None:
        errors.append(
            f"Ticker '{_display(ticker)}' introuvable — créez-le d'abord dans Produits et frais."
        )

    if rule is not None and product is not None:
        kind = rule.ticker_kind
        compatible = (
            (kind == "asset" and product.category == "Actif" and product.instrument_type in ASSET_INSTRUMENT_TYPES)
            or (kind == "or_physique" and product.category == "Actif" and product.instrument_type == OR_PHYSIQUE_INSTRUMENT_TYPE)
            or (kind == "cash" and product.category == "Actif" and product.instrument_type == CASH_INSTRUMENT_TYPE)
            or (kind == "frais" and product.category == "Frais")
        )
        if not compatible:
            errors.append(
                f"Le Sens '{_display(sens)}' n'est pas compatible avec le ticker '{_display(ticker)}' "
                f"(attendu : {TICKER_KIND_LABELS[kind]})."
            )
    return ticker, product


def _parse_row_date(raw: dict, errors: list[str]) -> Optional[Date]:
    """Parses the Date cell, appending an error (and returning None) when missing or invalid."""
    try:
        tx_date = _parse_date(raw.get("Date"))
        if tx_date is None:
            errors.append("Date manquante.")
    except ValueError:
        errors.append(f"Date '{raw.get('Date')}' invalide.")
        tx_date = None
    return tx_date


def _apply_quantity_and_price_rule(
    rule: SensRule,
    sens: object,
    quantity_input: Optional[float],
    price_input: Optional[float],
    errors: list[str],
) -> tuple[Optional[float], Optional[float]]:
    """Checks Quantité and Prix unitaire against the Sens rule, returning them with the rule's
    fixed/default values applied."""
    if rule.qty_fixed is not None:
        if quantity_input is not None and abs(quantity_input - rule.qty_fixed) > FLOAT_TOL:
            errors.append(f"Quantité doit valoir {rule.qty_fixed} (ou être vide) pour le Sens '{sens}'.")
        quantity_input = rule.qty_fixed
    elif quantity_input is None or quantity_input <= 0:
        errors.append("Quantité doit être un nombre strictement positif.")

    if rule.price_mode == "forced_one":
        if price_input is not None and abs(price_input - 1.0) > FLOAT_TOL:
            errors.append(f"Prix unitaire doit valoir 1.0 (ou être vide) pour le Sens '{sens}'.")
        price_input = 1.0
    elif rule.price_mode == "optional_zero":
        if price_input is None:
            price_input = 0.0
        elif price_input < 0:
            errors.append("Prix unitaire ne peut pas être négatif.")
    else:  # as_entered
        if price_input is None or price_input <= 0:
            errors.append("Prix unitaire doit être un nombre strictement positif.")
    return quantity_input, price_input


def _check_legacy_fee_amounts(
    rule: SensRule,
    sens: object,
    courtage_input: float,
    ttf_input: float,
    product: Optional[Product],
    ticker: object,
    errors: list[str],
    warnings: list[str],
) -> None:
    """Checks the legacy Courtage (EUR)/TTF (EUR) columns against the Sens rule."""
    if courtage_input < 0:
        errors.append("Courtage (EUR) ne peut pas être négatif.")
    elif courtage_input > 0 and not rule.courtage_allowed:
        errors.append(f"Courtage (EUR) doit être nul pour le Sens '{sens}'.")

    if ttf_input < 0:
        errors.append("TTF (EUR) ne peut pas être négatif.")
    elif ttf_input > 0 and not rule.ttf_allowed:
        errors.append(f"TTF (EUR) doit être nul pour le Sens '{sens}'.")
    elif ttf_input > 0 and product is not None and not product.is_ttf_eligible:
        warnings.append(
            f"TTF (EUR) renseignée mais le produit '{ticker}' n'est pas marqué éligible TTF."
        )


def _check_currency_and_rate(
    ticker: str, product: Product, devise: object, rate_input: Optional[float], errors: list[str]
) -> Optional[float]:
    """Checks Devise against the product's expected currency and the exchange rate against it,
    returning the rate (1.0 when left blank on a EUR row)."""
    expected_currency = _expected_currency(ticker, product)
    if devise != expected_currency:
        errors.append(
            f"Devise '{_display(devise)}' incorrecte pour '{ticker}' — attendu '{expected_currency}'."
        )
    if rate_input is None:
        if expected_currency == "EUR":
            rate_input = 1.0
        else:
            errors.append("Taux de change requis pour une devise non-EUR.")
    elif rate_input <= 0:
        errors.append("Taux de change doit être strictement positif.")
    elif expected_currency == "EUR" and abs(rate_input - 1.0) > FLOAT_TOL:
        errors.append("Taux de change doit valoir 1.0 pour une transaction en EUR.")
    return rate_input


def resolve_row(row_number: int, raw: dict, ref: ReferenceData) -> RowResult:
    """Pure function: maps one raw spreadsheet row to a resolved transaction or errors.
    Never touches the database — duplicate detection happens separately, after every row
    has been independently resolved."""
    errors: list[str] = []
    warnings: list[str] = []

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
