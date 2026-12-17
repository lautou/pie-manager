#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Pre-commit guard: refuse staged lines that reproduce real data from the local dev database.

Reads `git diff --cached -U0` on stdin and compares the added lines with the dev database
(`pie-manager-dev_postgres_1`, read-only queries). It flags:
- a real transaction whose fields (date, quantity, unit price, amounts, running balances,
  exchange rate) show up together within a few added lines, once the match is specific enough
  (see `specific_enough`), e.g. a regression test copied from a real row;
- a real manual price, wallet balance or snapshot value, on its own.

The values are read from the database at every run: this script never holds any of them, so
it can live in the public repo. When the database isn't reachable, it warns and lets the
commit through. Exit status: 0 clean, 1 real data found.
"""
from __future__ import annotations

import os
import re
import subprocess
import sys
from collections import defaultdict

CONTAINER = os.environ.get("PIE_DEV_DB_CONTAINER", "pie-manager-dev_postgres_1")
WINDOW = 15  # added lines looked at together

TX_SQL = """select id, date, quantity, unit_price, total_amount, total_amount_eur,
  balance_eur, balance_currency, exchange_rate from transactions"""
SINGLE_SQL = """select price from asset_prices where source = 'manual'
union all select balance from account_cash_balances
union all select total_eur from daily_snapshots
union all select cash_eur from daily_snapshots where cash_eur is not null
union all select total_eur from monthly_snapshots"""

# Round numbers any test may use: never evidence on their own.
TRIVIAL = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100, 120,
           150, 200, 250, 300, 400, 500, 600, 700, 750, 800, 900, 1000, 1500, 2000, 2500, 3000,
           5000, 10000}

NUM = re.compile(r"(?<![\w.])\d[\d_]*(?:\.\d+)?(?![\w.])")
DATE = re.compile(r"(20\d\d)[-, ]+(\d{1,2})[-, ]+(\d{1,2})")
DATE_TOKEN = re.compile(r"^\d{4}-\d{2}-\d{2}$")
HUNK = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@")


def norm(value: float) -> str | None:
    """Canonical text of |value| (12.3400 -> "12.34"), None for a trivial round number."""
    value = abs(value)
    if round(value, 6) in TRIVIAL:
        return None
    return f"{value:.6f}".rstrip("0").rstrip(".")


def significant_digits(token: str) -> int:
    """Significant digits of a normalized number: 507.83 -> 5, 0.006102 -> 4, 30000 -> 1."""
    digits = token.replace(".", "").lstrip("0")
    if "." not in token:
        digits = digits.rstrip("0")
    return len(digits)


def specific_enough(matched: set[str]) -> bool:
    """A real date next to a number of 3+ significant digits, or numbers adding up to 6+
    significant digits. Coincidences (a fee of 0.5 on a January 1st, 2.9 and 29 in a fee
    schedule) stay below that."""
    numbers = [t for t in matched if not DATE_TOKEN.match(t)]
    has_date = len(numbers) < len(matched)
    if has_date and any(significant_digits(n) >= 3 for n in numbers):
        return True
    return sum(significant_digits(n) for n in numbers) >= 6


def parse_added(diff: str) -> dict[str, list[tuple[int, str]]]:
    """{path: [(line number, text)]} of the lines a unified diff adds."""
    added: dict[str, list[tuple[int, str]]] = defaultdict(list)
    path, lineno = None, 0
    for line in diff.splitlines():
        if line.startswith("+++ "):
            target = line[4:]
            path = target[2:] if target.startswith("b/") else None
        elif m := HUNK.match(line):
            lineno = int(m.group(1))
        elif line.startswith("+") and path:
            added[path].append((lineno, line[1:]))
            lineno += 1
    return dict(added)


def line_tokens(text: str) -> set[str]:
    """The dates (YYYY-MM-DD, also `date(2025, 5, 14)`) and non-trivial numbers of a line."""
    tokens = {f"{y}-{int(mo):02d}-{int(d):02d}" for y, mo, d in DATE.findall(text)}
    for n in NUM.findall(DATE.sub(" ", text)):  # a date's parts are not amounts
        token = norm(float(n.replace("_", "")))
        if token:
            tokens.add(token)
    return tokens


def build_tx_index(rows: list[list[str]]) -> dict[str, set[str]]:
    """{token: ids of the transactions holding it}. An exchange rate is also indexed rounded
    to 4, 5 and 6 decimals, the precision a test would type it at."""
    index: dict[str, set[str]] = defaultdict(set)
    for tx_id, day, *values in rows:
        index[day].add(tx_id)
        for position, raw in enumerate(values):
            if not raw:
                continue
            value = float(raw)
            candidates = [value]
            if position == len(values) - 1:
                candidates += [round(value, dp) for dp in (4, 5, 6)]
            for candidate in candidates:
                token = norm(candidate)
                if token:
                    index[token].add(tx_id)
    return dict(index)


def build_singles(values: list[str]) -> set[str]:
    """The values distinctive enough to flag alone: a fractional part and 4+ significant digits."""
    singles = set()
    for raw in values:
        token = norm(float(raw)) if raw else None
        if token and "." in token and significant_digits(token) >= 4:
            singles.add(token)
    return singles


def find_hits(added: dict[str, list[tuple[int, str]]], tx_index: dict[str, set[str]],
              singles: set[str], window: int = WINDOW) -> list[str]:
    """One message per real transaction or single value found in the added lines."""
    hits = []
    for path, lines in sorted(added.items()):
        tokens = [line_tokens(text) for _, text in lines]
        reported: set[str] = set()
        for i, (lineno, _) in enumerate(lines):
            for token in sorted(tokens[i] & singles):
                hits.append(f"{path}:{lineno}: {token} is a real price or balance")
            matches: dict[str, set[str]] = defaultdict(set)
            for token in set().union(*tokens[i:i + window]):
                for tx_id in tx_index.get(token, ()):
                    matches[tx_id].add(token)
            for tx_id, matched in sorted(matches.items()):
                if tx_id not in reported and len(matched) >= 2 and specific_enough(matched):
                    reported.add(tx_id)
                    first = next(lines[j][0] for j in range(i, len(lines)) if tokens[j] & matched)
                    hits.append(f"{path}:{first}: values of a real transaction ({', '.join(sorted(matched))})")
    return hits


def fetch(sql: str) -> list[list[str]]:
    """Rows of a read-only query on the dev database, as tab-split text."""
    out = subprocess.run(
        ["podman", "exec", "-i", CONTAINER, "psql", "-U", "pie", "-d", "pie_db", "-At", "-F", "\t"],
        input=sql, capture_output=True, text=True, check=True,
    ).stdout
    return [line.split("\t") for line in out.splitlines()]


def main(diff: str) -> int:
    added = parse_added(diff)
    if not added:
        return 0
    try:
        tx_rows, single_rows = fetch(TX_SQL), fetch(SINGLE_SQL)
    except (OSError, subprocess.CalledProcessError):
        print(f"real-data check skipped: dev database {CONTAINER} not reachable "
              "(start it with podman-compose up -d postgres)", file=sys.stderr)
        return 0
    hits = find_hits(added, build_tx_index(tx_rows), build_singles([r[0] for r in single_rows]))
    if not hits:
        return 0
    print("COMMIT BLOCKED: staged lines reproduce real data from the dev database.", file=sys.stderr)
    print("Use invented values (see CLAUDE.md's security section):", file=sys.stderr)
    for hit in hits:
        print(f"  {hit}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.stdin.read()))
