# SPDX-License-Identifier: AGPL-3.0-or-later
"""The "Sens" rules of the bulk transaction import: what each Sens value of the uploaded file
means (type, operation, sign, price mode, allowed fees, expected kind of ticker), spelled out
explicitly in SENS_RULES, never inferred at call time. See .claude/rules/transaction-import.md
for the full Sens table."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional

FOREX_TICKER_RE = re.compile(r"^([A-Z]{3})[A-Z]{3}=X$")
FLOAT_TOL = 0.005

ASSET_INSTRUMENT_TYPES = {"ETF", "SICAV/FCP", "Action", "Obligation"}
OR_PHYSIQUE_INSTRUMENT_TYPE = "Or physique"
CASH_INSTRUMENT_TYPE = "Cash"


@dataclass(frozen=True)
class SensRule:
    type: str
    operation: Optional[str]
    qty_sign: int                       # +1 or -1, applied to abs(Quantité)
    qty_fixed: Optional[float]          # e.g. 1 for Or physique/Frais — Quantité column must equal this (or be blank)
    price_mode: str                     # "as_entered" | "forced_one" | "optional_zero"
    courtage_allowed: bool
    ttf_allowed: bool
    ticker_kind: str                    # "asset" | "or_physique" | "cash" | "frais"


SENS_RULES: dict[str, SensRule] = {
    "Achat": SensRule("Actif", "Achat", -1, None, "as_entered", True, True, "asset"),
    "Vente": SensRule("Actif", "Vente", 1, None, "as_entered", True, False, "asset"),
    "Achat Or physique": SensRule("Actif", "Achat", -1, 1, "as_entered", True, True, "or_physique"),
    "Vente Or physique": SensRule("Actif", "Vente", 1, 1, "as_entered", True, False, "or_physique"),
    "Attribution": SensRule("Actif", "Attribution", -1, None, "optional_zero", False, False, "asset"),
    "Dépôt": SensRule("Actif", None, 1, None, "forced_one", False, False, "cash"),
    "Retrait": SensRule("Actif", None, -1, None, "forced_one", True, False, "cash"),
    "Revenu": SensRule("Revenu", None, 1, None, "as_entered", False, False, "asset"),
    "Frais": SensRule("Frais", None, -1, 1, "as_entered", False, False, "frais"),
    # A fee linked to the transaction row just above it (issue #173): never created as a row
    # of its own, it becomes one of that transaction's linked fee lines at commit.
    "Frais lié": SensRule("Frais", None, -1, 1, "as_entered", False, False, "frais"),
}

LINKED_FEE_SENS = "Frais lié"
# Transaction Sens values that can carry linked fees (never an Attribution, Revenu or Frais).
FEE_PARENT_SENS = {"Achat", "Vente", "Achat Or physique", "Vente Or physique", "Dépôt", "Retrait"}
# Legacy fee columns, still accepted as EUR fee lines so existing files import unchanged.
LEGACY_FEE_COLUMNS = (("Courtage (EUR)", "FRAIS.COURTAGE.EUR"), ("TTF (EUR)", "FRAIS.TTF.EUR"))

TICKER_KIND_LABELS = {
    "asset": "ETF / SICAV/FCP / Action / Obligation",
    "or_physique": "Or physique",
    "cash": "Cash",
    "frais": "Frais",
}
