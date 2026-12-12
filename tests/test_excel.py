"""Tests for the CFO-grade Excel workbook builder.

Covers: sheet structure, byte serialization, cell value mapping, and the
None-break-even fallback string that must not render as Python 'None' in Excel.
"""

import copy
from dataclasses import asdict

import pytest

from model.calculator import calculate_all_scenarios
from model.excel import build_excel_workbook, workbook_to_bytes
from conftest import CINDERHAVEN_INPUTS


@pytest.fixture(scope="module")
def scenarios():
    """All three scenario results as plain dicts (API response shape)."""
    results = calculate_all_scenarios(**CINDERHAVEN_INPUTS)
    return {k: asdict(v) for k, v in results.items()}


@pytest.fixture(scope="module")
def wb(scenarios):
    """Built workbook (read-only — do not mutate across tests)."""
    return build_excel_workbook(scenarios)


# ---------------------------------------------------------------------------
# Sheet structure
# ---------------------------------------------------------------------------

class TestWorkbookStructure:

    def test_workbook_has_four_sheets(self, wb):
        """Workbook must have exactly Summary + three scenario tabs in order."""
        assert [ws.title for ws in wb.worksheets] == [
            "Summary", "Realistic", "Optimistic", "Pessimistic"
        ]


# ---------------------------------------------------------------------------
# Byte serialization
# ---------------------------------------------------------------------------

class TestWorkbookToBytes:

    def test_returns_nonempty_bytes(self, wb):
        """workbook_to_bytes must return a non-empty bytes object."""
        data = workbook_to_bytes(wb)
        assert isinstance(data, bytes)
        assert len(data) > 0

    def test_starts_with_xlsx_magic_bytes(self, wb):
        """xlsx is a ZIP file — magic bytes are PK (0x50 0x4B)."""
        data = workbook_to_bytes(wb)
        assert data[:2] == b"PK"


# ---------------------------------------------------------------------------
# Summary sheet cell values
# ---------------------------------------------------------------------------

class TestSummarySheet:

    def test_b2_equals_realistic_gross_revenue(self, wb, scenarios):
        """Summary B2 is Gross Revenue Year 1 for the Realistic scenario."""
        summary_ws = wb["Summary"]
        expected = scenarios["realistic"]["summary"]["gross_revenue_year1"]
        assert summary_ws["B2"].value == expected

    def test_break_even_none_writes_fallback_string(self, scenarios):
        """When break_even_month is None, cell must contain the fallback string,
        not Python None (which would render as an empty cell in Excel).

        Break-Even Month is row 10 in the Summary sheet:
          Row 1 = header, Row 2 = Gross Revenue, ..., Row 10 = Break-Even Month.
        Column B = Realistic scenario.
        """
        # Deep-copy so we don't mutate the module-scoped fixture
        modified = copy.deepcopy(scenarios)
        modified["realistic"]["summary"]["break_even_month"] = None

        test_wb = build_excel_workbook(modified)
        summary_ws = test_wb["Summary"]

        assert summary_ws["B10"].value == "No break-even in 12 months"

    def test_trough_rows_match_scenario_result(self, wb, scenarios):
        """Peak Cash Trough (row 11) and Trough Month (row 12) come from the root of
        the scenario result, not from `summary` — a wiring mistake there would write
        the wrong metric silently. Columns B/C/D = realistic/optimistic/pessimistic.
        """
        summary_ws = wb["Summary"]
        assert summary_ws["A11"].value == "Peak Cash Trough"
        assert summary_ws["A12"].value == "Trough Month"
        for col, scenario in (("B", "realistic"), ("C", "optimistic"), ("D", "pessimistic")):
            assert summary_ws[f"{col}11"].value == scenarios[scenario]["trough_value"]
            assert summary_ws[f"{col}12"].value == scenarios[scenario]["trough_month"]

    def test_summary_subtraction_chain_foots(self, wb, scenarios):
        """Drift guard, mirroring tests/test_api.py::test_line_items_reconcile_to_net_cash.

        The Summary tab reads as a subtraction chain. Net Revenue plus the four
        (already negative) cost rows below it must equal Net Cash Impact — Year 1.
        If it doesn't, the tab quietly presents arithmetic that doesn't work in
        front of a CFO. Rows: 4 = Net Revenue, 5 = Upfront, 6 = COGS,
        7 = Ops Overhead, 8 = Uncollected, 9 = Net Cash Impact.
        """
        summary_ws = wb["Summary"]
        for col in ("B", "C", "D"):
            chain = sum(summary_ws[f"{col}{row}"].value for row in range(4, 9))
            net = summary_ws[f"{col}9"].value
            assert abs(chain - net) < 0.01, (
                f"Column {col}: rows 4–8 sum to {chain}, Net Cash Impact is {net}"
            )


# ---------------------------------------------------------------------------
# Per-scenario sheet deduction sign (I6)
# ---------------------------------------------------------------------------

class TestScenarioSheetDeductions:

    def test_deduction_cells_are_negative(self, wb, scenarios):
        """Column C (Deductions) in per-scenario sheets must hold negative values.

        The neg_currency number format renders positives black and negatives red.
        A positive deduction value would silently render black, hiding the cost.
        """
        for scenario_name in ("Realistic", "Optimistic", "Pessimistic"):
            ws = wb[scenario_name]
            month_count = len(scenarios[scenario_name.lower()]["months"])
            for m_idx in range(month_count):
                row = m_idx + 2
                val = ws.cell(row, 3).value
                assert val < 0, (
                    f"{scenario_name} row {row} deduction is {val} — must be negative "
                    "for neg_currency format to render it red"
                )


# ---------------------------------------------------------------------------
# Visitor-facing text carries no em or en dashes (DECISIONS 2026-12-01)
# ---------------------------------------------------------------------------

class TestNoDashesInWorkbook:

    def test_no_em_or_en_dash_in_any_cell_or_footer(self, wb):
        """The downloaded workbook is visitor-facing copy, so the page's dash rule
        applies to every string cell and every sheet footer."""
        dashes = ("\u2014", "\u2013")
        for ws in wb.worksheets:
            for row in ws.iter_rows():
                for cell in row:
                    if isinstance(cell.value, str):
                        assert not any(d in cell.value for d in dashes), (
                            f"{ws.title}!{cell.coordinate}: {cell.value!r}"
                        )
            for part in (ws.oddFooter.left, ws.oddFooter.center, ws.oddFooter.right):
                assert not any(d in (part.text or "") for d in dashes), (
                    f"{ws.title} footer: {part.text!r}"
                )
