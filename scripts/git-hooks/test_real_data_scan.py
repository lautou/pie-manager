# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests of the pre-commit real-data scan. Every value here is invented; the database is
replaced by in-memory rows."""
import io
import runpy
import subprocess
from pathlib import Path

import pytest

import real_data_scan as scan

# Two made-up transactions: (id, date, quantity, unit_price, total_amount, total_amount_eur,
# balance_eur, balance_currency, exchange_rate)
TX_ROWS = [
    ["1", "2024-03-11", "-37", "84.17", "-3114.29", "-3114.29", "912.44", "912.44", "1"],
    ["2", "2024-06-03", "52700", "1", "52700", "331.48", "18204.6", "", "0.00629013"],
]
SINGLES = [["41877.35"], ["12.5"], [""], ["3.1"]]


def diff_for(path, *lines, start=10):
    body = "\n".join(f"+{line}" for line in lines)
    return f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n@@ -0,0 +{start},{len(lines)} @@\n{body}\n"


@pytest.mark.parametrize("value, expected", [
    (58.4300, "58.43"), (-3114.29, "3114.29"), (0.006215, "0.006215"), (1500.0, None), (0.0, None),
    (52700.0, "52700"),
])
def test_norm(value, expected):
    assert scan.norm(value) == expected


@pytest.mark.parametrize("token, digits", [
    ("418.36", 5), ("0.006215", 4), ("30000", 1), ("611", 3), ("110", 2), ("10.40", 4),
])
def test_significant_digits(token, digits):
    assert scan.significant_digits(token) == digits


@pytest.mark.parametrize("matched, expected", [
    ({"2024-03-11", "611"}, True),          # a date and a 3-digit number
    ({"2024-03-11", "0.5"}, False),         # a date and a round fee
    ({"2024-03-11", "110"}, False),         # 110 has 2 significant digits
    ({"98400", "4823150"}, True),
    ({"2.9", "29"}, False),
    ({"1.19", "61.07"}, True),              # 3 + 4 digits
    ({"0.7", "3.15"}, False),
])
def test_specific_enough(matched, expected):
    assert scan.specific_enough(matched) is expected


def test_parse_added_tracks_paths_and_line_numbers():
    diff = (
        "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -3,0 +4,2 @@\n+x = 1\n+y = 2\n"
        "@@ -9 +11 @@\n-old\n+z = 3\n"
        "diff --git a/gone.py b/gone.py\n--- a/gone.py\n+++ /dev/null\n@@ -1 +0,0 @@\n-bye\n"
    )
    assert scan.parse_added(diff) == {"a.py": [(4, "x = 1"), (5, "y = 2"), (11, "z = 3")]}


def test_line_tokens_reads_dates_in_both_forms_and_skips_trivial_numbers():
    assert scan.line_tokens('date(2024, 3, 11), "2024-06-03", qty=-37, price=84.17, fee=1.0, n=1_000') == {
        "2024-03-11", "2024-06-03", "37", "84.17",
    }


def test_build_tx_index_keeps_dates_values_and_rounded_rates():
    index = scan.build_tx_index(TX_ROWS)
    assert index["2024-03-11"] == {"1"}
    assert index["912.44"] == {"1"}
    assert index["0.0063"] == {"2"}                    # rate typed with 4-6 decimals
    assert index["0.00629"] == {"2"}
    assert "1" not in index                             # trivial values are never indexed


def test_build_singles_keeps_only_distinctive_values():
    assert scan.build_singles([r[0] for r in SINGLES]) == {"41877.35"}


def test_find_hits_flags_a_copied_transaction_once_and_a_single_value():
    added = {
        "t.py": [(10, 'tx = dict(date="2024-03-11", quantity=-37, unit_price=84.17)'),
                 (11, "balance = 912.44"),
                 (12, "gold = 41877.35")],
        "u.py": [(1, "fee = 0.5  # 2024-03-11")],
    }
    hits = scan.find_hits(added, scan.build_tx_index(TX_ROWS), {"41877.35"})
    assert hits == [
        "t.py:10: values of a real transaction (2024-03-11, 37, 84.17, 912.44)",
        "t.py:12: 41877.35 is a real price or balance",
    ]


def test_find_hits_points_at_the_first_line_holding_a_matched_value():
    added = {"t.py": [(1, "x = 'unrelated'"), (2, "q = -37"), (3, "p = 84.17")]}
    assert scan.find_hits(added, scan.build_tx_index(TX_ROWS), set()) == [
        "t.py:2: values of a real transaction (37, 84.17)",
    ]


def test_find_hits_ignores_values_further_apart_than_the_window():
    added = {"t.py": [(1, "a = 84.17"), (2, "pass"), (3, "b = 912.44")]}
    index = scan.build_tx_index(TX_ROWS)
    assert scan.find_hits(added, index, set(), window=2) == []
    assert len(scan.find_hits(added, index, set(), window=3)) == 1


def test_fetch_runs_psql_in_the_dev_container(monkeypatch):
    calls = []

    def fake_run(cmd, **kwargs):
        calls.append((cmd, kwargs["input"]))
        return subprocess.CompletedProcess(cmd, 0, stdout="1\t2024-03-11\n2\t2024-06-03\n")

    monkeypatch.setattr(scan.subprocess, "run", fake_run)
    assert scan.fetch("select 1") == [["1", "2024-03-11"], ["2", "2024-06-03"]]
    assert calls[0][0][:4] == ["podman", "exec", "-i", scan.CONTAINER]
    assert calls[0][1] == "select 1"


def fake_db(monkeypatch):
    monkeypatch.setattr(scan, "fetch", lambda sql: TX_ROWS if sql == scan.TX_SQL else SINGLES)


def test_main_blocks_real_data(monkeypatch, capsys):
    fake_db(monkeypatch)
    assert scan.main(diff_for("t.py", "q = -37", "p = 84.17")) == 1
    err = capsys.readouterr().err
    assert "COMMIT BLOCKED" in err
    assert "t.py:10: values of a real transaction (37, 84.17)" in err


def test_main_passes_clean_changes(monkeypatch, capsys):
    fake_db(monkeypatch)
    assert scan.main(diff_for("t.py", "q = -41", "p = 73.06")) == 0
    assert capsys.readouterr().err == ""


def test_main_skips_without_added_lines(monkeypatch):
    monkeypatch.setattr(scan, "fetch", lambda sql: pytest.fail("no query expected"))
    assert scan.main("") == 0


@pytest.mark.parametrize("error", [FileNotFoundError("podman"), subprocess.CalledProcessError(1, "podman")])
def test_main_warns_and_passes_when_the_database_is_unreachable(monkeypatch, capsys, error):
    def boom(sql):
        raise error

    monkeypatch.setattr(scan, "fetch", boom)
    assert scan.main(diff_for("t.py", "p = 84.17", "q = 37")) == 0
    assert "real-data check skipped" in capsys.readouterr().err


def test_script_entry_point_reads_stdin_and_exits_with_mains_status(monkeypatch):
    monkeypatch.setattr("sys.stdin", io.StringIO(""))
    with pytest.raises(SystemExit) as exc:
        runpy.run_path(str(Path(scan.__file__)), run_name="__main__")
    assert exc.value.code == 0
