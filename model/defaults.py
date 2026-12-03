"""Retailer parameter defaults and the Cinderhaven validated fixture."""

WEEKS_PER_MONTH = 52 / 12  # exact average weeks per calendar month (was 4.33 — rounded, off by $384/yr)

RETAILER_DEFAULTS = {
    "walmart": {
        "payment_lag_months": 1,            # NET-30 — validated by $28M specialty food operator
        "trade_spend_rate": 0.12,
        "chargeback_rate_learning": 0.12,   # months 1-3
        "chargeback_rate_steady": 0.01,     # months 4-12
        "new_store_allowance_per_sku_per_door": 10.00,
        "slotting_per_sku": 0.00,
        "units_per_case": 12,  # ASSUMPTION: canon has no case pack for these SKUs; one case per SKU per door (owner, 2026-12-01)
        "broker_commission_rate": 0.05,
        "ops_overhead_monthly": 3232.00,    # $38,784/yr account management
    },
    "whole_foods": {
        "payment_lag_months": 1,
        "trade_spend_rate": 0.10,
        "chargeback_rate_learning": 0.03,
        "chargeback_rate_steady": 0.01,
        "new_store_allowance_per_sku_per_door": 0.00,
        "slotting_per_sku": 5000.00,
        "units_per_case": 4,
        "broker_commission_rate": 0.05,
        "ops_overhead_monthly": 1500.00,
    },
    "costco": {
        "payment_lag_months": 1,
        "trade_spend_rate": 0.06,
        "chargeback_rate_learning": 0.04,
        "chargeback_rate_steady": 0.01,
        "new_store_allowance_per_sku_per_door": 0.00,
        "slotting_per_sku": 0.00,
        "units_per_case": 2,
        "broker_commission_rate": 0.05,
        "ops_overhead_monthly": 3500.00,
    },
    "regional_chain": {
        "payment_lag_months": 1,
        "trade_spend_rate": 0.08,
        "chargeback_rate_learning": 0.03,
        "chargeback_rate_steady": 0.005,
        "new_store_allowance_per_sku_per_door": 3.00,
        "slotting_per_sku": 1500.00,
        "units_per_case": 12,
        "broker_commission_rate": 0.05,
        "ops_overhead_monthly": 1000.00,
    },
}

SCENARIO_MULTIPLIERS = {
    "optimistic":  {"velocity": 1.2, "chargeback_rate": 0.7},
    "realistic":   {"velocity": 1.0, "chargeback_rate": 1.0},
    "pessimistic": {"velocity": 0.6, "chargeback_rate": 1.5},
}

# Cinderhaven case-study figures. These ARE the model's own output for the
# Cinderhaven inputs (calculate_scenario on CINDERHAVEN_INPUTS, realistic scenario):
# not an external target the model is fitted to. Used for all case-study copy and displays.
# The regression test in tests/test_calculator.py pins gross revenue, net cash impact,
# AND the peak trough (value + month) so copy and model cannot drift apart.
# Inputs (owner ruling, 2026-12-01): 4 SKUs x 400 doors, 2.0 units/SKU/door/week,
# wholesale $3.83 (canon: CY2025 B2B revenue / units), COGS $2.20 (42.6% margin as computed).
# Free fills are one 12-unit case per SKU per door: an assumption, since canon has no case pack.
#   payment_lag_months=1 (NET-30 terms)
#   ops_overhead_monthly=3232 ($38,784/yr account management; unchanged by the door cut)
# Line items are rounded to whole dollars as printed; the rounded rows sum to the printed total.
CINDERHAVEN_VALIDATED = {
    "gross_revenue_year1": 637_312,
    "upfront_allowances": -16_000,
    "free_fills": -42_240,
    "trade_spend": -76_477,
    "learning_curve_chargebacks": -19_119,
    "ongoing_deductions": -4_780,
    "ops_overhead": -38_784,
    "cash_collection_lag": -43_550,
    "broker_commission": -31_866,
    "cogs": -366_080,
    "net_cash_impact_year1": -1_583.89,   # prints -$1,584
    # Peak trough is structurally Month 1: upfront costs (free fills + allowances)
    # land pre-launch and no cash arrives until Month 2, so the cumulative position
    # is deepest immediately, then climbs back each month.
    "peak_cash_trough": -91_978.67,        # prints -$91,979
    "peak_cash_trough_month": 1,
    # Working-capital timing vs P&L. The -$1,584 year-1 ending position sits near zero
    # only because the Month-12 net invoice ($43,550) is collected in Month 13, one
    # month outside the 12-month window. Counting it, Year 1 earns $41,966 and the
    # account runs cash-positive in steady state. Pinned by test.
    "outstanding_receivable_month12": 43_549.65,   # net invoice still uncollected at year end
    "year1_pl_ex_timing": 41_965.76,               # net_cash_impact + outstanding receivable
}
