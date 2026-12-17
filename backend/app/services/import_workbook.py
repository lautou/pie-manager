# SPDX-License-Identifier: AGPL-3.0-or-later
"""The .xlsx side of the bulk transaction import, both directions: parsing the uploaded
workbook into raw row dicts, and building the downloadable template (a "Transactions" sheet
with live-data example rows and dropdowns, plus an "Instructions" sheet)."""
from __future__ import annotations

from datetime import date as Date
from typing import Optional

from app.core.errors import ApiError
from app.models import Broker, Portfolio, Product
from app.services.import_rows import ReferenceData, clean_str
from app.services.import_rules import (
    ASSET_INSTRUMENT_TYPES, CASH_INSTRUMENT_TYPE, FOREX_TICKER_RE, LINKED_FEE_SENS,
    OR_PHYSIQUE_INSTRUMENT_TYPE, SENS_RULES,
)


# Fees are "Frais lié" rows (issue #173); the legacy Courtage (EUR)/TTF (EUR) columns are
# still read when present (LEGACY_FEE_COLUMNS) but no longer part of the template.
TRANSACTION_COLUMNS = [
    "Portefeuille", "Compte", "Sens", "Ticker", "Date", "Quantité",
    "Prix unitaire", "Devise", "Taux de change",
]


def parse_uploaded_workbook(file_bytes: bytes) -> list[dict]:
    """Parses the uploaded .xlsx into a list of raw row dicts keyed by the "Transactions"
    sheet's own header row (not TRANSACTION_COLUMNS) — a renamed header degrades to "value
    missing" errors per row rather than crashing, since resolve_row only ever does raw.get(...).

    Raises ApiError(400) (never a raw openpyxl/zipfile exception) for any file the router should
    report as a clean 400 — a non-.xlsx upload (wrong file type, corrupted file, plain text)
    fails inside openpyxl with zipfile.BadZipFile or InvalidFileException, neither of which is
    a ValueError subclass; both are normalized here into one user-facing error message.
    """
    from io import BytesIO
    from zipfile import BadZipFile

    from openpyxl import load_workbook
    from openpyxl.utils.exceptions import InvalidFileException

    try:
        wb = load_workbook(BytesIO(file_bytes), data_only=True)
    except (BadZipFile, InvalidFileException, KeyError):
        raise ApiError(400, "import.unreadable_file", "Unreadable file: a valid .xlsx file is required.")
    if "Transactions" not in wb.sheetnames:
        raise ApiError(400, "import.missing_sheet", "No 'Transactions' sheet in the file.")
    ws = wb["Transactions"]
    rows = list(ws.iter_rows(min_row=1))
    if not rows:  # pragma: no cover — dead code: openpyxl always reports at least 1 row, even for a blank sheet
        return []
    # Stripped so a header cell with a stray trailing/leading space (e.g. "Portefeuille ",
    # from a manually retyped or re-pasted header) still matches raw.get("Portefeuille")
    # exactly — otherwise every row in that column silently reads as missing.
    header = [clean_str(cell.value) for cell in rows[0]]
    raw_rows = []
    for row in rows[1:]:
        values = [cell.value for cell in row]
        if all(v is None for v in values):
            continue
        raw_rows.append(dict(zip(header, values)))
    return raw_rows


def _pick_product(ref: ReferenceData, predicate) -> Optional[Product]:
    return next((p for p in ref.products_by_ticker.values() if predicate(p)), None)


def _pick_account(ref: ReferenceData) -> tuple[Optional[Portfolio], Optional[Broker]]:
    portfolios_by_id = {p.id: p for p in ref.portfolios_by_name.values()}
    brokers_by_id = {b.id: b for brokers in ref.brokers_by_name.values() for b in brokers}
    for portfolio_id, broker_id in sorted(ref.portfolio_account_pairs):
        return portfolios_by_id[portfolio_id], brokers_by_id[broker_id]
    return None, None

class _ExampleRows:
    """The template's example rows being built: all on one account, dated today."""

    def __init__(self, ref: ReferenceData, portfolio: Portfolio, broker: Broker) -> None:
        self.ref = ref
        self.portfolio = portfolio
        self.broker = broker
        self.today = Date.today()
        self.rows: list[dict] = []

    def add(self, sens: str, product: Product, quantity: float, price: float,
            currency: Optional[str] = None, rate: float = 1.0) -> None:
        self.rows.append({
            "Portefeuille": self.portfolio.name, "Compte": self.broker.name, "Sens": sens,
            "Ticker": product.ticker, "Date": self.today,
            "Quantité": quantity, "Prix unitaire": price,
            "Devise": currency or product.currency, "Taux de change": rate,
        })

    def add_linked_fee(self, amount: float, currency: str) -> None:
        """A "Frais lié" row under the last added row, in `currency` if a fee product exists
        in it, else in EUR. Date and rate are left blank: they come from that transaction."""
        fee = _pick_product(self.ref, lambda p: p.category == "Frais" and p.currency == currency) \
            or _pick_product(self.ref, lambda p: p.category == "Frais" and p.currency == "EUR")
        if fee is None:
            return
        self.rows.append({
            "Portefeuille": self.portfolio.name, "Compte": self.broker.name, "Sens": LINKED_FEE_SENS,
            "Ticker": fee.ticker, "Date": None, "Quantité": 1, "Prix unitaire": amount,
            "Devise": fee.currency, "Taux de change": None if fee.currency != "EUR" else 1.0,
        })


def _add_eur_asset_examples(ex: _ExampleRows) -> None:
    eur_asset = _pick_product(
        ex.ref, lambda p: p.category == "Actif" and p.instrument_type in ASSET_INSTRUMENT_TYPES and p.currency == "EUR"
    )
    if eur_asset:
        ex.add("Achat", eur_asset, 10, 45.20)
        ex.add_linked_fee(2.5, "EUR")
        ex.add("Vente", eur_asset, 5, 47.10)
        ex.add_linked_fee(2.5, "EUR")
        ex.add("Attribution", eur_asset, 3, 0.0)
        ex.add("Revenu", eur_asset, 12, 1.35)


def _add_non_eur_asset_examples(ex: _ExampleRows) -> None:
    non_eur_asset = _pick_product(
        ex.ref, lambda p: p.category == "Actif" and p.instrument_type in ASSET_INSTRUMENT_TYPES and p.currency != "EUR"
    )
    if non_eur_asset:
        ex.add("Achat", non_eur_asset, 8, 120.0, currency=non_eur_asset.currency, rate=0.92)
        ex.add_linked_fee(3.0, non_eur_asset.currency)


def _add_cash_examples(ex: _ExampleRows) -> None:
    cash_eur = _pick_product(
        ex.ref, lambda p: p.category == "Actif" and p.instrument_type == CASH_INSTRUMENT_TYPE
        and not FOREX_TICKER_RE.match(p.ticker)
    )
    if cash_eur:
        ex.add("Dépôt", cash_eur, 1000, 1.0, currency="EUR")
        ex.add("Retrait", cash_eur, 200, 1.0, currency="EUR")
        ex.add_linked_fee(5.0, "EUR")


def _add_forex_cash_examples(ex: _ExampleRows) -> None:
    forex_cash = _pick_product(
        ex.ref, lambda p: p.category == "Actif" and p.instrument_type == CASH_INSTRUMENT_TYPE
        and FOREX_TICKER_RE.match(p.ticker)
    )
    if forex_cash:
        forex_currency = FOREX_TICKER_RE.match(forex_cash.ticker).group(1)
        ex.add("Dépôt", forex_cash, 50000, 1.0, currency=forex_currency, rate=0.0061)


def _add_or_physique_examples(ex: _ExampleRows) -> None:
    or_physique = _pick_product(
        ex.ref, lambda p: p.category == "Actif" and p.instrument_type == OR_PHYSIQUE_INSTRUMENT_TYPE
    )
    if or_physique:
        ex.add("Achat Or physique", or_physique, 1, 1850.0)
        ex.add("Vente Or physique", or_physique, 1, 2100.0)


def _add_frais_examples(ex: _ExampleRows) -> None:
    frais_product = _pick_product(ex.ref, lambda p: p.category == "Frais")
    if frais_product:
        ex.add("Frais", frais_product, 1, 12.0)


# In template order: each block adds its rows only when a matching product exists.
_EXAMPLE_BLOCKS = (
    _add_eur_asset_examples, _add_non_eur_asset_examples, _add_cash_examples,
    _add_forex_cash_examples, _add_or_physique_examples, _add_frais_examples,
)


def _build_example_rows(ref: ReferenceData) -> list[dict]:
    """Best-effort example rows built from live data — never assumes every instrument_type
    exists (a fresh install may have few/no products yet), so each block is independently
    skipped when no matching product/account is found rather than raising. This also makes
    the template a genuine self-consistency smoke test: every row it produces must pass
    resolve_row/validate_import with status="ok" (see test_import_service.py)."""
    portfolio, broker = _pick_account(ref)
    if portfolio is None or broker is None:
        return []

    examples = _ExampleRows(ref, portfolio, broker)
    for add_block in _EXAMPLE_BLOCKS:
        add_block(examples)
    return examples.rows


_INSTRUCTIONS_LINES = [
    ("Import de transactions — instructions", True),
    ("", False),
    ("Créez d'abord tout portefeuille, compte (broker) ou produit manquant via l'application "
     "avant l'import — une ligne référençant un élément inconnu sera rejetée.", False),
    ("", False),
    ("Colonne 'Sens' — détermine automatiquement le type, l'opération et le signe interne :", True),
    ("Achat — achat d'un ETF/SICAV-FCP/Action/Obligation. Quantité et Prix unitaire positifs.", False),
    ("Vente — vente du même type de produit.", False),
    ("Achat Or physique / Vente Or physique — Quantité toujours 1 (ou vide) ; 'Prix unitaire' "
     "représente la VALEUR TOTALE payée/reçue, pas un prix au gramme/once. Exemple : achat d'un "
     "lingot pour 1 850,00 € -> Quantité = 1, Prix unitaire = 1850.", False),
    ("Attribution — don d'actions gratuit. Prix unitaire optionnel (valeur de marché ou 0). "
     "Jamais de frais.", False),
    ("Dépôt / Retrait — mouvement de cash (compte espèces ou position devise). Prix unitaire "
     "toujours 1.0. Peut porter des frais (lignes 'Frais lié').", False),
    ("Revenu — dividende ou revenu perçu sur un actif détenu.", False),
    ("Frais — frais isolé non lié à un achat/vente (ex. tenue de compte). Quantité toujours 1 "
     "(ou vide), Prix unitaire = montant du frais.", False),
    ("Frais lié — un frais de la transaction juste au-dessus (Achat, Vente, Or physique, Dépôt, "
     "Retrait) : une ligne par frais, autant que nécessaire (ex. commission + taxe). Ticker = le "
     "produit de frais, Prix unitaire = le montant et Devise = la devise, exactement comme sur le "
     "relevé du courtier : EUR ou la devise de la transaction, jamais de conversion à faire. "
     "Portefeuille, Compte, Date et Taux de change peuvent rester vides : ceux de la transaction "
     "s'appliquent, et le frais est converti en euros à son taux. Une transaction signalée en "
     "doublon emporte ses frais liés.", False),
    ("", False),
    ("Devise — cas particulier des positions de change (ex. JPYEUR=X) : la devise attendue est "
     "le préfixe à 3 lettres du ticker (JPY), pas la devise de référence du produit (EUR).", False),
    ("Taux de change — obligatoire et strictement positif pour toute devise non-EUR ; doit "
     "valoir 1.0 en EUR.", False),
    ("Anciennes colonnes Courtage (EUR) / TTF (EUR) — toujours acceptées pour les fichiers "
     "existants (frais en euros), mais pas sur une transaction qui a aussi des lignes 'Frais lié'.", False),
    ("", False),
    ("Le fichier n'a pas besoin d'être trié par date — l'application réordonne automatiquement "
     "avant l'import.", False),
    ("Les lignes déjà présentes en base (même portefeuille/compte/ticker/sens/date/quantité/"
     "prix/devise) sont signalées comme doublons ; vous choisissez de les importer quand même "
     "ou non au moment de la confirmation.", False),
]


def _fill_instructions_sheet(ws) -> None:
    from openpyxl.styles import Font

    bold = Font(bold=True)
    for row_idx, (text, is_bold) in enumerate(_INSTRUCTIONS_LINES, start=1):
        cell = ws.cell(row=row_idx, column=1, value=text)
        if is_bold:
            cell.font = bold
    ws.column_dimensions["A"].width = 110

def _add_dropdowns(wb, ws, ref: ReferenceData) -> None:
    """Dropdowns on the Portefeuille, Compte, Sens and Ticker columns, the name lists coming
    from a hidden "_Lists" sheet."""
    from openpyxl.worksheet.datavalidation import DataValidation

    lists_ws = wb.create_sheet("_Lists")
    lists_ws.sheet_state = "hidden"
    portfolio_names = sorted(ref.portfolios_by_name.keys())
    broker_names = sorted(ref.brokers_by_name.keys())
    ticker_names = sorted(ref.products_by_ticker.keys())
    for col_idx, values in enumerate((portfolio_names, broker_names, ticker_names), start=1):
        for row_idx, value in enumerate(values, start=1):
            lists_ws.cell(row=row_idx, column=col_idx, value=value)

    max_rows = 500

    def add_dropdown(col_letter: str, formula: str) -> None:
        dv = DataValidation(type="list", formula1=formula, allow_blank=True)
        ws.add_data_validation(dv)
        dv.add(f"{col_letter}2:{col_letter}{max_rows}")

    def lists_ref(lists_col_letter: str, count: int) -> str:
        return f"='_Lists'!${lists_col_letter}$1:${lists_col_letter}${max(count, 1)}"

    add_dropdown("A", lists_ref("A", len(portfolio_names)))
    add_dropdown("B", lists_ref("B", len(broker_names)))
    add_dropdown("C", '"{}"'.format(",".join(SENS_RULES.keys())))
    add_dropdown("D", lists_ref("C", len(ticker_names)))


def build_template_workbook(ref: ReferenceData):
    """Builds the downloadable .xlsx template in memory: a "Transactions" sheet (headers +
    live-data example rows + dropdowns) and a separate "Instructions" sheet. Never leaves the
    user's machine (personal, local single-user app) so using real portfolio/broker/ticker
    names in the examples is safe and makes them genuinely importable, unlike fake placeholders.
    """
    from openpyxl import Workbook
    from openpyxl.styles import Font

    wb = Workbook()
    ws = wb.active
    ws.title = "Transactions"
    ws.append(TRANSACTION_COLUMNS)
    for cell in ws[1]:
        cell.font = Font(bold=True)
    for idx, col in enumerate(TRANSACTION_COLUMNS, start=1):
        ws.column_dimensions[ws.cell(row=1, column=idx).column_letter].width = max(14, len(col) + 2)

    for row in _build_example_rows(ref):
        ws.append([row[col] for col in TRANSACTION_COLUMNS])

    instructions_ws = wb.create_sheet("Instructions")
    _fill_instructions_sheet(instructions_ws)

    _add_dropdowns(wb, ws, ref)

    return wb
