/* cost-of-saying-yes — main app JS (live model) */

'use strict';

// ── State ──────────────────────────────────────────────────────────────────
let currentData = null;        // all three scenario results from the API
let activeScenario = 'realistic';
let brokerProvided = true;     // did the user enter a broker figure, or is the left column the modeled gross?
let chartInitialized = false;       // tracks whether Plotly.newPlot has been called
let resizeListenerAttached = false; // ensures the resize listener is added exactly once
let calcSeq = 0;                    // monotonic id — drops stale /api/calculate responses

// The Cinderhaven worked example — the tool loads pre-filled with this so it is
// never an empty form. "Reset to example" restores it.
const EXAMPLE_INPUTS = {
  retailer: 'walmart',
  doors: '400',
  skus: '4',
  unit_price_wholesale: '3.83',
  cogs_per_unit: '2.20',
  velocity: '2.0',
  broker_projection: '637312',
};

const LIVE_INPUT_IDS = [
  'retailer', 'doors', 'skus', 'unit_price_wholesale',
  'cogs_per_unit', 'velocity', 'broker_projection',
];

// ── Retailer context callout ───────────────────────────────────────────────
const RETAILER_CONTEXT = {
  walmart:        'Net-30 payment terms, 12% trade spend in months 1 to 3, and free fills (1 case/SKU/door) before any revenue arrives.',
  whole_foods:    'No new-store allowances, but $5,000 slotting per SKU is due at listing. Distributor A\'s 30-day terms ease the cash cycle relative to the national mass retailer.',
  costco:         'No slotting, low 6% trade spend, 30-day terms, but $3,500/mo operational overhead and 2-unit packs change the per-door economics significantly.',
  regional_chain: 'Lower volume, more forgiving terms: $1,500 slotting per SKU, 8% trade spend, and under 1% steady-state deductions.',
};

function updateRetailerContext(value) {
  const el = document.getElementById('retailer-context');
  if (el) el.textContent = RETAILER_CONTEXT[value] || '';
}

// ── Live-state flag ─────────────────────────────────────────────────────────
function setLive(state) {
  const el = document.getElementById('live-flag');
  if (!el) return;
  el.classList.remove('stale');
  if (state === 'calc') {
    el.textContent = 'Updating…';
  } else if (state === 'offline') {
    el.textContent = 'Couldn’t reach the server. Showing last result';
    el.classList.add('stale');
  } else {
    el.textContent = 'Live · updates as you type';
  }
}

// ── Small utilities ─────────────────────────────────────────────────────────
function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function setFieldError(fieldId, msg) {
  const el = document.getElementById(`${fieldId}-error`);
  if (el) el.textContent = msg;
}

function clearFieldErrors() {
  document.querySelectorAll('.field-error').forEach(el => { el.textContent = ''; });
}

// ── Fetch helpers (shared by calculate / compare / download) ────────────────
function buildPayload(v, { includeRetailer = true } = {}) {
  const payload = {
    doors: v.doors,
    skus: v.skus,
    unit_price_wholesale: v.price,
    cogs_per_unit: v.cogs,
    velocity_units_per_door_per_week: v.velocity,
  };
  if (includeRetailer) payload.retailer = v.retailer;
  if (v.broker !== null) payload.broker_projection_year1 = v.broker;
  return payload;
}

function parseErrorDetail(errBody, status) {
  return Array.isArray(errBody.detail)
    ? errBody.detail.map(d => d.msg).join('; ')
    : (errBody.detail || `Server error (${status})`);
}

// POST JSON with a 30s abort timeout. Returns { promise, done }; call done() in a
// finally block to clear the timer once the response body has been consumed.
function timedFetch(url, payload) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30_000);
  const promise = fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: controller.signal,
  });
  return { promise, done: () => clearTimeout(timeoutId) };
}

// ── Currency formatters ───────────────────────────────────────────────────
function formatCurrency(n) {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) {
    const kVal = (abs / 1_000).toFixed(0);
    if (Number(kVal) >= 1000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
    return `${sign}$${kVal}K`;
  }
  return `${sign}$${abs.toFixed(0)}`;
}

function formatTableCurrency(n) {
  const abs = Math.abs(n);
  const s = '$' + abs.toLocaleString('en-US', { maximumFractionDigits: 0 });
  return n < 0 ? '−' + s : s;
}

// ── HTML escaping ─────────────────────────────────────────────────────────
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ── Verdict hero (the live answer) ──────────────────────────────────────────
function buildVerdictLine(d) {
  const trough = d.trough_value;
  const net    = d.summary.net_cash_impact_year1;
  const broker = d.summary.broker_projection_year1;

  if (trough >= 0) {
    return `This launch never runs cash-negative: no working-capital gap in Year 1. ` +
           `Net Year 1 cash impact lands at <strong>${formatTableCurrency(net)}</strong>.`;
  }

  let s = `You'd need <strong>${formatTableCurrency(Math.abs(trough))}</strong> in working ` +
          `capital to fund this launch, deepest in Month ${d.trough_month}, before the ` +
          `payment terms catch up.`;
  if (d.break_even_month) {
    s += ` It turns cash-positive by Month ${d.break_even_month}.`;
  } else {
    // The Month-12 balance mixes a real shortfall with receivables that simply
    // land after the window. Separate them so the line agrees with the model.
    const uncollected = Math.abs(d.summary.uncollected_at_year_end);
    if (uncollected > 0) {
      const cum = d.cumulative_cash_position;
      const lastMonthDelta = cum[cum.length - 1] - cum[cum.length - 2];
      s += ` The running balance is still <strong>${formatTableCurrency(net)}</strong> at ` +
           `Month 12, with ${formatTableCurrency(uncollected)} invoiced and not yet ` +
           `collected. Counting that receivable, Year 1 nets to ${formatTableCurrency(net + uncollected)}`;
      s += lastMonthDelta > 0
        ? `, and in steady state the account adds cash every month.`
        : `, and the account is still losing cash each month at Month 12.`;
    } else {
      s += ` It does not turn cash-positive within Year 1.`;
    }
  }
  if (brokerProvided) {
    s += ` The ${formatTableCurrency(broker)} projection never shows the trough.`;
  }
  return s;
}

// What the trough is made of, itemized under the trough figure. Rows come from
// the model's trough_breakdown (costs negative, collections positive) and sum to
// trough_value; zero rows are omitted.
function renderTroughBreakdown(d) {
  const el = document.getElementById('trough-breakdown');
  if (!el) return;
  el.replaceChildren();
  if (d.trough_value >= 0 || !d.trough_breakdown) return;

  const m = d.trough_month;
  const span = m === 1 ? 'one month' : `${m} months`;
  const b = d.trough_breakdown;
  const rows = [
    ['Upfront allowances', b.upfront_allowances],
    ['Slotting fees', b.slotting],
    ['Free fills', b.free_fills],
    [`COGS, ${span}`, b.cogs],
    [`Overhead, ${span}`, b.ops_overhead],
    [`Cash collected by Month ${m}`, b.cash_collected],
  ].filter(([, v]) => Math.round(v) !== 0);
  rows.push(['Total', d.trough_value]);

  rows.forEach(([label, value], i) => {
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = formatTableCurrency(value);
    if (i === rows.length - 1) {
      dt.className = 'tb-total';
      dd.className = 'tb-total';
    }
    el.append(dt, dd);
  });
}

function updateVerdict(scenario) {
  const d = currentData[scenario];
  const summary = d.summary;

  const brokerLabelEl = document.getElementById('verdict-broker-label');
  const brokerValueEl = document.getElementById('verdict-broker-value');
  const brokerSubEl   = document.getElementById('verdict-broker-sub');
  const troughValueEl = document.getElementById('verdict-trough-value');
  const troughSubEl   = document.getElementById('verdict-trough-sub');
  const lineEl        = document.getElementById('verdict-line');

  // When no broker figure is entered, the left column is the model's OWN gross
  // revenue — label it as such so it is not passed off as an independent number.
  if (brokerProvided) {
    brokerLabelEl.textContent = "Broker's Projection";
    brokerSubEl.textContent = 'Year 1 gross revenue';
  } else {
    brokerLabelEl.textContent = 'Modeled Gross Revenue';
    brokerSubEl.textContent = 'No broker figure entered';
  }
  brokerValueEl.textContent = formatTableCurrency(summary.broker_projection_year1);

  const trough = d.trough_value;
  troughValueEl.textContent = formatTableCurrency(trough);
  troughValueEl.classList.toggle('verdict-value--red', trough < 0);
  troughSubEl.textContent = trough < 0
    ? `Working capital at the trough, Month ${d.trough_month}`
    : 'No working-capital gap in Year 1';

  renderTroughBreakdown(d);
  lineEl.innerHTML = buildVerdictLine(d);
}

// ── Breakeven-velocity sensitivity note ─────────────────────────────────────
// Phrased against the current velocity input. breakeven_velocity is a top-level,
// model-computed figure for the realistic scenario (null if it never breaks even).
function updateSensitivity() {
  const el = document.getElementById('verdict-sensitivity');
  if (!el || !currentData) return;

  const breakeven = currentData.breakeven_velocity;   // number or null
  const current = parseFloat(document.getElementById('velocity').value);

  if (breakeven === null || breakeven === undefined) {
    el.textContent = "Doesn't reach Year-1 breakeven at any plausible velocity.";
    return;
  }

  // Two decimals, matching the API. The model rounds the crossover UP to the
  // nearest cent of velocity precisely so the reported figure itself nets >= 0 —
  // re-rounding to one decimal here throws that away (2.54 -> "2.5", which nets
  // -$2,104) and puts a velocity on screen that does not break even.
  const be = breakeven.toFixed(2);

  // If the velocity box is empty/non-numeric we can't compare against it — state
  // the requirement without a bogus "current" figure. (Guarding the comparison
  // matters: `breakeven > NaN` is always false, which would wrongly fall through
  // to the "stays cash-positive" branch.)
  if (!Number.isFinite(current)) {
    el.textContent = `Needs ~${be} units/SKU/door/week to break even in Year 1.`;
    return;
  }

  el.textContent = breakeven > current
    ? `Needs ~${be} units/SKU/door/week to break even in Year 1, above the current ${current.toFixed(1)} assumption.`
    : `Stays cash-positive in Year 1 down to ~${be} units/SKU/door/week.`;
}

// ── Dynamic line-item table ───────────────────────────────────────────────
function renderLineItems(scenario) {
  const data = currentData[scenario];
  if (!data || !data.line_items) return;

  const container = document.getElementById('line-items-table');
  const items = data.line_items;
  const net = data.summary.net_cash_impact_year1;

  let html = '<table class="cs-table"><thead><tr>';
  html += '<th>Line Item</th><th class="cs-table-amount">Amount</th>';
  html += '</tr></thead><tbody>';

  // Whole-dollar rows must add up to the whole-dollar net as printed. Round each
  // row, then move the leftover dollars to the rows that rounding moved furthest
  // (largest-remainder), so the table foots without changing the net.
  const shown = items.map(item => Math.round(item.amount));
  let gap = Math.round(net) - shown.reduce((a, v) => a + v, 0);
  const order = items
    .map((item, i) => ({ i, err: item.amount - shown[i] }))
    .sort((x, y) => (gap > 0 ? y.err - x.err : x.err - y.err));
  for (let k = 0; gap !== 0 && k < order.length; k++) {
    const step = gap > 0 ? 1 : -1;
    shown[order[k].i] += step;
    gap -= step;
  }

  items.forEach((item, i) => {
    const cls = item.amount < 0 ? 'cs-negative' : 'cs-positive';
    html += '<tr><td>' + escapeHtml(item.label) + '</td>';
    html += '<td class="cs-table-amount ' + cls + '">' + formatTableCurrency(shown[i]) + '</td></tr>';
  });

  const netCls = net < 0 ? 'cs-negative' : 'cs-positive';
  html += '<tr class="cs-table-total"><td><strong>Net Year 1 Cash Impact</strong></td>';
  html += '<td class="cs-table-amount ' + netCls + '"><strong>' + formatTableCurrency(net) + '</strong></td></tr>';

  if (data.trough_value < 0) {
    html += '<tr class="cs-table-total"><td><strong>Peak Cash Trough (Month ' + data.trough_month + ')</strong></td>';
    html += '<td class="cs-table-amount cs-negative"><strong>' + formatTableCurrency(data.trough_value) + '</strong></td></tr>';
  }

  html += '</tbody></table>';
  container.innerHTML = html;
}

// ── Chart rendering ────────────────────────────────────────────────────────
function buildLayout(breakEvenMonth, troughMonth, troughValue) {
  const shapes = [];
  const annotations = [];

  if (breakEvenMonth !== null && breakEvenMonth !== undefined) {
    shapes.push({
      type: 'line', xref: 'x', yref: 'paper',
      x0: breakEvenMonth, x1: breakEvenMonth, y0: 0, y1: 1,
      line: { color: '#cc100a', width: 1.5, dash: 'dash' }
    });
    // Caption is pinned to the top-left in PAPER coords, not to the break-even
    // month's x. Anchoring it to the bar put it in the same strip of margin that
    // bar labels spill into — it collided with the month-12 label on a late
    // break-even, and running off the right edge needed its own guard. The red
    // dashed line already shows where the crossing is; the caption only has to
    // name the month, and it shares its color with the line.
    annotations.push({
      x: 0, y: 1, xref: 'paper', yref: 'paper',
      text: `Break-even: Month ${breakEvenMonth}`,
      showarrow: false,
      xanchor: 'left', yanchor: 'bottom', yshift: 2,
      font: { family: 'Source Sans 3, sans-serif', size: 12, color: '#cc100a' }
    });
  }

  const hasTroughNote = troughValue !== undefined && troughMonth !== undefined && troughValue < 0;

  if (hasTroughNote) {
    // Names the deepest bar. Deliberately carries NO figure — the bar already
    // prints its own value, and the boxed callout this replaced repeated that
    // number a third time (the verdict card states it too). Sits below the bar's
    // own outside label, which is the only empty space around a negative bar.
    annotations.push({
      x: troughMonth, y: troughValue, xref: 'x', yref: 'y',
      text: 'Peak trough',
      showarrow: false, yshift: -68,
      font: { family: 'Source Sans 3, sans-serif', size: 12, color: '#595959' },
    });
  }

  return {
    paper_bgcolor: '#f5f3ee',
    plot_bgcolor:  '#f5f3ee',
    // Bottom margin holds the upright bar labels (~45px) plus, when present, the
    // trough caption sitting below the deepest bar's label.
    margin: { t: 40, r: 24, b: hasTroughNote ? 120 : 80, l: 80 },
    // NO `transition` here. A layout transition makes Plotly.react animate the
    // existing DOM instead of re-rendering it, and it silently skips structural
    // updates — annotations keep their old text, so the trough caption and the
    // break-even marker would describe a chart the reader is no longer looking at.
    // Correct numbers beat a 350ms ease.
    xaxis: {
      title: { text: 'Month', font: { family: 'Source Sans 3, sans-serif', size: 12 } },
      tickfont: { family: 'Source Sans 3, sans-serif', size: 12 },
      showgrid: false,
      zeroline: false,
      dtick: 1
    },
    yaxis: {
      tickfont: { family: 'Source Sans 3, sans-serif', size: 12 },
      tickformat: '$.3s',
      gridcolor: '#d9d9d9',
      showgrid: true,
      zeroline: true,
      zerolinecolor: '#666666',
      zerolinewidth: 2
    },
    shapes,
    annotations,
    showlegend: false
  };
}

function renderChart(scenario) {
  const data = currentData[scenario];
  // Vertical bars, the design system's default for a time series. Twelve bars
  // each carry their own label with no stride rule and no exception to "every
  // data point gets a text label" — a line chart could not fit twelve labels
  // below ~560px without dropping some. Bars also read the trough as shape:
  // the depth and the zero crossing are visible without reading the axis.
  const trace = {
    x: data.months,
    y: [...data.cumulative_cash_position],
    customdata: data.months.map((_, i) => [
      data.gross_revenue[i],
      data.deductions[i],
      data.cash_received[i],
    ]),
    type: 'bar',
    text: data.cumulative_cash_position.map(v => formatCurrency(v)),
    textposition: 'outside',
    // Rotated upright and pinned at 11px. Plotly's default is to SHRINK outside
    // bar text until it fits the bar width — at 375px that silently scaled these
    // to ~5px, which reads as "no overlap" to a collision check and as nothing at
    // all to a human. `constraintext: 'none'` disables the shrink; the rotation is
    // what actually buys the room, at every width, with no label dropped.
    textangle: -90,
    constraintext: 'none',
    textfont: { family: 'Source Sans 3, sans-serif', size: 11, color: '#333333' },
    cliponaxis: false,
    marker: { color: '#1f2e7a' },   // Chicago-20 — DS single-series color
    hovertemplate:
      'Month %{x}<br>' +
      'Gross revenue: %{customdata[0]:$,.0f}<br>' +
      'Deductions: %{customdata[1]:$,.0f}<br>' +
      'Cash received: %{customdata[2]:$,.0f}<br>' +
      'Cumulative: %{y:$,.0f}' +
      '<extra></extra>',
  };

  const layout = buildLayout(data.break_even_month, data.trough_month, data.trough_value);
  const config = { responsive: true, displaylogo: false, displayModeBar: false };

  let plotPromise;
  if (!chartInitialized) {
    plotPromise = Plotly.newPlot('cashflow-chart', [trace], layout, config);
    chartInitialized = true;
    if (!resizeListenerAttached) {
      window.addEventListener('resize', () => Plotly.Plots.resize('cashflow-chart'));
      resizeListenerAttached = true;
    }
  } else {
    plotPromise = Plotly.react('cashflow-chart', [trace], layout, config);
  }
  return plotPromise;
}

// ── Scenario switch ────────────────────────────────────────────────────────
function renderScenario(scenario) {
  activeScenario = scenario;
  const chartPromise = renderChart(scenario);
  updateVerdict(scenario);
  updateSensitivity();
  renderLineItems(scenario);

  document.querySelectorAll('.btn-scenario').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.scenario === scenario);
  });

  return chartPromise;
}

// ── Read + validate inputs ──────────────────────────────────────────────────
function readInputs() {
  const retailer  = document.getElementById('retailer').value;
  const doors     = parseInt(document.getElementById('doors').value, 10);
  const skus      = parseInt(document.getElementById('skus').value, 10);
  const price     = parseFloat(document.getElementById('unit_price_wholesale').value);
  const cogs      = parseFloat(document.getElementById('cogs_per_unit').value);
  const velocity  = parseFloat(document.getElementById('velocity').value);
  const brokerRaw = document.getElementById('broker_projection').value;
  const broker    = brokerRaw ? parseFloat(brokerRaw) : null;
  return { retailer, doors, skus, price, cogs, velocity, broker };
}

function validateInputs(v) {
  const errs = [];
  if (!Number.isFinite(v.doors))    errs.push(['doors', 'Required']);
  if (!Number.isFinite(v.skus))     errs.push(['skus', 'Required']);
  if (!Number.isFinite(v.price))    errs.push(['unit_price_wholesale', 'Required']);
  if (!Number.isFinite(v.cogs))     errs.push(['cogs_per_unit', 'Required']);
  if (!Number.isFinite(v.velocity)) errs.push(['velocity', 'Required']);
  if (errs.length) return errs;
  if (v.cogs >= v.price) return [['cogs_per_unit', 'COGS must be less than wholesale price.']];
  return null;
}

// ── Core: run the model and render everything ───────────────────────────────
async function runCalculation({ source }) {
  const silent = source === 'live' || source === 'load';
  const errorEl = document.getElementById('form-error');
  clearFieldErrors();
  errorEl.textContent = '';

  const inputs = readInputs();
  const errs = validateInputs(inputs);
  if (errs) {
    errs.forEach(([field, msg]) => setFieldError(field, msg));
    if (!silent) errorEl.textContent = 'Please fix the highlighted fields.';
    setLive('live');
    return;   // keep the last good chart/verdict on screen
  }

  brokerProvided = inputs.broker !== null;
  setLive('calc');

  const payload = buildPayload(inputs);
  const seq = ++calcSeq;                 // this call's ticket
  const req = timedFetch('/api/calculate', payload);

  try {
    const res = await req.promise;
    if (seq !== calcSeq) return;         // a newer request superseded this one

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      if (seq !== calcSeq) return;
      const detail = parseErrorDetail(err, res.status);
      if (res.status === 422) {          // input out of range — show it, stay live
        errorEl.textContent = detail;
        setLive('live');
      } else if (silent) {
        setLive('offline');
      } else {
        errorEl.textContent = detail;
        setLive('live');
      }
      return;
    }

    const data = await res.json();
    if (seq !== calcSeq) return;         // don't let a stale reply overwrite fresh state
    currentData = data;
    document.getElementById('results-panel').classList.add('visible');
    await renderScenario(activeScenario);
    setLive('live');

  } catch (err) {
    if (seq !== calcSeq) return;         // stale failure — a newer request owns the UI
    if (silent) {
      setLive('offline');
    } else {
      errorEl.textContent = (err.name === 'AbortError')
        ? 'Request timed out. The server may be starting up. Please try again.'
        : 'Network error. Is the server running?';
      setLive('live');
    }
  } finally {
    req.done();
  }
}

const debouncedRun = debounce(() => runCalculation({ source: 'live' }), 350);

// ── Tab switching ────────────────────────────────────────────────────────────
function switchTab(name) {
  document.querySelectorAll('.page-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
  const pane = document.getElementById('tab-' + name);
  if (pane) pane.classList.add('active');
  if (name === 'model' && chartInitialized && window.Plotly) {
    Plotly.Plots.resize('cashflow-chart');
  }
}

// ── Init ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  updateRetailerContext(document.getElementById('retailer').value);

  document.querySelectorAll('.page-tab').forEach(tab => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });

  const csRun = document.getElementById('cs-run-btn');
  if (csRun) csRun.addEventListener('click', () => {
    switchTab('model');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // Reactive inputs — recompute live on any change
  LIVE_INPUT_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const evt = el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(evt, () => {
      if (id === 'retailer') updateRetailerContext(el.value);
      debouncedRun();
    });
  });

  // Reset to the Cinderhaven example
  const resetBtn = document.getElementById('reset-btn');
  if (resetBtn) resetBtn.addEventListener('click', () => {
    Object.entries(EXAMPLE_INPUTS).forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (el) el.value = val;
    });
    updateRetailerContext(document.getElementById('retailer').value);
    clearFieldErrors();
    document.getElementById('form-error').textContent = '';
    activeScenario = 'realistic';   // the canonical example is the realistic case
    runCalculation({ source: 'live' });
  });

  // Enter key inside the form triggers an explicit recompute
  document.getElementById('input-form').addEventListener('submit', (e) => {
    e.preventDefault();
    runCalculation({ source: 'submit' });
  });

  // Scenario toggle
  document.querySelectorAll('.btn-scenario').forEach(btn => {
    btn.addEventListener('click', () => {
      if (currentData) renderScenario(btn.dataset.scenario);
    });
  });

  // Hydrate on load — the verdict card already shows the example numbers, so a
  // slow/cold server never leaves the user staring at nothing.
  runCalculation({ source: 'load' });
});

// ── Retailer comparison table ──────────────────────────────────────────────
function renderCompareTable(data) {
  const tbody = document.getElementById('compare-tbody');
  tbody.innerHTML = '';
  // Stacked rows on phones label each cell from its column header.
  const headers = [...document.querySelectorAll('.compare-table thead th')].map(th => th.textContent.trim());
  data.retailers.forEach(r => {
    const tr = document.createElement('tr');
    const breakEven = r.break_even_month !== null ? `Month ${r.break_even_month}` : 'Not in Year 1';
    const troughClass = r.trough_value < 0 ? ' class="negative"' : '';
    const netClass = r.net_cash_impact_year1 < 0 ? ' class="negative"' : '';
    tr.innerHTML = `
      <td>${r.label}</td>
      <td${troughClass}>${formatCurrency(r.trough_value)}</td>
      <td>Month ${r.trough_month}</td>
      <td>${breakEven}</td>
      <td${netClass}>${formatCurrency(r.net_cash_impact_year1)}</td>
    `;
    tr.setAttribute('role', 'row');
    tr.querySelectorAll('td').forEach((td, i) => {
      td.setAttribute('role', 'cell');
      if (i > 0) td.dataset.label = headers[i];
    });
    tbody.appendChild(tr);
  });
  document.getElementById('compare-section').classList.add('visible');
}

document.getElementById('compare-btn').addEventListener('click', async () => {
  const btn = document.getElementById('compare-btn');
  if (btn.disabled) return;

  const errorEl = document.getElementById('form-error');
  errorEl.textContent = '';

  const v = readInputs();
  if (validateInputs(v)) {
    errorEl.textContent = 'Please fill in all required fields before comparing.';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Comparing…';
  const coldStartId = setTimeout(() => {
    if (btn.disabled) btn.textContent = 'Comparing… (first load may take a moment)';
  }, 2_000);

  const payload = buildPayload(v, { includeRetailer: false });
  const req = timedFetch('/api/compare', payload);

  try {
    const res = await req.promise;
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      errorEl.textContent = parseErrorDetail(err, res.status);
      return;
    }
    renderCompareTable(await res.json());

  } catch (err) {
    errorEl.textContent = (err.name === 'AbortError')
      ? 'Request timed out. Please try again.'
      : 'Network error. Is the server running?';
  } finally {
    req.done();
    clearTimeout(coldStartId);
    btn.disabled = false;
    btn.textContent = 'Compare Retailers';
  }
});

// ── Excel download ─────────────────────────────────────────────────────────
document.getElementById('download-btn').addEventListener('click', async () => {
  const btn = document.getElementById('download-btn');
  if (btn.disabled) return;

  const errorEl = document.getElementById('form-error');
  errorEl.textContent = '';
  clearFieldErrors();

  const v = readInputs();
  const errs = validateInputs(v);
  if (errs) {
    errs.forEach(([field, msg]) => setFieldError(field, msg));
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Generating…';

  const payload = buildPayload(v);
  const req = timedFetch('/api/download/excel', payload);

  try {
    const res = await req.promise;
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      errorEl.textContent = parseErrorDetail(err, res.status);
      return;
    }

    const blob = await res.blob();
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = 'retailer-launch-model.xlsx';
    a.click();
    URL.revokeObjectURL(url);

  } catch (err) {
    errorEl.textContent = (err.name === 'AbortError')
      ? 'Request timed out. Please try again.'
      : 'Download failed. Please try again.';
  } finally {
    req.done();
    btn.disabled = false;
    btn.textContent = 'Download Excel Model';
  }
});
