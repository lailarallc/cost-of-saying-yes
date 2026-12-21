# cost-of-saying-yes — Decisions Log

Permanent record of choices that should survive session turnover.
If a decision is reversed, strike it through and add the replacement
below — don't delete.

---

## Format

Each entry:
- **Date** — when decided
- **Decision** — one sentence, imperative voice
- **Why** — the reasoning, including what was tried and rejected
- **Scope** — what this applies to (file, chunk, deliverable, or "global")
- **Do not** — explicit anti-instructions, if any

---

## Architecture & Pipeline

### 2026-05-26 — Do not start building until problem validation conversation is complete
- **Why:** /office-hours revealed no direct contact with anyone who's lived a major retailer launch. The brief's assumptions (chargeback rates, payment terms, retailer-specific cost parameters, decision-process) need one real conversation to confirm before investing 2-3 weeks of build time. Starting without validation risks building the wrong thing — wrong format, wrong assumptions, wrong primary goal.
- **Scope:** Global — applies to all build work on this project
- **Do not:** Start coding the financial model, UI, or Excel model until the validation conversation has happened and findings are logged in HANDOFF.md.
- **Status:** Resolved — validated by $28M specialty food operator (maple syrup brand). Numbers confirmed credible. Build gates passed.

### 2026-05-26 — Use FastAPI (not Flask) for the Python backend
- **Why:** FastAPI gives automatic API docs, cleaner JSON handling, and less boilerplate than Flask. Flask adds no value for this use case — it's a simple API serving a single-page frontend. FastAPI is the better default for new Python API projects.
- **Scope:** app.py and all backend route definitions
- **Do not:** Use Flask. Do not introduce both — pick one and stay consistent.

### 2026-05-26 — Use Plotly.js (not D3) for the cash flow chart
- **Why:** Plotly.js produces CFO-quality charts out of the box with minimal custom JS. D3 would give more control but adds days of work for marginal visual gain on a solo 2–3 week build. The centerpiece chart is a line chart showing cumulative cash position — Plotly handles this cleanly.
- **Scope:** All charts in the HTML/JS frontend
- **Do not:** Use D3. Do not use Chart.js (insufficient control for the Lailara design system tokens).

### 2026-05-27 — CORS defaults to production-restrictive; development mode requires explicit env var
- **Why:** Inverting the default (from `"development"` fallback to `"production"` fallback) ensures a fresh deploy is never accidentally open. The restrictive allow-list (`["https://launch-cost.lailarallc.com"]`) is active unless `ENVIRONMENT=development` is set explicitly.
- **Scope:** `app.py` CORS configuration. Applies to any future environment-gating in this project.
- **Do not:** Change the `os.getenv("ENVIRONMENT", "production")` default to `"development"` — that would open CORS on every cold deploy where the env var is absent.

### 2026-05-27 — Dev server starts via `python -m uvicorn`, not bare `uvicorn`
- **Why:** `uvicorn` is not on the Windows PATH directly — it's installed inside the Python environment and only reachable via the module system. Bare `uvicorn` returns ENOENT. Codified in `.claude/launch.json` for `preview_start`.
- **Scope:** `.claude/launch.json`, any local dev startup docs or scripts.
- **Do not:** Use `runtimeExecutable: "uvicorn"` in launch.json or write `uvicorn app:app` in shell scripts — it fails on Windows without explicit venv activation.

---

## Data & Schema

### 2026-05-27 — Walmart defaults back-solved from Cinderhaven validated numbers
- **Why:** `units_per_case = 40` and `chargeback_rate_learning = 0.12` were derived by back-solving from the $28M operator-confirmed fixture, not estimated. Using round-number guesses (4 units/case, 3% chargebacks) produces a trough significantly off from validated numbers.
- **Scope:** `model/defaults.py` — Walmart retailer defaults
- **Do not:** Change these values without re-validating against the Cinderhaven fixture numbers. Do not simplify to 4 units/case or 3% learning chargebacks.

### 2026-05-27 — Return all three scenarios in a single API call
- **Why:** The scenario toggle is a client-side operation — switching optimistic/realistic/pessimistic updates the chart instantly without a server round trip. Computing all three at once is cheap on the server (~3ms); making three sequential requests would be slower and would flash the UI between each switch.
- **Scope:** `POST /api/calculate` response shape and `static/app.js` state model
- **Do not:** Split into three separate endpoints or add a `scenario` parameter to the calculate endpoint. All three come back together, always.

### 2026-05-26 — Python model returns a defined JSON contract to the frontend
- **Why:** The deduction lag model is stateful across months — Month 3's cash receipt depends on Month 1's invoice minus Month 1–2 deductions. Defining the contract before writing frontend code prevents having to reshape the data structure mid-build.
- **Scope:** API response from app.py to index.html
- **Do not:** Start writing frontend chart code before the JSON contract is defined and agreed on. The contract must include at minimum: months array, gross_revenue, cash_received, cumulative_cash_position, break_even_month.

---

### 2026-05-27 — Excel cost rows must be stored as negative numbers in the summary dict
- **Why:** The `neg_currency` openpyxl number format (`"$"#,##0;[Red]("$"#,##0)`) applies red color and parentheses only to numerically negative values. Cost fields stored as positive numbers render in black with no error — the bug is invisible unless you open the workbook. The convention is: positive = inflow, negative = outflow.
- **Scope:** `model/calculator.py` summary dict and `model/excel.py` cost row rendering.
- **Do not:** Store cost fields as `abs()` values and rely on the number format for sign. If adding a new cost line to the summary, negate it at the source in `calculator.py`.

### 2026-05-27 — Shared test constants live in root conftest.py, not tests/conftest.py
- **Why:** pytest adds the rootdir to `sys.path`, not the `tests/` subdirectory. A `conftest.py` inside `tests/` is auto-executed by pytest but not importable as a module — `from conftest import X` raises `ModuleNotFoundError`. The root-level `conftest.py` sits on the same path as `app.py` and `model/`, so imports resolve correctly from all test files.
- **Scope:** All test infrastructure in this project. Applies any time a shared constant or fixture needs to be imported directly (not just auto-used via pytest fixture injection).
- **Do not:** Place importable shared test data in `tests/conftest.py`. It will fail at collection time with a cryptic import error, not at runtime.

### 2026-05-27 — Excel download uses hardcoded defaults, not user form inputs (MVP — resolved in Arc 4)
- **Why:** The download button was an `<a href>` tag — it couldn't POST the current form state to the server.
- **Resolution (Arc 4):** Converted to `POST /api/download/excel` accepting `ScenarioInput` body. Frontend download button now sends current form state via fetch, receives blob, triggers download via object URL.

### 2026-05-27 — Binary file downloads use POST + blob object URL, not anchor href
- **Why:** Anchor `<a href>` can only GET — it can't carry form state. POST body → StreamingResponse → `res.blob()` → `URL.createObjectURL()` is the correct pattern for downloads that depend on user inputs.
- **Scope:** All file export endpoints in this project.
- **Do not:** Add `<a href="/api/download/...">` for any new file export. Always wire a button with a fetch handler.

### ~~2026-05-27 — Copy Pydantic validators verbatim into independent input models~~ (SUPERSEDED 2026-07-27)
- ~~**Why:** `CompareInput` duplicates `ScenarioInput`'s field validators rather than sharing them via a base class or mixin. Keeping validation self-contained makes each model independently testable and avoids coupling two endpoints that may diverge over time.~~
- ~~**Scope:** Any new input model added to `app.py`.~~
- ~~**Do not:** Extract shared validators into a base class to reduce duplication — the isolation benefit outweighs the DRY cost here.~~
- **Superseded by the 2026-07-27 entry below.** In practice the two models never diverged — they stayed byte-identical except `ScenarioInput.retailer` — so the duplication was pure drift risk (a bound tightened in one model but not the other) with no isolation benefit realized. Two independent code reviews flagged it.

### 2026-07-27 — Share launch-input validators via a `LaunchInputBase` model
- **Why:** Reverses the 2026-05-27 decision above. `ScenarioInput` and `CompareInput` now subclass `LaunchInputBase`, which holds the six shared fields and all their validators (`effective_broker_projection` included). `ScenarioInput` adds only `retailer` + `retailer_valid`; `CompareInput` adds nothing. Removes ~90 duplicated lines and makes it impossible for the two endpoints' input contracts to drift.
- **Scope:** `app.py` input models.
- **Do not:** Re-duplicate validators into a standalone model. If a field genuinely needs to differ between endpoints, override just that field/validator in the subclass — don't fork the whole model.

### 2026-07-27 — Breakeven velocity rounds UP to the nearest cent, never `round()`
- **Why:** The reported breakeven must itself net ≥ 0. Nearest-rounding (`round(hi, 2)`) can land a hair below the true crossover and report a velocity at which the model still loses money (2.53 nets −$51; 2.54 nets +$633). A breakeven that doesn't break even makes a CFO-credible tool contradict itself. `math.ceil(round(hi, 6) * 100) / 100` guarantees the figure clears zero. Pinned by `test_reported_breakeven_actually_breaks_even`.
- **Scope:** `model/calculator.py` `calculate_breakeven_velocity` and any future "minimum X to reach non-negative Y" solver.
- **Do not:** Switch back to `round()`/`floor` for the reported crossover. If precision changes, keep the round-UP direction and re-run the `net(breakeven) ≥ 0` test.

### 2026-07-28 — The Excel Summary block is a subtraction chain and must foot
- **Why:** Rows 4–9 read as a waterfall — Net Revenue less Upfront, COGS, Ops
  Overhead, and the receivable still uncollected at the 12-month mark, equals Net
  Cash Impact. A CFO will foot it, because that is the natural thing to do with a
  column of signed figures. It shipped missing two rows and summed to +$36,576
  against a stated −$36,320. The fix was to add the rows, not to relabel the block:
  relabelling asks the reader not to do the obvious thing. The uncollected-receivable
  row earns its place independently — roughly 94% of the Year-1 net is that timing
  artifact, which is the model's most interesting finding and appeared nowhere in
  the workbook before.
- **Scope:** `model/excel.py` `_build_summary_sheet` and the summary dict in
  `model/calculator.py`.
- **Do not:** Add a cost line to the summary dict without adding a matching Summary
  row, or vice versa. Pinned by `test_summary_subtraction_chain_foots`, which
  mirrors `test_api.py::test_line_items_reconcile_to_net_cash` — if either
  reconciliation test starts failing, the workbook is presenting arithmetic that
  does not work in front of a CFO.

### 2026-07-28 — The display layer prints model figures verbatim; it never re-rounds
- **Why:** `calculate_breakeven_velocity` rounds the crossover UP to the cent
  precisely so the reported figure itself nets ≥ 0. The frontend then applied
  `toFixed(1)` and displayed 2.5 — a velocity at which the model loses $2,104 —
  directly beneath a verdict saying the launch never turns cash-positive. Typing
  2.5 into the box produced "needs ~2.5 … above the current 2.5 assumption." A
  second rounding in the view silently discarded a guarantee the model was built
  to provide.
- **Scope:** `static/app.js` and any future view layer over this model. Applies to
  every model-computed figure, not just breakeven.
- **Do not:** Re-round, re-derive, or re-format a number's precision in the display
  layer. If a figure needs different precision, change it where it is computed so
  the guarantee and the display stay one thing.

### 2026-05-27 — /api/compare runs realistic scenario only, sorted best-to-worst by net cash Y1
- **Why:** A CFO scanning retailer options wants to see the most likely outcome, not optimistic/pessimistic variants — those belong in the per-retailer deep dive via `/api/calculate`. Sorting best-to-worst (highest `net_cash_impact_year1` first) surfaces the most favorable option immediately without requiring the reader to scan.
- **Scope:** `POST /api/compare` response shape and sort order.
- **Do not:** Add a `scenario` parameter to `/api/compare` — it would dilute the comparison's clarity. Do not sort ascending or alphabetically.

### 2026-05-28 — CSP allows unsafe-inline for styles because Plotly.js injects inline styles
- **Why:** Plotly.js injects inline styles at render time. Removing `unsafe-inline` from `style-src` breaks the chart silently — no console error, just unstyled or non-rendering output. `script-src` is locked to `'self'` only (see 2026-07-27 update); `unsafe-inline` is not allowed for scripts.
- **Scope:** `app.py` `security_headers` middleware, `Content-Security-Policy` header.
- **Do not:** Remove `'unsafe-inline'` from `style-src` to "tighten" the CSP without first verifying Plotly renders correctly in a browser. Do not add `'unsafe-inline'` to `script-src` — that would negate the XSS protection the CSP provides.
- **Update 2026-07-27:** `script-src` tightened from `'self' https://cdn.plot.ly` to `'self'` — Plotly is self-hosted (`static/plotly-basic.min.js`), so the CDN allowance was dead. Also added `base-uri 'none'`, `object-src 'none'`, and a `Strict-Transport-Security` header (defense-in-depth hardening from the code review).

---

## Visualization

### 2026-07-28 — The cash-flow chart layout carries no `transition`
- **Why:** A layout `transition` makes `Plotly.react` animate the existing DOM
  instead of re-rendering it, and it silently skips structural updates. Annotations
  keep their previous text and newly-required nodes are never created — so the
  trough caption and the break-even marker describe a chart the reader is no longer
  looking at, with no error anywhere. This shipped to production undocumented in
  `3fafa25` and survived two code-review passes before being caught in `fafff5e`.
  Trace values animate correctly throughout, which is precisely why it hides.
- **Scope:** `static/app.js` `buildLayout()`. Applies to any future Plotly surface
  in this project whose layout carries annotations or shapes.
- **Do not:** Add `transition` back for polish. The 350ms ease is not worth a chart
  that can display a stale figure. If animation is ever genuinely required, it must
  be paired with an explicit `Plotly.relayout` of annotations after every `react`,
  and with the render assertion in the solution doc wired into the `/qa` pass.
- **See:** `docs/solutions/ui-bugs/plotly-silent-render-failures-2026-07-28.md`

### 2026-07-28 — The cash-flow chart is vertical bars, and every bar is labeled
- **Why:** The design system's default for a time series is a vertical bar chart,
  and its chart rules make a per-point text label non-negotiable. A line chart
  cannot fit twelve labels below ~560px of chart width; the attempt to keep one
  produced a stride helper that silently dropped 7 of 12 labels on mobile — an
  undocumented exception buried in a function. Bars remove the constraint instead
  of working around it, and they read a trough better: depth and the zero crossing
  are visible as shape without consulting the axis.
- **Scope:** `static/app.js` `renderChart()`.
- **Do not:** Reintroduce any rule that drops, stridess, or conditionally hides
  labels. If labels stop fitting, change the rotation or the chart size — not the
  number of labels. Do not remove `constraintext: 'none'`: Plotly's default shrinks
  outside bar text to fit the bar, which at 375px scaled these to roughly 5px while
  still passing a collision check. `textangle: -90` is what actually creates the
  room; `constraintext` only stops Plotly from concealing the shortfall.
- **Do not:** Anchor the break-even caption to the break-even month's x. It lands in
  the strip of margin that bar labels spill into and collides on a late break-even.
  It is pinned top-left in paper coordinates; the red dashed line carries position.

---

## Output Formats

### 2026-07-28 — Solution docs in this repo omit the `component` frontmatter field
- **Why:** The `ce-compound` schema's `component` enum is Rails-specific
  (`rails_view`, `frontend_stimulus`, `hotwire_turbo`, `service_object`, …). This
  project is FastAPI + vanilla JS with no Rails and no Stimulus. `frontend_stimulus`
  is the closest value and is actively misleading — a future reader grepping for
  Stimulus code would land on a Plotly bug. Omitting the field is honest; picking a
  wrong value is not, and the first solution doc sets the pattern for every one
  after it.
- **Scope:** `docs/solutions/**` frontmatter. All other required schema fields are
  still written.
- **Do not:** Fill `component` with a plausible-looking Rails value to satisfy the
  schema. Do not edit the schema in the plugin cache to fix it — that path is
  overwritten on plugin update. If the enum should gain a `frontend_js` value, that
  is an upstream change to the compound-engineering plugin.



---

## Writing & Voice

[Voice, style, terminology decisions specific to this project]

### 2026-11-05: Retailer names render as the shared display labels
- **Why:** Owner rule (2026-11-05, lailara-website DECISIONS): on public surfaces a
  Cinderhaven dollar figure never shares a sentence, table row, chart label, card,
  tooltip or download row with a real trade-partner name. The default scenario is
  the Cinderhaven launch, so every retailer shown beside its figures uses the label
  from the vendored `reference/retailer_display_labels.json` (refreshed by
  `scripts/refresh_canonical.py`, enforced on text by `scripts/check_retailer_labels.py`).
- **Scope:** Display only. `app.py` `RETAILER_LABELS` reads the JSON (compare table);
  the dropdown option text in `static/index.html` repeats those labels and
  `tests/test_api.py` asserts they match; case-study prose and the
  `RETAILER_CONTEXT` callout use the lowercase label mid-sentence. Keys
  (`walmart`, `whole_foods`, `costco`), defaults and math are unchanged.
  `regional_chain` is a generic tier with no map entry and shows "Regional chain".
  The compare table sorts by net cash Y1, never by name.
- **Do not:** Put a real retailer or distributor name in rendered copy, the compare
  table, the dropdown or the Excel workbook. Edit the label in the platform's JSON
  and re-vendor, not in this repo.

### 2026-12-01: The trough is itemized from the model, and the page carries no em or en dashes
- **Why:** Owner request (2026-12-01). The verdict card gave the peak financing
  need with nothing behind it, and the verdict line said the launch "does not turn
  cash-positive within Year 1" while the case study says Year 1 nets to about
  -$2,208 once the uncollected Month-12 invoice is backed out.
- **Scope:** `calculate_scenario` returns `trough_breakdown` (allowances, slotting,
  free fills, COGS and overhead through the trough month, less cash collected),
  tested to sum to `trough_value` for every retailer, scenario and a velocity
  spread. The card shows non-zero rows. The verdict line splits the Month-12
  balance into the uncollected part and the net excluding it. Footnote says
  "fictional company" and "synthetic dataset". Rendered copy (HTML and user-facing
  JS strings) has no em or en dashes; code comments were left alone.
- **Calls made without asking (for review):** the breakdown generalizes past Month
  1 (multi-month COGS/overhead plus a "Cash collected" row) because other inputs
  put the trough at Month 12; the dash sweep covered the whole rendered page, not
  only the edited lines, because the owner stated the rule for the page; the empty
  compare-table break-even cell reads "Not in Year 1".
- **Do not:** Hard-code the breakdown figures in HTML. Do not change the $1.00
  default wholesale price without the owner's ruling: it moves $499,200, -$36,320
  and -$156,352, which are canon registry rows quoted across the fleet.

### 2026-12-01: Default launch example moves to the canon price

- **Decision (owner ruling, 2026-12-01):** the Cinderhaven example is 4 SKUs x 400
  doors at 2.0 units/SKU/door/week, wholesale $3.83 (CY2025 B2B revenue / units),
  COGS $2.20. The margin prints as it computes, 42.6%. Free fills stay one case per
  SKU per door; the national mass retailer's `units_per_case` goes from 40 to 12.
- **Why:** 1,200 doors was nearly twice the brand's 640-door footprint, and $1.00
  was not the canon price. The 40-unit case had been back-solved to hit $86,400.
- **Result:** gross $637,312, net cash -$1,584 (model -$1,583.89), trough -$91,979
  (model -$91,978.67), Month 1. Counting the $43,550 Month-12 receivable, Year 1
  earns $41,966. Breakeven velocity 2.04. The case study now says that.
- **Calls made without asking (for review):** canon holds no case pack for these
  SKUs, so 12 is labelled on the page as an assumption. Ops overhead stays
  $3,232/month at 400 doors (no ruling moved it). The verdict line now reads
  "with $X invoiced and not yet collected" because "of that" was false once the
  receivable exceeded the balance. The live line-item table rounds rows by largest
  remainder so whole-dollar rows foot to the whole-dollar net (optimistic and
  pessimistic missed by $1 otherwise). The API footing test allows half a cent per
  row, the cent rounding it actually carries.
- **Superseded:** the 2026-12-01 "Do not change the $1.00 default" line above.

### 2026-12-02: Any change to a file in static/ bumps its version in index.html

- **Why:** live assets are cached for 4 hours, and this has now gone wrong twice (FAILURES 2026-06-23, 2026-12-02).
- **Scope:** every asset index.html loads: `style.css`, `app.js`, `plotly-basic.min.js`.
- **Do not:** deploy a changed asset under its old version, or with no version.

### 2026-12-11: The dash rule covers every visitor-facing output, not only the page
- **Why:** the 2026-12-01 sweep covered the page; #4 covered API strings; the Excel workbook (Summary labels, footer) and the client report `<title>` still printed em dashes. HANDOFF 2026-12-01 listed the Excel labels as open.
- **Scope:** rendered HTML, user-facing JS strings, API labels and errors, every string cell and footer in the Excel download, and the client-mode report. Code comments and docstrings stay as they are.
- **Calls made without asking (for review):** labels read "Gross Revenue, Year 1" (the page's own form, "Where the money goes, Year 1"); separators read " | " (the page `<title>` form).
- **Do not:** add a visitor-facing string to any of the five surfaces above with U+2014 or U+2013. `tests/test_excel.py` scans the workbook; `test_client_mode.py` checks only the report title, so the report body is unguarded.

### 2026-12-11: Static Cinderhaven copy in index.html is pinned to the model by tests
- **Why:** HANDOFF 2026-07-28 named the drift risk twice; nothing guarded it.
- **Scope:** `TestStaticCaseStudyMatchesModel` covers the case-study table (each row within $1, rows foot to the net row, net and trough exact), the gap card, the verdict hero, and the verdict line's trough, Month-12 balance, receivable, receivable-adjusted net and projection.
- **Not covered:** "Month 1" wording, the case-study insight paragraph ($53,109 Month-1 invoice and later figures), and the JS-rendered trough breakdown.
- **Do not:** change a Cinderhaven figure in `index.html` without running `pytest tests`.

### 2026-12-11: CI runs tests/ in its own workflow
- **Why:** CI ran only `test_golden.py` and `test_client_mode.py`; 117 tests never gated a merge (code review, testing P2).
- **Call made without asking (for review):** a new `tests.yml`, not a wider `golden.yml`, so the golden gate keeps its base-deps-only contract. Python 3.13 matches the Dockerfile. Not yet run on GitHub (batch run does not push).

### 2026-12-11: Owner-class items left as they are (safe defaults)
- README footer kept. The README template's footer ("data hygiene and analytics consulting...") conflicts with the README's own ("fractional CFO and launch economics advisory...") and the page's (2026-12-09, "data hygiene and process hygiene"). Company story: owner call.
- ~~`requirements.txt` stays unpinned and `setup-flyctl@master` stays on the deploy path: dependency versions and the production path are not changed in a batch run.~~ Superseded 2026-12-12 (entry below).
- client-mode install URL and secret name unchanged; only the hint text changed.

### 2026-12-12: Requirements pinned to the locally resolved versions (NEEDS-YOU #31)
- **Why:** Owner approved pins with no version change. `fastapi[standard]==0.136.1`, `openpyxl==3.1.5` (requirements.txt), `pytest==8.4.2`, `httpx==0.28.1` (requirements-dev.txt): the versions in the local Python 3.13 environment where all 130 tests pass. A pip dry-run resolves them on Linux for Python 3.13 (Dockerfile, tests.yml) and the dev pair on 3.12 (golden, client-mode).
- **Call made without asking (for review):** "resolved" read as the local environment; the production image was not inspected (no live access), so if Fly had resolved a newer fastapi or openpyxl, the next deploy moves to these. Transitive deps (starlette, pydantic, uvicorn) stay unpinned. pip-audit not run (new tool).
- **Scope:** requirements files only. `setup-flyctl` is pinned on its own branch, `claude/pin-flyctl-2026-12-12` (tag 1.6 by SHA; see HANDOFF).

---

## Reversed / Superseded

When a decision is overturned:
1. Strike through the original entry above (don't delete)
2. Add a new entry below with the replacement decision
3. Note the link in both directions

This preserves the history of why something is the way it is.

## 2026-12-20 — Page footer uses the README footer line

Owner ruling (OPEN-ITEMS #9): static/index.html's footer now reads the README line ("data and process hygiene for data operations, AI auditing and training, and business intelligence"), replacing "data hygiene and process hygiene".

## 2026-12-20: pytest pin moves to 9.0.3

Supersedes the `pytest==8.4.2` part of the 2026-12-12 pins entry. Owner ruling (OPEN-ITEMS #72), to clear PYSEC-2026-1845. The other three pins stand.
