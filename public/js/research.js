// Seasonals (bottom tab) for the active chart's symbol.
import { api, esc, fmtPct, ticker } from "./api.js";
import { seasonals } from "../lib/seasonals.js";

const LW = window.LightweightCharts;
const css = (n) =>
  getComputedStyle(document.documentElement).getPropertyValue(n).trim();

// ---------- seasonals ----------
let seasChart = null;
const PALETTE = [
  "#2962ff",
  "#ff9800",
  "#e91e63",
  "#00bcd4",
  "#8bc34a",
  "#9c27b0",
  "#795548",
  "#607d8b",
  "#cddc39",
  "#3f51b5",
];
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export async function renderSeasonals(el, app, opts = {}) {
  const sym = app.active?.cfg.symbol;
  const showYears = opts.years || 6;
  el.innerHTML = `<div class="seas"><div class="seas-left"><div class="row-flex pad" style="padding-bottom:4px"><b>${esc(ticker(sym))} by calendar year</b><label class="field" style="flex-direction:row;align-items:center;gap:6px">Years<select data-years>${[3, 6, 10, 20].map((n) => `<option ${n === showYears ? "selected" : ""}>${n}</option>`).join("")}</select></label><span class="hint-text" data-note>Loading daily history…</span></div><div class="seas-chart" data-chart></div><div class="seas-legend" data-legend></div></div><div class="seas-right" data-table></div></div>`;
  el.querySelector("[data-years]").onchange = (e) =>
    renderSeasonals(el, app, { years: Number(e.target.value) });
  let bars;
  try {
    bars = (await api.candles(sym, "1D", 8000)).candles;
  } catch (e) {
    el.querySelector("[data-note]").textContent = e.message;
    return;
  }
  if (app.active?.cfg.symbol !== sym || !el.isConnected) return;
  const s = seasonals(bars);
  el.querySelector("[data-note]").textContent =
    `${s.years.length} years of daily bars · average of ${s.completeYears} complete years`;
  seasChart?.remove();
  const box = el.querySelector("[data-chart]");
  const T0 = Date.UTC(2000, 0, 1) / 1000; // a leap year, so 29 February has a slot
  const md = (t) =>
    new Date(t * 1000).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  seasChart = LW.createChart(box, {
    autoSize: true,
    layout: {
      background: { type: "solid", color: css("--bg") },
      textColor: css("--text"),
      fontSize: 10,
    },
    grid: {
      vertLines: { color: css("--grid") },
      horzLines: { color: css("--grid") },
    },
    rightPriceScale: { borderColor: css("--border") },
    timeScale: {
      borderColor: css("--border"),
      tickMarkFormatter: (t) => md(t),
    },
    localization: {
      timeFormatter: (t) => md(t),
      priceFormatter: (p) => `${p >= 0 ? "+" : ""}${p.toFixed(1)}%`,
    },
  });
  const recent = s.years.slice(-showYears);
  const legend = [];
  recent.forEach((y, k) => {
    const current = y.year === new Date().getUTCFullYear();
    const color = current ? css("--text") : PALETTE[k % PALETTE.length];
    const line = seasChart.addSeries(LW.LineSeries, {
      color,
      lineWidth: current ? 3 : 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const seen = new Set();
    line.setData(
      y.points
        .filter((p) => !seen.has(p.doy) && seen.add(p.doy))
        .map((p) => ({ time: T0 + (p.doy - 1) * 86400, value: p.pct })),
    );
    legend.push(
      `<span><i style="background:${color}"></i>${y.year} <b class="${(y.total ?? 0) >= 0 ? "up" : "down"}">${fmtPct(y.total)}</b></span>`,
    );
  });
  if (s.average.length) {
    const avg = seasChart.addSeries(LW.LineSeries, {
      color: "#9598a1",
      lineWidth: 2,
      lineStyle: LW.LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    avg.setData(
      s.average.map((p) => ({ time: T0 + (p.doy - 1) * 86400, value: p.pct })),
    );
    legend.push(
      `<span><i style="background:#9598a1"></i>Average of ${s.completeYears} years</span>`,
    );
  }
  seasChart.timeScale().fitContent();
  el.querySelector("[data-legend]").innerHTML = legend.join("");
  const cell = (v) => {
    if (v == null) return '<td class="muted">·</td>';
    const a = Math.min(1, Math.abs(v) / 15);
    const bg =
      v >= 0
        ? `rgba(8,153,129,${0.12 + a * 0.55})`
        : `rgba(242,54,69,${0.12 + a * 0.55})`;
    return `<td style="background:${bg}">${v >= 0 ? "+" : ""}${v.toFixed(1)}</td>`;
  };
  el.querySelector("[data-table]").innerHTML =
    `<table class="t seas-table"><thead><tr><th>Year</th>${MONTHS.map((m) => `<th>${m}</th>`).join("")}<th>Year</th></tr></thead><tbody>
    ${[...s.monthly]
      .reverse()
      .map(
        (r) =>
          `<tr><td class="l"><b>${r.year}</b></td>${r.months.map(cell).join("")}${cell(r.total)}</tr>`,
      )
      .join("")}
    <tr class="seas-sum"><td class="l">Average</td>${s.monthAvg.map((m) => cell(m?.avg ?? null)).join("")}<td></td></tr>
    <tr class="seas-sum"><td class="l">% of years up</td>${s.monthAvg.map((m) => `<td>${m ? `${Math.round(m.upPct)}%` : "·"}</td>`).join("")}<td></td></tr>
  </tbody></table><p class="hint-text pad">Monthly moves in %. Past seasonality doesn't make next year's move.</p>`;
}
