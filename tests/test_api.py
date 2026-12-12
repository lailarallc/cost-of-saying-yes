"""HTTP integration tests for the FastAPI endpoints.

Uses FastAPI's TestClient (wraps httpx) to exercise the full request/response
pipeline including Pydantic validation, calculator, and StreamingResponse —
without spinning up a real server.
"""

import pytest
from fastapi.testclient import TestClient

from app import app

client = TestClient(app)

# ---------------------------------------------------------------------------
# Shared fixture data
# ---------------------------------------------------------------------------

VALID_PAYLOAD = {
    "retailer": "walmart",
    "doors": 400,
    "skus": 4,
    "unit_price_wholesale": 3.83,
    "cogs_per_unit": 2.20,
    "velocity_units_per_door_per_week": 2.0,
    "broker_projection_year1": 637_312,
}


# ---------------------------------------------------------------------------
# POST /api/calculate — happy paths
# ---------------------------------------------------------------------------

class TestCalculateEndpoint:

    def test_returns_200_with_three_scenario_keys(self):
        """Valid payload must return 200 with all three scenarios plus the
        top-level breakeven_velocity sensitivity figure."""
        response = client.post("/api/calculate", json=VALID_PAYLOAD)
        assert response.status_code == 200
        data = response.json()
        assert set(data.keys()) == {
            "realistic", "optimistic", "pessimistic", "breakeven_velocity",
        }

    def test_breakeven_velocity_pinned(self):
        """Top-level breakeven_velocity must match the model — pins the sensitivity
        copy against drift. Cinderhaven needs 2.04 units/door/week to break even."""
        response = client.post("/api/calculate", json=VALID_PAYLOAD)
        assert response.status_code == 200
        assert response.json()["breakeven_velocity"] == 2.04

    def test_each_scenario_has_12_month_cumulative(self):
        """Every scenario's cumulative_cash_position must be a 12-element list."""
        response = client.post("/api/calculate", json=VALID_PAYLOAD)
        data = response.json()
        for scenario in ("realistic", "optimistic", "pessimistic"):
            assert len(data[scenario]["cumulative_cash_position"]) == 12, (
                f"Expected 12 months in {scenario}, "
                f"got {len(data[scenario]['cumulative_cash_position'])}"
            )

    def test_omitting_broker_projection_returns_200(self):
        """broker_projection_year1 is optional — omitting it must not cause a 422."""
        payload = {k: v for k, v in VALID_PAYLOAD.items() if k != "broker_projection_year1"}
        response = client.post("/api/calculate", json=payload)
        assert response.status_code == 200

    def test_line_items_reconcile_to_net_cash(self):
        """Drift guard: compute_line_items() re-derives the model's costs
        independently. Its line items must sum to net_cash_impact_year1 for every
        scenario — if they ever diverge, the breakdown table and the headline number
        would silently contradict each other."""
        data = client.post("/api/calculate", json=VALID_PAYLOAD).json()
        for scenario in ("realistic", "optimistic", "pessimistic"):
            items = data[scenario]["line_items"]
            total = round(sum(i["amount"] for i in items), 2)
            net = data[scenario]["summary"]["net_cash_impact_year1"]
            # each row is rounded to the cent, so the sum may differ by half a cent per row
            assert abs(total - net) <= 0.005 * len(items) + 1e-9, (
                f"{scenario}: line items sum to {total}, net cash is {net}"
            )

    def test_whole_foods_retailer_accepted(self):
        """whole_foods is a valid retailer key and must return 200."""
        payload = {**VALID_PAYLOAD, "retailer": "whole_foods"}
        response = client.post("/api/calculate", json=payload)
        assert response.status_code == 200

    def test_costco_retailer_accepted(self):
        """costco is a valid retailer key and must return 200 with valid cash flow."""
        payload = {**VALID_PAYLOAD, "retailer": "costco"}
        response = client.post("/api/calculate", json=payload)
        assert response.status_code == 200
        data = response.json()
        assert len(data["realistic"]["cumulative_cash_position"]) == 12

    def test_regional_chain_retailer_accepted(self):
        """regional_chain is a valid retailer key and must return 200 with valid cash flow."""
        payload = {**VALID_PAYLOAD, "retailer": "regional_chain"}
        response = client.post("/api/calculate", json=payload)
        assert response.status_code == 200
        data = response.json()
        assert len(data["realistic"]["cumulative_cash_position"]) == 12


# ---------------------------------------------------------------------------
# POST /api/calculate — validation rejections
# ---------------------------------------------------------------------------

class TestCalculateValidation:

    def test_doors_zero_returns_422(self):
        """doors=0 must be rejected by Pydantic validation."""
        response = client.post("/api/calculate", json={**VALID_PAYLOAD, "doors": 0})
        assert response.status_code == 422

    def test_cogs_greater_than_price_returns_422(self):
        """COGS >= wholesale price must be rejected."""
        response = client.post(
            "/api/calculate",
            json={**VALID_PAYLOAD, "cogs_per_unit": 4.50},
        )
        assert response.status_code == 422

    def test_invalid_retailer_returns_422(self):
        """An unknown retailer key must be rejected."""
        response = client.post(
            "/api/calculate",
            json={**VALID_PAYLOAD, "retailer": "target"},
        )
        assert response.status_code == 422


# ---------------------------------------------------------------------------
# POST /api/download/excel
# ---------------------------------------------------------------------------

class TestDownloadExcelEndpoint:

    def test_returns_200(self):
        response = client.post("/api/download/excel", json=VALID_PAYLOAD)
        assert response.status_code == 200

    def test_content_type_is_xlsx(self):
        response = client.post("/api/download/excel", json=VALID_PAYLOAD)
        assert (
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            in response.headers["content-type"]
        )

    def test_content_disposition_is_attachment(self):
        response = client.post("/api/download/excel", json=VALID_PAYLOAD)
        cd = response.headers["content-disposition"]
        assert "attachment" in cd
        assert "retailer-launch-model.xlsx" in cd

    def test_invalid_retailer_returns_422(self):
        response = client.post("/api/download/excel", json={**VALID_PAYLOAD, "retailer": "target"})
        assert response.status_code == 422

    def test_costco_download_returns_200(self):
        """costco retailer must return a non-empty xlsx response."""
        response = client.post("/api/download/excel", json={**VALID_PAYLOAD, "retailer": "costco"})
        assert response.status_code == 200
        assert len(response.content) > 0

    def test_workbook_reflects_posted_inputs(self):
        """Returned workbook must use posted inputs, not hardcoded defaults."""
        import io
        import openpyxl

        # Summary B2 = realistic gross revenue year 1.
        # doors=200 must produce half the revenue of doors=400.
        response_200 = client.post("/api/download/excel", json={**VALID_PAYLOAD, "doors": 200})
        response_400 = client.post("/api/download/excel", json=VALID_PAYLOAD)
        assert response_200.status_code == 200
        assert response_400.status_code == 200

        revenue_200 = openpyxl.load_workbook(io.BytesIO(response_200.content))["Summary"]["B2"].value
        revenue_400 = openpyxl.load_workbook(io.BytesIO(response_400.content))["Summary"]["B2"].value
        assert revenue_200 < revenue_400


# ---------------------------------------------------------------------------
# POST /api/compare
# ---------------------------------------------------------------------------

COMPARE_PAYLOAD = {k: v for k, v in VALID_PAYLOAD.items() if k != "retailer"}


class TestCompareEndpoint:

    def test_returns_200_with_four_retailers(self):
        """Valid payload returns 200 with retailers array of length 4."""
        response = client.post("/api/compare", json=COMPARE_PAYLOAD)
        assert response.status_code == 200
        data = response.json()
        assert len(data["retailers"]) == 4

    def test_each_entry_has_required_keys(self):
        """Every retailer entry must have key, label, trough_value, trough_month, break_even_month, net_cash_impact_year1."""
        response = client.post("/api/compare", json=COMPARE_PAYLOAD)
        data = response.json()
        required = {"key", "label", "trough_value", "trough_month", "break_even_month", "net_cash_impact_year1"}
        for entry in data["retailers"]:
            assert required <= set(entry.keys()), f"Missing keys in {entry}"

    def test_result_sorted_best_to_worst(self):
        """Retailers must be sorted by net_cash_impact_year1 descending."""
        response = client.post("/api/compare", json=COMPARE_PAYLOAD)
        data = response.json()
        values = [r["net_cash_impact_year1"] for r in data["retailers"]]
        assert values == sorted(values, reverse=True)

    def test_doors_zero_returns_422(self):
        response = client.post("/api/compare", json={**COMPARE_PAYLOAD, "doors": 0})
        assert response.status_code == 422

    def test_cogs_greater_than_price_returns_422(self):
        response = client.post("/api/compare", json={**COMPARE_PAYLOAD, "cogs_per_unit": 4.50})
        assert response.status_code == 422

    def test_non_numeric_velocity_returns_422(self):
        response = client.post("/api/compare", json={**COMPARE_PAYLOAD, "velocity_units_per_door_per_week": "fast"})
        assert response.status_code == 422

    def test_all_four_retailer_keys_present(self):
        """Response must include walmart, whole_foods, costco, regional_chain."""
        response = client.post("/api/compare", json=COMPARE_PAYLOAD)
        data = response.json()
        keys = {r["key"] for r in data["retailers"]}
        assert keys == {"walmart", "whole_foods", "costco", "regional_chain"}

    def test_labels_come_from_shared_display_map(self):
        """2026-11-05 rule: the compare table shows the shared display label, never
        the real retailer name, beside its dollar figures."""
        import json
        from pathlib import Path
        shared = json.loads((Path(__file__).resolve().parent.parent / "reference"
                             / "retailer_display_labels.json").read_text(encoding="utf-8"))
        real_names = {v["name"] for v in shared["retailers"].values() if v["name"] != v["label"]}
        expected = {
            "walmart": shared["retailers"]["RET-WALMART"]["label"],
            "whole_foods": shared["retailers"]["RET-WHOLEFOODS"]["label"],
            "costco": shared["retailers"]["RET-COSTCO"]["label"],
            "regional_chain": "regional chain",
        }
        data = client.post("/api/compare", json=COMPARE_PAYLOAD).json()
        for r in data["retailers"]:
            assert r["label"].lower() == expected[r["key"]]
            assert r["label"] not in real_names

    def test_dropdown_options_match_display_labels(self):
        """The static retailer dropdown must show the same labels the API serves."""
        import re
        from pathlib import Path
        from app import RETAILER_LABELS
        html = (Path(__file__).resolve().parent.parent / "static" / "index.html").read_text(encoding="utf-8")
        options = dict(re.findall(r'<option value="(\w+)"[^>]*>([^<]+)</option>', html))
        assert options == RETAILER_LABELS


# ---------------------------------------------------------------------------
# GET /api/health
# ---------------------------------------------------------------------------

class TestHealthEndpoint:

    def test_returns_200_with_ok_status(self):
        response = client.get("/api/health")
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}


# ---------------------------------------------------------------------------
# Static Cinderhaven copy in index.html must agree with the model
# ---------------------------------------------------------------------------

class TestStaticCaseStudyMatchesModel:
    """The Case Study tab and the pre-rendered verdict hard-code the Cinderhaven
    figures in HTML, while the Live Model renders them from the API. Nothing tied
    the two together (HANDOFF 2026-07-28), so a model change could leave the case
    study printing stale numbers. These tests pin the HTML to the model."""

    @staticmethod
    def _html():
        from pathlib import Path
        return (Path(__file__).resolve().parent.parent / "static" / "index.html").read_text(encoding="utf-8")

    @staticmethod
    def _dollars(text):
        """'−$16,000' -> -16000 (the page uses U+2212 for minus)."""
        sign = -1 if text.strip()[0] in "\u2212-" else 1
        return sign * int(text.replace("\u2212", "").replace("-", "").replace("$", "").replace(",", "").strip())

    def _model(self):
        data = client.post("/api/calculate", json=VALID_PAYLOAD).json()["realistic"]
        return data["line_items"], data["summary"]["net_cash_impact_year1"], data["trough_value"]

    def test_case_study_table_rows_match_line_items(self):
        import re
        html = self._html()
        table = re.search(r'<table class="cs-table">(.*?)</table>', html, re.S).group(1)
        amounts = [
            self._dollars(re.sub(r"<[^>]+>", "", a))
            for a in re.findall(r'<td class="cs-table-amount[^"]*">(.*?)</td>', table, re.S)
        ]
        items, net, trough = self._model()
        # rows, then the net total, then the peak trough
        assert len(amounts) == len(items) + 2, amounts
        for shown, item in zip(amounts, items):
            # whole-dollar rows are rounded by largest remainder, so each row is
            # within $1 of the model's cent figure
            assert abs(shown - item["amount"]) < 1, (item["label"], shown, item["amount"])
        assert sum(amounts[:-2]) == amounts[-2], "case study rows do not foot to the net row"
        assert amounts[-2] == round(net)
        assert amounts[-1] == round(trough)

    def test_gap_card_and_verdict_hero_match_model(self):
        import re
        html = self._html()
        _, net, trough = self._model()
        gross = VALID_PAYLOAD["broker_projection_year1"]
        gap = [self._dollars(v) for v in re.findall(r'<div class="cs-gap-value[^"]*">([^<]+)</div>', html)]
        assert gap == [gross, round(trough)]
        hero_broker = re.search(r'id="verdict-broker-value">([^<]+)<', html).group(1)
        hero_trough = re.search(r'id="verdict-trough-value">([^<]+)<', html).group(1)
        assert self._dollars(hero_broker) == gross
        assert self._dollars(hero_trough) == round(trough)
        line = re.search(r'id="verdict-line">(.*?)</p>', html, re.S).group(1)
        assert f"${abs(round(trough)):,}" in line
        assert f"\u2212${abs(round(net)):,}" in line
        # the receivable still owed at Month 12, and the Year 1 net once it is counted
        data = client.post("/api/calculate", json=VALID_PAYLOAD).json()["realistic"]
        uncollected = -data["summary"]["uncollected_at_year_end"]
        flat = " ".join(line.split())
        assert f"${round(uncollected):,} invoiced and not yet collected" in flat
        assert f"Year 1 nets to ${round(net + uncollected):,}" in flat
        assert f"The ${gross:,} projection" in flat
