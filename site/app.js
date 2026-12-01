/* Mercury pricing desk. Plain JS over static JSON files. Review decisions are kept in this browser (demo). */
"use strict";

const S = { snap: null, byId: new Map(), rows: [], sort: { key: "gp_abs", dir: -1 }, page: 0, decisions: [], lastFocus: null, tab: "overview" };
const PAGE = 100;
const REASONS = [
  ["OVERRIDE", "Override", "Set by hand"],
  ["CAMPAIGN", "Campaign", "Active campaign price"],
  ["NO_COMP_DATA", "No competitor data", "No fresh competitor price; current price kept"],
  ["MARGIN_FLOOR", "Margin floor", "Matching the competitor would break minimum margin"],
  ["CLEARANCE", "Clearance", "Overstocked; priced lower to move stock"],
  ["INDEX_MATCH", "Index match", "Priced to the category's target index"],
];
const REASON_LABEL = Object.fromEntries(REASONS.map(([k, l]) => [k, l]));
const VERDICTS = ["Volume and GP up", "GP up, little volume change", "Volume up, GP down", "No lift, GP down"];

/* ---------- helpers ---------- */
const $ = (id) => document.getElementById(id);
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const int = (n) => (n == null ? "–" : Math.round(n).toLocaleString("en-US"));
const rp = (n) => (n == null ? "–" : "Rp" + Math.round(n).toLocaleString("en-US"));
const pct = (x, d = 1) => (x == null || !isFinite(x) ? "–" : (x * 100).toFixed(d) + "%");
const idx = (x) => (x == null ? "–" : x.toFixed(2));
const sign = (x) => (x > 0 ? "+" : x < 0 ? "−" : "");
const spct = (x) => (x == null || !isFinite(x) ? "–" : sign(x) + Math.abs(x * 100).toFixed(1) + "%");
const spp = (x) => (x == null || !isFinite(x) ? "–" : sign(x) + Math.abs(x * 100).toFixed(1) + " pp");
function compact(a) {
  return a >= 1e9 ? (a / 1e9).toFixed(2) + "B" : a >= 1e6 ? (a / 1e6).toFixed(1) + "M" : a >= 1e3 ? (a / 1e3).toFixed(0) + "K" : String(Math.round(a));
}
const money = (n) => (n == null ? "–" : (n < 0 ? "−" : "") + "Rp" + compact(Math.abs(n)));
const smoney = (n) => (n == null ? "–" : sign(n) + "Rp" + compact(Math.abs(n)));
const dirOf = (r) => (r.proposed > r.current ? "up" : r.proposed < r.current ? "down" : "same");
const cls = (x) => (x > 0 ? "good" : x < 0 ? "bad" : "muted");
const arrow = (x) => (x > 0 ? "▲" : x < 0 ? "▼" : "•");
const fmtDate = (iso) => (iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "–");
const sum = (a, f = (x) => x) => a.reduce((s, x) => s + f(x), 0);
const pill = (reason) => `<span class="pill ${reason}">${esc(REASON_LABEL[reason] || reason)}</span>`;
function store(key, val) {
  try { if (val === undefined) return localStorage.getItem(key); localStorage.setItem(key, val); return true; } catch { return null; }
}
const loadJSON = (() => {
  const cache = {};
  return (f) => (cache[f] ??= fetch("data/" + f, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }));
})();
function download(name, header, rows) {
  const q = (v) => { const t = String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([[header, ...rows].map((r) => r.map(q).join(",")).join("\n")], { type: "text/csv" }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const segVal = (name) => document.querySelector(`.seg[data-for="${name}"] .on`)?.dataset.val ?? "";

function table(cols, rows, { click = false, sortable = false, empty = "No rows.", total = null } = {}) {
  const head = cols.map((c) => {
    const s = sortable && c.sort ? ` data-sort="${c.sort}" tabindex="0"${S.sort.key === c.sort ? ` aria-sort="${S.sort.dir > 0 ? "ascending" : "descending"}"` : ""}` : "";
    return `<th class="${c.n ? "n" : ""}" scope="col"${s}>${esc(c.t)}</th>`;
  }).join("");
  const td = (cell, i) => `<td class="${cols[i].n ? "n " : ""}${cell?.cls || ""}"${cell?.style ? ` style="${cell.style}"` : ""}>${cell?.html ?? esc(cell)}</td>`;
  const body = rows.length ? rows.map((r) => `<tr${click ? ` class="click" tabindex="0" data-sku="${esc(r.sku)}"` : ""}>${r.cells.map(td).join("")}</tr>`).join("")
    : `<tr><td colspan="${cols.length}"><div class="state">${empty}</div></td></tr>`;
  const foot = total && rows.length ? `<tr class="total">${total.map(td).join("")}</tr>` : "";
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}${foot}</tbody></table>`;
}

function sparkSvg(values) {
  const v = values.filter((x) => x != null && isFinite(x));
  if (v.length < 2) return "";
  const lo = Math.min(...v), hi = Math.max(...v), W = 100, H = 30;
  const pts = values.map((x, i) => `${((i / (values.length - 1)) * W).toFixed(1)},${(H - 2 - ((x - lo) / (hi - lo || 1)) * (H - 4)).toFixed(1)}`).join(" ");
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${css("--accent")}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
}

function kpi({ label, value, unit = "", delta = null, kind = "pct", cmp = "", ctx = "", spark = null, main = false, tone = null }) {
  const d = delta == null ? "" : `<span class="dlt ${cls(delta)}">${arrow(delta)} ${kind === "pp" ? spp(delta) : spct(delta)}</span>`;
  const bottom = [d, cmp && esc(cmp), ctx && esc(ctx)].filter(Boolean).join(" · ");
  return `<div class="card kpi${main ? " main" : ""}"><div class="l" title="${esc(label)}">${esc(label)}</div>
    <div class="v${tone ? " " + tone : ""}">${value}${unit ? `<small>${esc(unit)}</small>` : ""}</div><div class="b">${bottom || "&nbsp;"}</div>${spark ? sparkSvg(spark) : ""}</div>`;
}

const charts = {};
function chart(id, cfg) {
  charts[id]?.destroy();
  charts[id] = new Chart($(id), cfg);
}
function chartTheme() {
  Chart.defaults.font.family = '"Plex Sans", system-ui, sans-serif';
  Chart.defaults.font.size = 11;
  Chart.defaults.color = css("--ink-2");
  Chart.defaults.borderColor = css("--line");
  Chart.defaults.animation = false;
  Chart.defaults.plugins.legend.position = "bottom";
  Chart.defaults.plugins.legend.labels.boxWidth = 10;
  Chart.defaults.plugins.legend.labels.boxHeight = 10;
  Chart.defaults.plugins.tooltip.mode = "index";
  Chart.defaults.plugins.tooltip.intersect = false;
}
const grid0 = () => ({ color: (c) => (c.tick.value === 0 ? css("--ink-3") : css("--line")) });
function alpha(hex, a) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/* ---------- daily series ---------- */
function daily() {
  const d = S.snap.summary.margin_daily;
  return d.map((x) => ({ ...x, gp: x.margin == null ? 0 : x.margin * x.revenue, weekend: [0, 6].includes(new Date(x.date + "T00:00:00").getDay()) }));
}
function windowStats(d, from, to) {
  const part = d.slice(d.length - from, d.length - to || undefined);
  const rev = sum(part, (x) => x.revenue), gp = sum(part, (x) => x.gp);
  return { rev, gp, margin: rev ? gp / rev : null };
}

/* ---------- overview ---------- */
function queue() {
  const t = S.snap.config.desk.review_change;
  const done = new Set(S.decisions.filter((d) => d.snapshot_date === S.snap.as_of).map((d) => d.sku_id));
  return S.snap.skus.filter((r) => Math.abs(r.change_pct ?? 0) >= t && !done.has(r.sku_id))
    .sort((a, b) => Math.abs(b.gp_impact) - Math.abs(a.gp_impact));
}

function renderOverview() {
  const s = S.snap, rows = s.skus, m = s.summary, d = daily();
  const up = rows.filter((r) => dirOf(r) === "up").length, down = rows.filter((r) => dirOf(r) === "down").length;
  const gp = sum(rows, (r) => r.gp_impact), q = queue().length;
  const high = m.alerts.filter((a) => a.severity === "high").length;
  const w7 = windowStats(d, 7, 0), p7 = windowStats(d, 14, 7);
  $("ovSub").textContent = `snapshot ${fmtDate(s.as_of)} · ${int(rows.length)} SKUs · ${Object.keys(m.categories).length} categories · from snapshot.json`;
  $("lead").innerHTML = `Mercury proposes <b>${int(up)} increases</b> and <b>${int(down)} decreases</b>. At last 30 days' volume that is <b>${smoney(gp)}</b> gross profit.
    ${int(m.reasons.MARGIN_FLOOR || 0)} SKUs sit on their margin floor, <b>${int(q)}</b> big changes wait for review and <b>${int(high)}</b> high alerts need a look.`;
  $("ovKpis").innerHTML = [
    kpi({ label: "Revenue, last 7 days", value: money(w7.rev), delta: w7.rev / p7.rev - 1, cmp: `prior 7d ${money(p7.rev)}`, spark: d.slice(-30).map((x) => x.revenue), main: true }),
    kpi({ label: "Gross margin, last 7 days", value: pct(w7.margin), delta: w7.margin - p7.margin, kind: "pp", cmp: `prior ${pct(p7.margin)}`, spark: d.slice(-30).map((x) => x.margin) }),
    kpi({ label: "SKUs priced", value: int(rows.length), ctx: `▲ ${int(up)} · ▼ ${int(down)}` }),
    kpi({ label: "GP impact, 30 days", value: smoney(gp), tone: cls(gp), ctx: "at constant volume" }),
    kpi({ label: "Review queue", value: int(q), ctx: `change ≥ ${pct(s.config.desk.review_change, 0)}` }),
    kpi({ label: "Alerts", value: int(m.alerts.length), ctx: `${int(high)} high` }),
  ].join("");

  const cats = Object.entries(m.categories).sort((a, b) => a[1].gp_impact - b[1].gp_impact);
  chart("chImpact", {
    type: "bar",
    data: { labels: cats.map((c) => c[0]), datasets: [{ label: "GP impact", data: cats.map((c) => c[1].gp_impact),
      backgroundColor: cats.map((c) => (c[1].gp_impact < 0 ? css("--bad") : css("--good"))), barThickness: 12, borderRadius: 2 }] },
    options: { indexAxis: "y", maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => smoney(c.raw) } } },
      scales: { x: { ticks: { callback: (v) => smoney(v) }, grid: grid0() }, y: { grid: { display: false } } } },
  });
  const h = m.change_histogram;
  chart("chHist", {
    type: "bar",
    data: { labels: h.map((b) => b.bucket), datasets: [{ label: "SKUs", data: h.map((b) => b.skus),
      backgroundColor: h.map((b) => (b.bucket === "No change" ? alpha(css("--accent"), 0.3) : css("--accent"))), borderRadius: 2 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false } },
      scales: { x: { grid: { display: false }, ticks: { maxRotation: 60, minRotation: 60 } }, y: { ticks: { callback: (v) => int(v) } } } },
  });

  const colors = { OVERRIDE: css("--ink"), CAMPAIGN: css("--ink-3"), NO_COMP_DATA: css("--line"), MARGIN_FLOOR: css("--bad"), CLEARANCE: css("--warm"), INDEX_MATCH: css("--accent") };
  $("reasonBar").innerHTML = REASONS.map(([k]) => `<span style="width:${((m.reasons[k] || 0) / rows.length) * 100}%;background:${colors[k]}" title="${esc(REASON_LABEL[k])}"></span>`).join("");
  $("reasonTable").innerHTML = table([{ t: "Reason" }, { t: "What it means" }, { t: "SKUs", n: 1 }, { t: "Share", n: 1 }],
    REASONS.map(([k, l, dsc]) => ({ cells: [{ html: `<span class="dot" style="background:${colors[k]}"></span>${esc(l)}` }, dsc, int(m.reasons[k] || 0), pct((m.reasons[k] || 0) / rows.length)] })),
    { total: ["Total", "", int(rows.length), "100.0%"] });
  $("checks").innerHTML = m.data_health.map((c) => `<li><span class="${c.blocking ? (c.ok ? "ok" : "bad") : "info"}">${c.blocking ? (c.ok ? "✓" : "✕") : "–"}</span>
    <span>${esc(c.check)}<small>${esc(c.limit)}</small></span><b>${int(c.value)}</b></li>`).join("");

  const catRows = Object.entries(m.categories).sort((a, b) => b[1].skus - a[1].skus);
  const maxGp = Math.max(...catRows.map((c) => Math.abs(c[1].gp_impact)));
  $("catSub").textContent = `${catRows.length} categories · sorted by SKUs`;
  $("catTable").innerHTML = table(
    [{ t: "Category" }, { t: "SKUs", n: 1 }, { t: "Up", n: 1 }, { t: "Down", n: 1 }, { t: "No change", n: 1 }, { t: "Avg index", n: 1 }, { t: "Avg margin", n: 1 }, { t: "In review", n: 1 }, { t: "GP impact, 30d", n: 1 }],
    catRows.map(([k, v]) => ({ cells: [k, int(v.skus), int(v.up), int(v.down), int(v.same), idx(v.avg_index), pct(v.avg_margin), int(v.review),
      { html: `<span class="${cls(v.gp_impact)}">${smoney(v.gp_impact)}</span><span class="hbar" style="background:${v.gp_impact < 0 ? css("--bad") : css("--good")};width:${(Math.abs(v.gp_impact) / maxGp) * 70}px"></span>` }] })),
    { total: ["Total", int(rows.length), int(up), int(down), int(rows.length - up - down), "", "", int(sum(catRows, (c) => c[1].review)), { html: `<span class="${cls(gp)}">${smoney(gp)}</span>` }] });
}

/* ---------- alerts ---------- */
function alertRows() {
  const t = $("aType").value, sv = segVal("aSev");
  return S.snap.summary.alerts.filter((a) => (!t || a.type === t) && (!sv || a.severity === sv));
}
function renderAlerts() {
  const all = S.snap.summary.alerts, by = {};
  all.forEach((a) => (by[a.type] = (by[a.type] || 0) + 1));
  const high = all.filter((a) => a.severity === "high").length;
  $("alSub").textContent = `${int(all.length)} alerts · ${int(high)} high · rules run on every snapshot`;
  $("alertLead").innerHTML = `Start with the <b>${int(high)} high</b> alerts: items sold below cost lose money on every sale, and key items at zero stock lose the sale entirely.`;
  $("alKpis").innerHTML = [kpi({ label: "All alerts", value: int(all.length), ctx: `${int(high)} high`, main: true }),
    ...Object.entries(by).sort((a, b) => b[1] - a[1]).map(([t, n]) => kpi({ label: t, value: int(n), ctx: pct(n / all.length, 0) + " of alerts" }))].join("");
  const rows = alertRows();
  $("alertTable").innerHTML = table(
    [{ t: "Severity" }, { t: "Alert" }, { t: "SKU" }, { t: "Product" }, { t: "Category" }, { t: "What we see" }],
    rows.map((a) => { const r = S.byId.get(a.sku_id); return { sku: a.sku_id, cells: [{ html: `<span class="pill ${a.severity}">${a.severity}</span>` }, a.type,
      { html: `<span class="id">${a.sku_id}</span>` }, { html: esc(r?.name), cls: "prod" }, r?.category, { html: esc(a.detail), cls: "wrap" }] }; }),
    { click: true, empty: "No alerts match these filters. Choose All types and All severities to see every alert." });
}

/* ---------- proposed prices ---------- */
const SORTERS = {
  sku_id: (r) => r.sku_id, name: (r) => r.name, category: (r) => r.category, current: (r) => r.current, proposed: (r) => r.proposed,
  change_pct: (r) => r.change_pct ?? 0, index: (r) => r.index ?? -1, margin: (r) => r.margin, qty_30d: (r) => r.qty_30d,
  gp_impact: (r) => r.gp_impact, gp_abs: (r) => Math.abs(r.gp_impact), reason: (r) => r.reason,
};
function renderPrices() {
  const q = $("fSearch").value.trim().toLowerCase(), cat = $("fCat").value, rs = $("fReason").value, d = segVal("fDir");
  const key = SORTERS[S.sort.key], dir = S.sort.dir;
  S.rows = S.snap.skus.filter((r) => (!q || r.sku_id.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)) &&
    (!cat || r.category === cat) && (!rs || r.reason === rs) && (!d || dirOf(r) === d))
    .sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
  const rows = S.rows, pages = Math.max(1, Math.ceil(rows.length / PAGE));
  S.page = Math.min(S.page, pages - 1);
  const slice = rows.slice(S.page * PAGE, (S.page + 1) * PAGE);
  const up = rows.filter((r) => dirOf(r) === "up").length, down = rows.filter((r) => dirOf(r) === "down").length;
  const gp = sum(rows, (r) => r.gp_impact);
  $("ppSub").textContent = `${int(S.snap.skus.length)} SKUs · current vs proposed price · snapshot ${fmtDate(S.snap.as_of)}`;
  $("ppKpis").innerHTML = [
    kpi({ label: "SKUs in view", value: int(rows.length), ctx: `of ${int(S.snap.skus.length)}`, main: true }),
    kpi({ label: "Price up", value: int(up), ctx: rows.length ? pct(up / rows.length, 0) : "" }),
    kpi({ label: "Price down", value: int(down), ctx: rows.length ? pct(down / rows.length, 0) : "" }),
    kpi({ label: "Avg change", value: rows.length ? spct(sum(rows, (r) => r.change_pct || 0) / rows.length) : "–" }),
    kpi({ label: "Avg proposed margin", value: rows.length ? pct(sum(rows, (r) => r.margin) / rows.length) : "–" }),
    kpi({ label: "GP impact, 30 days", value: smoney(gp), tone: cls(gp), ctx: "constant volume" }),
  ].join("");
  $("fCount").textContent = S.sort.key === "gp_abs" ? "largest gross-profit impact first" : "sorted by the marked column";
  $("page").textContent = rows.length ? `${int(S.page * PAGE + 1)}–${int(S.page * PAGE + slice.length)} of ${int(rows.length)} · page ${S.page + 1} / ${pages}` : "";
  $("prev").disabled = S.page === 0; $("next").disabled = S.page >= pages - 1;
  $("priceTable").innerHTML = table(
    [{ t: "SKU", sort: "sku_id" }, { t: "Product", sort: "name" }, { t: "Category", sort: "category" }, { t: "Current", n: 1, sort: "current" },
      { t: "Proposed", n: 1, sort: "proposed" }, { t: "Change", n: 1, sort: "change_pct" }, { t: "Index", n: 1, sort: "index" },
      { t: "Margin", n: 1, sort: "margin" }, { t: "Units 30d", n: 1, sort: "qty_30d" }, { t: "GP impact", n: 1, sort: "gp_impact" }, { t: "Reason", sort: "reason" }],
    slice.map((r) => ({ sku: r.sku_id, cells: [{ html: `<span class="id">${r.sku_id}</span>` }, { html: esc(r.name), cls: "prod" }, r.category,
      rp(r.current), rp(r.proposed), { html: `<span class="${cls(r.change_pct)}">${spct(r.change_pct)}</span>` },
      idx(r.index), pct(r.margin), int(r.qty_30d), { html: `<span class="${cls(r.gp_impact)}">${smoney(r.gp_impact)}</span>` }, { html: pill(r.reason) }] })),
    { click: true, sortable: true, empty: `No SKUs match these filters.<button class="btn" data-clear type="button">Clear filters</button>` });
}

/* ---------- competitors ---------- */
function heat(i) {
  if (i == null) return "";
  const t = Math.max(-1, Math.min(1, (i - 1) / 0.08));
  return `background:${t < 0 ? alpha(css("--good"), (-t * 0.3).toFixed(3)) : alpha(css("--bad"), (t * 0.3).toFixed(3))}`;
}
function renderCompetitors() {
  const m = S.snap.summary, h = Object.entries(m.head_to_head);
  const tot = h.reduce((a, [, v]) => ({ skus: a.skus + v.skus, cheaper: a.cheaper + v.cheaper, same: a.same + v.same, pricier: a.pricier + v.pricier }), { skus: 0, cheaper: 0, same: 0, pricier: 0 });
  const hardest = [...h].sort((a, b) => b[1].pricier / b[1].skus - a[1].pricier / a[1].skus)[0];
  const avgIdx = sum(h, ([, v]) => v.avg_index * v.skus) / tot.skus;
  $("cpSub").textContent = `${h.length} competitors · prices older than ${S.snap.config.competitor.max_age_days} days dropped · snapshot ${fmtDate(S.snap.as_of)}`;
  $("compLead").innerHTML = `Proposed prices are cheaper on <b>${pct(tot.cheaper / tot.skus, 0)}</b> of overlapping SKUs and pricier on <b>${pct(tot.pricier / tot.skus, 0)}</b>.
    <b>${esc(hardest[0])}</b> is the hardest to beat: we are pricier on ${pct(hardest[1].pricier / hardest[1].skus, 0)} of the SKUs we share.`;
  $("cpKpis").innerHTML = [
    kpi({ label: "SKU pairs compared", value: int(tot.skus), ctx: `${h.length} competitors`, main: true }),
    kpi({ label: "We are cheaper", value: pct(tot.cheaper / tot.skus, 0), ctx: int(tot.cheaper) + " pairs" }),
    kpi({ label: "Same price (±0.5%)", value: pct(tot.same / tot.skus, 0), ctx: int(tot.same) + " pairs" }),
    kpi({ label: "We are pricier", value: pct(tot.pricier / tot.skus, 0), ctx: int(tot.pricier) + " pairs" }),
    kpi({ label: "Weighted avg index", value: idx(avgIdx), ctx: "1.00 = same price" }),
    kpi({ label: "Hardest to beat", value: esc(hardest[0]), ctx: `pricier on ${pct(hardest[1].pricier / hardest[1].skus, 0)}` }),
  ].join("");
  const c = { cheaper: css("--good"), same: css("--ink-3"), pricier: css("--bad") };
  $("h2hTable").innerHTML = table(
    [{ t: "Competitor" }, { t: "SKUs compared", n: 1 }, { t: "Cheaper · same · pricier" }, { t: "Cheaper", n: 1 }, { t: "Same", n: 1 }, { t: "Pricier", n: 1 }, { t: "Avg index", n: 1 }, { t: "Chosen as reference", n: 1 }],
    h.map(([k, v]) => ({ cells: [k, int(v.skus),
      { html: `<span class="minibar">${["cheaper", "same", "pricier"].map((x) => `<span style="width:${(v[x] / v.skus) * 100}%;background:${c[x]}"></span>`).join("")}</span>` },
      { html: `<span class="good">${pct(v.cheaper / v.skus, 0)}</span>` }, pct(v.same / v.skus, 0), { html: `<span class="bad">${pct(v.pricier / v.skus, 0)}</span>` },
      idx(v.avg_index), int(m.ref_competitors[k] || 0)] })),
    { total: ["All", int(tot.skus), "", { html: `<span class="good">${pct(tot.cheaper / tot.skus, 0)}</span>` }, pct(tot.same / tot.skus, 0), { html: `<span class="bad">${pct(tot.pricier / tot.skus, 0)}</span>` }, idx(avgIdx), int(sum(Object.values(m.ref_competitors)))] });
  const comps = h.map(([k]) => k);
  $("matrix").innerHTML = table([{ t: "Category" }, ...comps.map((k) => ({ t: k, n: 1 }))],
    Object.entries(m.index_matrix).map(([cat, row]) => ({ cells: [cat, ...comps.map((k) => ({ html: idx(row[k]), cls: "heat", style: heat(row[k]) }))] })));
  const top = S.snap.skus.filter((r) => r.index != null).sort((a, b) => b.index - a.index).slice(0, 25);
  $("topIndex").innerHTML = table(
    [{ t: "SKU" }, { t: "Product" }, { t: "Category" }, { t: "Proposed", n: 1 }, { t: "Reference", n: 1 }, { t: "Index", n: 1 }, { t: "Margin", n: 1 }, { t: "Reason" }],
    top.map((r) => ({ sku: r.sku_id, cells: [{ html: `<span class="id">${r.sku_id}</span>` }, { html: esc(r.name), cls: "prod" }, r.category, rp(r.proposed),
      `${rp(r.ref_price)} · ${r.ref_competitor}`, { html: `<span class="bad">${idx(r.index)}</span>` }, pct(r.margin), { html: pill(r.reason) }] })), { click: true });
}

/* ---------- margin ---------- */
function renderMargin() {
  const d = daily(), cur = windowStats(d, 30, 0), prev = windowStats(d, 60, 30);
  const byCat = {};
  for (const x of S.snap.summary.margin_daily_category) (byCat[x.category] ??= []).push(x);
  const catChange = Object.entries(byCat).map(([k, ser]) => {
    const m = (part) => { const r = sum(part, (x) => x.revenue), g = sum(part, (x) => (x.margin ?? 0) * x.revenue); return r ? g / r : null; };
    return [k, m(ser.slice(-30)) - m(ser.slice(-60, -30))];
  }).sort((a, b) => a[1] - b[1]);
  const weekend = sum(d.slice(-30).filter((x) => x.weekend), (x) => x.revenue) / cur.rev;
  $("mgSub").textContent = `sales through ${fmtDate(S.snap.summary.sales_through)} · last 30 days vs the 30 before · from sales.csv`;
  $("mgKpis").innerHTML = [
    kpi({ label: "Revenue, 30 days", value: money(cur.rev), delta: cur.rev / prev.rev - 1, cmp: `prior ${money(prev.rev)}`, spark: d.map((x) => x.revenue), main: true }),
    kpi({ label: "Gross profit, 30 days", value: money(cur.gp), delta: cur.gp / prev.gp - 1, cmp: `prior ${money(prev.gp)}`, spark: d.map((x) => x.gp) }),
    kpi({ label: "Gross margin, 30 days", value: pct(cur.margin), delta: cur.margin - prev.margin, kind: "pp", cmp: `prior ${pct(prev.margin)}`, spark: d.map((x) => x.margin) }),
    kpi({ label: "Best category", value: esc(catChange.at(-1)[0]), delta: catChange.at(-1)[1], kind: "pp", ctx: "margin vs prior 30d" }),
    kpi({ label: "Worst category", value: esc(catChange[0][0]), delta: catChange[0][1], kind: "pp", ctx: "margin vs prior 30d" }),
    kpi({ label: "Weekend share of revenue", value: pct(weekend, 0), ctx: "2 of 7 days" }),
  ].join("");
  const ma7 = d.map((_, i) => { const p = d.slice(Math.max(0, i - 6), i + 1); const r = sum(p, (x) => x.revenue); return r ? (sum(p, (x) => x.gp) / r) * 100 : null; });
  chart("chMargin", {
    data: { labels: d.map((x) => new Date(x.date + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })), datasets: [
      { type: "line", label: "Gross margin", data: d.map((x) => x.margin * 100), borderColor: css("--accent"), borderWidth: 1.5, pointRadius: 1.5, pointBackgroundColor: css("--accent"), yAxisID: "m", tension: 0 },
      { type: "line", label: "7-day average", data: ma7, borderColor: alpha(css("--accent"), 0.45), borderDash: [4, 4], borderWidth: 1.5, pointRadius: 0, yAxisID: "m" },
      { type: "bar", label: "Revenue (weekend in amber)", data: d.map((x) => x.revenue), backgroundColor: d.map((x) => (x.weekend ? alpha(css("--warm"), 0.7) : alpha(css("--accent"), 0.28))), yAxisID: "r", borderRadius: 2 }] },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      plugins: { tooltip: { callbacks: { label: (c) => (c.dataset.yAxisID === "m" ? `${c.dataset.label} ${c.raw?.toFixed(1)}%` : `Revenue ${money(c.raw)}`) } } },
      scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 14 } },
        r: { position: "left", ticks: { callback: (v) => money(v) } },
        m: { position: "right", grid: { display: false }, ticks: { callback: (v) => v + "%" },
          suggestedMin: Math.floor(Math.min(...d.map((x) => x.margin * 100)) - 2), suggestedMax: Math.ceil(Math.max(...d.map((x) => x.margin * 100)) + 2) } } },
  });
  const all = Object.values(byCat).flat().map((x) => x.margin).filter((v) => v != null);
  const lo = Math.min(...all), hi = Math.max(...all), W = 230, H = 44;
  const y = (v) => H - 3 - ((v - lo) / (hi - lo)) * (H - 6);
  $("multiples").innerHTML = Object.entries(byCat).sort().map(([cat, ser]) => {
    const v = ser.map((x) => x.margin);
    const pts = v.map((m, i) => `${((i / (v.length - 1)) * W).toFixed(1)},${y(m ?? lo).toFixed(1)}`).join(" ");
    const last = ser.slice(-7), r = sum(last, (x) => x.revenue), avg = r ? sum(last, (x) => (x.margin ?? 0) * x.revenue) / r : null;
    const ch = catChange.find((c) => c[0] === cat)[1];
    return `<div class="mult"><header><span>${esc(cat)}</span><span><b>${pct(avg)}</b> <span class="${cls(ch)}">${arrow(ch)} ${spp(ch)}</span></span></header>
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(cat)} gross margin, 90 days"><polyline points="${pts}" fill="none" stroke="${css("--accent")}" stroke-width="1.4" vector-effect="non-scaling-stroke"/></svg></div>`;
  }).join("");
}

/* ---------- margin pivot ---------- */
const PV = { data: null, open: new Set(), cat: {}, sub: {}, skusOf: {} };
function pvValue(arr, w, metric) {
  const rev = arr[3 * w], cogs = arr[3 * w + 1], units = arr[3 * w + 2];
  return metric === "rev" ? rev : metric === "gp" ? rev - cogs : metric === "units" ? units : rev ? (rev - cogs) / rev : null;
}
function pvTotal(arr, n) {
  const t = [0, 0, 0];
  for (let w = 0; w < n; w++) { t[0] += arr[3 * w]; t[1] += arr[3 * w + 1]; t[2] += arr[3 * w + 2]; }
  return t;
}
const pvFmt = (metric, v) => (v == null ? "–" : metric === "mgn" ? pct(v) : metric === "units" ? int(v) : money(v));
function pvDelta(metric, v, prev) {
  if (v == null || prev == null) return "";
  if (metric === "mgn") { const dd = v - prev; return `<em class="dl ${cls(dd)}">${arrow(dd)} ${spp(dd)}</em>`; }
  if (!prev) return "";
  const dd = v / prev - 1;
  return `<em class="dl ${cls(dd)}">${arrow(dd)} ${spct(dd)}</em>`;
}
async function renderMarginPivot() {
  if (!PV.data) {
    try { PV.data = await loadJSON("sales_weekly.json"); } catch (e) { $("pivot").innerHTML = `<p class="state err">Weekly sales could not be loaded (${esc(e.message)}). The daily job writes data/sales_weekly.json; reload once it has run.</p>`; return; }
    const n = PV.data.weeks.length;
    const add = (map, k, arr) => { const t = (map[k] ??= new Array(3 * n).fill(0)); arr.forEach((v, i) => (t[i] += v)); };
    PV.all = new Array(3 * n).fill(0);
    for (const [id, arr] of Object.entries(PV.data.skus)) {
      const r = S.byId.get(id);
      if (!r) continue;
      const sk = r.category + "|" + r.subcategory;
      add(PV.cat, r.category, arr); add(PV.sub, sk, arr); arr.forEach((v, i) => (PV.all[i] += v));
      (PV.skusOf[sk] ??= []).push(id);
    }
  }
  const weeks = PV.data.weeks, n = weeks.length, metric = segVal("pvMetric"), second = segVal("pvSecond"), cmp = segVal("pvCompare");
  const cell = (arr, w) => {
    const v = pvValue(arr, w, metric);
    return `${pvFmt(metric, v)}${second && second !== metric ? `<i class="sec">${pvFmt(second, pvValue(arr, w, second))}</i>` : ""}${cmp && w > 0 ? pvDelta(metric, v, pvValue(arr, w - 1, metric)) : ""}`;
  };
  const totalCell = (arr) => { const t = pvTotal(arr, n); return `<b>${pvFmt(metric, pvValue(t, 0, metric))}</b>${second && second !== metric ? `<i class="sec">${pvFmt(second, pvValue(t, 0, second))}</i>` : ""}`; };
  const sortKey = (arr) => { const t = pvTotal(arr, n); return pvValue(t, 0, metric === "mgn" ? "rev" : metric) ?? 0; };
  const wk = (w) => new Date(w.start + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const head = `<tr><th scope="col">Category / product type / SKU</th>${weeks.map((w) => `<th class="n" scope="col" title="${w.start} to ${w.end}, ${w.days} days with data">${wk(w)}${w.days < 7 ? "*" : ""}</th>`).join("")}<th class="n" scope="col">Total</th></tr>`;
  const rows = [];
  const line = (cls2, label, arr, attrs = "") => `<tr class="${cls2}"${attrs}><td>${label}</td>${weeks.map((_, w) => `<td class="n">${cell(arr, w)}</td>`).join("")}<td class="n">${totalCell(arr)}</td></tr>`;
  for (const cat of Object.keys(PV.cat).sort((a, b) => sortKey(PV.cat[b]) - sortKey(PV.cat[a]))) {
    const ck = "c:" + cat, open = PV.open.has(ck);
    rows.push(line("l0", `<button class="tw" data-key="${esc(ck)}" aria-expanded="${open}">${esc(cat)}</button>`, PV.cat[cat]));
    if (!open) continue;
    for (const sk of Object.keys(PV.sub).filter((k) => k.startsWith(cat + "|")).sort((a, b) => sortKey(PV.sub[b]) - sortKey(PV.sub[a]))) {
      const key = "s:" + sk, so = PV.open.has(key), ids = PV.skusOf[sk];
      rows.push(line("l1", `<button class="tw" data-key="${esc(key)}" aria-expanded="${so}">${esc(sk.split("|")[1])} <span class="muted">· ${ids.length} SKUs</span></button>`, PV.sub[sk]));
      if (!so) continue;
      const top = [...ids].sort((a, b) => sortKey(PV.data.skus[b]) - sortKey(PV.data.skus[a])).slice(0, 25);
      for (const id of top) rows.push(line("l2 click", esc(S.byId.get(id).name), PV.data.skus[id], ` tabindex="0" data-sku="${id}"`));
      if (ids.length > 25) rows.push(`<tr class="l2"><td colspan="${n + 2}" class="muted">Top 25 of ${ids.length} SKUs shown. Search the rest in Proposed prices.</td></tr>`);
    }
  }
  rows.push(line("total", "All categories", PV.all));
  $("pivot").innerHTML = `<table><thead>${head}</thead><tbody>${rows.join("")}</tbody></table>`;
}

/* ---------- price tests ---------- */
const episodeRows = () => S.snap.summary.episodes.filter((e) => (!segVal("eType") || e.type === segVal("eType")) && (!$("eVerdict").value || e.verdict === $("eVerdict").value));
let showAllEpisodes = false;
function renderResults() {
  const t = segVal("eType");
  const eps = S.snap.summary.episodes.filter((e) => !t || e.type === t);
  const up = eps.filter((e) => e.gp_change_day > 0), burn = eps.filter((e) => e.verdict === "Volume up, GP down");
  const med = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : null; };
  const promos = S.snap.summary.episodes.filter((e) => e.type === "promo");
  $("resLead").innerHTML = `Of ${int(eps.length)} episodes, <b>${int(up.length)} raised gross profit</b> and <b>${int(burn.length)}</b> bought volume at a loss.
    A typical promo cut price ${spct(med(promos.map((e) => e.price_change)))} and lifted units ${spct(med(promos.map((e) => e.uplift)))}.`;
  $("ptKpis").innerHTML = [
    kpi({ label: "Episodes measured", value: int(eps.length), ctx: t || "promos and price changes", main: true }),
    kpi({ label: "Raised GP", value: int(up.length), ctx: eps.length ? pct(up.length / eps.length, 0) : "" }),
    kpi({ label: "Volume up, GP down", value: int(burn.length), ctx: eps.length ? pct(burn.length / eps.length, 0) : "" }),
    kpi({ label: "Median uplift", value: spct(med(eps.map((e) => e.uplift))), ctx: "units per day vs baseline" }),
    kpi({ label: "Median price change", value: spct(med(eps.map((e) => e.price_change))) }),
    kpi({ label: "Net GP per day", value: smoney(sum(eps, (e) => e.gp_change_day)), tone: cls(sum(eps, (e) => e.gp_change_day)) }),
  ].join("");
  chart("chEpisodes", {
    type: "scatter",
    data: { datasets: [
      { label: "GP per day up", data: eps.filter((e) => e.gp_change_day > 0).map((e) => ({ x: e.price_change * 100, y: e.uplift * 100, e })), backgroundColor: css("--good"), pointRadius: 3.5 },
      { label: "GP per day down", data: eps.filter((e) => e.gp_change_day <= 0).map((e) => ({ x: e.price_change * 100, y: e.uplift * 100, e })), backgroundColor: css("--bad"), pointRadius: 3.5 }] },
    options: { maintainAspectRatio: false, interaction: { mode: "nearest", intersect: true },
      plugins: { tooltip: { mode: "nearest", callbacks: { label: (c) => { const e = c.raw.e; return `${e.sku_id} ${e.type}: price ${spct(e.price_change)}, units ${spct(e.uplift)}, GP/day ${smoney(e.gp_change_day)}`; } } } },
      onClick: (_, els) => { if (els[0]) openDetail(charts.chEpisodes.data.datasets[els[0].datasetIndex].data[els[0].index].e.sku_id); },
      scales: { x: { title: { display: true, text: "Price change, %" }, grid: grid0() }, y: { title: { display: true, text: "Units per day vs baseline, %" }, grid: grid0() } } },
  });
  const types = ["promo", "price change"];
  const all = S.snap.summary.episodes;
  $("verdictTable").innerHTML = `<div class="tscroll">${table([{ t: "Verdict" }, { t: "Promos", n: 1 }, { t: "Price changes", n: 1 }],
    VERDICTS.map((v) => ({ cells: [{ html: `<span class="dot" style="background:${v.includes("GP up") ? css("--good") : css("--bad")}"></span>${esc(v)}` },
      ...types.map((ty) => int(all.filter((e) => e.type === ty && e.verdict === v).length))] })),
    { total: ["Total", ...types.map((ty) => int(all.filter((e) => e.type === ty).length))] })}</div>`;
  renderEpisodeTable();
}
function renderEpisodeTable() {
  const all = episodeRows(), rows = showAllEpisodes ? all : all.slice(0, 50);
  $("epSub").textContent = `${int(all.length)} episodes · worst gross-profit change first`;
  $("episodeTable").innerHTML = table(
    [{ t: "SKU" }, { t: "Product" }, { t: "Type" }, { t: "Start" }, { t: "Days", n: 1 }, { t: "Price", n: 1 }, { t: "Change", n: 1 },
      { t: "Units/day before → during", n: 1 }, { t: "Uplift", n: 1 }, { t: "GP/day change", n: 1 }, { t: "Verdict" }],
    rows.map((e) => ({ sku: e.sku_id, cells: [{ html: `<span class="id">${e.sku_id}</span>` }, { html: esc(S.byId.get(e.sku_id)?.name), cls: "prod" },
      { html: e.type === "price change" ? `${esc(e.type)} <span class="good">● running</span>` : esc(e.type) }, e.start,
      int(e.days), `${rp(e.old_price)} → ${rp(e.new_price)}`, { html: `<span class="${cls(e.price_change)}">${spct(e.price_change)}</span>` },
      `${e.units_before.toFixed(1)} → ${e.units_during.toFixed(1)}`, { html: `<span class="${cls(e.uplift)}">${spct(e.uplift)}</span>` },
      { html: `<span class="${cls(e.gp_change_day)}">${smoney(e.gp_change_day)}</span>` }, e.verdict] })),
    { click: true, empty: "No episodes match these filters. Choose All in the type switch and All verdicts." }) +
    (all.length > 50 ? `<div class="pager"><span>${showAllEpisodes ? `all ${int(all.length)} shown` : `50 of ${int(all.length)} shown`}</span><button class="btn" id="epToggle" type="button">${showAllEpisodes ? "Show 50" : "Show all"}</button></div>` : "");
  const tg = $("epToggle"); if (tg) tg.onclick = () => { showAllEpisodes = !showAllEpisodes; renderEpisodeTable(); };
}

/* ---------- customers & A/B ---------- */
function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function renderCustomers() {
  const p = S.snap.summary.personas, rc = S.snap.summary.customer_reconciliation;
  const list = Object.entries(p), total = sum(list, ([, v]) => v.customers), orders = sum(list, ([, v]) => v.orders_per_customer * v.customers);
  const topGmv = [...list].sort((a, b) => b[1].gmv_share - a[1].gmv_share)[0];
  const mostSens = [...list].sort((a, b) => b[1].price_sensitivity - a[1].price_sensitivity)[0];
  $("custLead").innerHTML = `<b>${esc(topGmv[0])}</b> shoppers are ${pct(topGmv[1].customers / total, 0)} of customers but ${pct(topGmv[1].gmv_share, 0)} of GMV.
    <b>${esc(mostSens[0])}s</b> react most to price (${mostSens[1].price_sensitivity.toFixed(2)}), the natural audience for price tests.`;
  $("cuKpis").innerHTML = [
    kpi({ label: "Customers", value: int(total), ctx: `${list.length} personas`, main: true }),
    kpi({ label: "GMV, 90 days", value: money(rc.customer_gmv), ctx: "matches sales revenue" }),
    kpi({ label: "Avg basket", value: rp(rc.customer_gmv / orders) }),
    kpi({ label: "Orders per customer", value: (orders / total).toFixed(1), ctx: "90 days" }),
    kpi({ label: "Most price sensitive", value: esc(mostSens[0]), ctx: mostSens[1].price_sensitivity.toFixed(2) }),
    kpi({ label: "Reconciliation gap", value: rp(rc.difference), tone: rc.difference === 0 ? "good" : "bad", ctx: "customer GMV − sales" }),
  ].join("");
  $("recon").textContent = `GMV ${money(rc.customer_gmv)} = sales revenue ${money(rc.sales_revenue)}`;
  const palette = [css("--accent"), css("--warm"), css("--good"), css("--ink-3"), css("--bad")];
  $("personaTable").innerHTML = table(
    [{ t: "Persona" }, { t: "Customers", n: 1 }, { t: "Share of GMV", n: 1 }, { t: "Orders / 90d", n: 1 }, { t: "Avg basket", n: 1 }, { t: "Sensitivity", n: 1 }],
    list.map(([k, v], i) => ({ cells: [{ html: `<span class="dot" style="background:${palette[i % 5]}"></span>${esc(k)}` }, int(v.customers),
      { html: `${pct(v.gmv_share, 0)}<span class="hbar" style="background:${css("--accent")};width:${v.gmv_share * 100}px"></span>` },
      v.orders_per_customer.toFixed(1), rp(v.avg_basket), { html: `${v.price_sensitivity.toFixed(2)}<span class="hbar" style="background:${css("--warm")};width:${v.price_sensitivity * 50}px"></span>` }] })),
    { total: ["All", int(total), "100%", (orders / total).toFixed(1), rp(rc.customer_gmv / orders), ""] });
  chart("chPersona", {
    type: "bubble",
    data: { datasets: list.map(([k, v], i) => ({ label: k, data: [{ x: v.price_sensitivity, y: v.avg_basket, r: Math.sqrt(v.customers) / 4 }], backgroundColor: alpha(palette[i % 5], 0.7) })) },
    options: { maintainAspectRatio: false, plugins: { tooltip: { mode: "nearest", callbacks: { label: (c) => `${c.dataset.label}: basket ${rp(c.raw.y)}, sensitivity ${c.raw.x.toFixed(2)}` } } },
      scales: { x: { min: 0, max: 1, title: { display: true, text: "Price sensitivity (0–1)" } }, y: { beginAtZero: true, ticks: { callback: (v) => money(v) } } } },
  });
  if (!$("abPersonas").children.length) $("abPersonas").innerHTML = list.map(([k]) => `<label><input type="checkbox" value="${esc(k)}" checked> ${esc(k)}</label>`).join("");
}
let abResult = null;
async function buildGroups(e) {
  e.preventDefault();
  const out = $("abOut");
  const name = $("abName").value.trim();
  const picked = new Set([...$("abPersonas").querySelectorAll("input:checked")].map((i) => i.value));
  const lo = Number($("abSensMin").value), hi = Number($("abSensMax").value), recent = Number($("abRecent").value), shareB = Number(segVal("abShare"));
  const fail = (m) => (out.innerHTML = `<p class="state err">${m}</p>`);
  if (!name) return fail("Give the test a name.");
  if (!picked.size) return fail("Pick at least one persona.");
  if (!(lo <= hi)) return fail("Sensitivity “from” must be at most “to”.");
  out.innerHTML = `<p class="state">Loading…</p>`;
  let c;
  try { c = await loadJSON("customers.json"); } catch (err) { return fail(`Customers could not be loaded (${esc(err.message)}). The daily job writes data/customers.json.`); }
  const elig = c.rows.filter((r) => picked.has(c.personas[r[1]]) && r[2] >= lo && r[2] <= hi && r[5] < recent);
  const A = [], B = [];
  for (const r of elig) (fnv(`${name}:${r[0]}`) < shareB ? B : A).push(r);
  const metrics = [["Orders / 90d", 3, (v) => v.toFixed(2)], ["Avg basket", 4, (v) => rp(v)], ["Price sensitivity", 2, (v) => v.toFixed(3)], ["Days since last order", 5, (v) => v.toFixed(1)]];
  const stats = (rows, i) => { const n = rows.length || 1, m = sum(rows, (r) => r[i]) / n; return [m, sum(rows, (r) => (r[i] - m) ** 2) / n]; };
  const bal = metrics.map(([label, i, f]) => { const [ma, va] = stats(A, i), [mb, vb] = stats(B, i); return { label, a: f(ma), b: f(mb), smd: (mb - ma) / (Math.sqrt((va + vb) / 2) || 1) }; });
  const ok = A.length >= 100 && B.length >= 100 && bal.every((x) => Math.abs(x.smd) < 0.1);
  abResult = { name, A, B };
  out.innerHTML = `<div class="strip"><span>Eligible<b>${int(elig.length)}</b></span><span>Group A<b>${int(A.length)}</b></span><span>Group B<b>${int(B.length)}</b></span>
      <span>Check<b class="${ok ? "good" : "bad"}">${ok ? "balanced" : A.length < 100 || B.length < 100 ? "too few customers" : "not balanced, try another name"}</b></span>
      <span class="sp"></span><button class="btn" id="abCsv" type="button">⤓ CSV group list</button></div>
    ${table([{ t: "Metric" }, { t: "Group A", n: 1 }, { t: "Group B", n: 1 }, { t: "Std. difference", n: 1 }],
      bal.map((x) => ({ cells: [x.label, x.a, x.b, { html: `<span class="${Math.abs(x.smd) < 0.1 ? "good" : "bad"}">${x.smd.toFixed(3)}</span>` }] })))}`;
  $("abCsv").onclick = () => download(`${name}-groups.csv`, ["customer_id", "test", "group"], [...abResult.A.map((r) => [r[0], name, "A"]), ...abResult.B.map((r) => [r[0], name, "B"])]);
}

/* ---------- desk ---------- */
function loadDecisions() {
  try { S.decisions = JSON.parse(store("mercury_decisions") || "[]"); } catch { S.decisions = []; }
}
function decide(r, action, note = "") {
  const actor = (store("mercury_actor") || "").trim();
  if (!actor) return "Enter your name in “Reviewing as” first.";
  S.decisions.unshift({ sku_id: r.sku_id, name: r.name, action, old_price: r.current, new_price: r.proposed, gp_impact: r.gp_impact,
    note: note.slice(0, 280), actor, snapshot_date: S.snap.as_of, created_at: new Date().toISOString() });
  S.decisions = S.decisions.slice(0, 1000);
  const saved = store("mercury_decisions", JSON.stringify(S.decisions));
  renderDesk();
  return saved ? null : "Saved for this visit only: browser storage is blocked.";
}
function renderDesk() {
  const q = queue(), t = S.snap.config.desk.review_change;
  const today = S.decisions.filter((d) => d.snapshot_date === S.snap.as_of);
  const n = (a) => today.filter((d) => d.action === a).length;
  $("queueCount").textContent = q.length ? int(q.length) : "";
  $("rdSub").textContent = `changes of ${pct(t, 0)} or more · snapshot ${fmtDate(S.snap.as_of)}`;
  $("queueNote").innerHTML = store("mercury_actor") ? "" : "Add your name in <b>Reviewing as</b> to approve, reject or hold.";
  $("rdKpis").innerHTML = [
    kpi({ label: "Waiting for review", value: int(q.length), main: true, ctx: `GP at stake ${smoney(sum(q, (r) => r.gp_impact))}` }),
    kpi({ label: "Decided today", value: int(today.length) }),
    kpi({ label: "Approved", value: int(n("approve")), tone: "good" }),
    kpi({ label: "Rejected", value: int(n("reject")), tone: n("reject") ? "bad" : null }),
    kpi({ label: "On hold", value: int(n("hold")) }),
    kpi({ label: "GP impact approved", value: smoney(sum(today.filter((d) => d.action === "approve"), (d) => d.gp_impact || 0)), ctx: "30-day volume" }),
  ].join("");
  $("queueSub").textContent = `${int(q.length)} waiting · largest GP impact first · top 50 shown`;
  $("queueTable").innerHTML = table(
    [{ t: "SKU" }, { t: "Product" }, { t: "Category" }, { t: "Current", n: 1 }, { t: "Proposed", n: 1 }, { t: "Change", n: 1 }, { t: "GP impact", n: 1 }, { t: "Reason" }, { t: "Decision" }],
    q.slice(0, 50).map((r) => ({ sku: r.sku_id, cells: [{ html: `<span class="id">${r.sku_id}</span>` }, { html: esc(r.name), cls: "prod" }, r.category,
      rp(r.current), rp(r.proposed), { html: `<span class="${cls(r.change_pct)}">${spct(r.change_pct)}</span>` },
      { html: `<span class="${cls(r.gp_impact)}">${smoney(r.gp_impact)}</span>` }, { html: pill(r.reason) },
      { html: `<span class="act" data-sku="${r.sku_id}"><button class="approve" data-act="approve" type="button">Approve</button><button class="reject" data-act="reject" type="button">Reject</button><button class="hold" data-act="hold" type="button">Hold</button></span>` }] })),
    { click: true, empty: "Queue is clear: nothing above the review threshold is waiting." });
  $("logTable").innerHTML = table(
    [{ t: "When" }, { t: "SKU" }, { t: "Product" }, { t: "Decision" }, { t: "Old", n: 1 }, { t: "New", n: 1 }, { t: "By" }, { t: "Note" }],
    S.decisions.map((d) => ({ sku: d.sku_id, cells: [new Date(d.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }),
      { html: `<span class="id">${esc(d.sku_id)}</span>` }, { html: esc(d.name || ""), cls: "prod" },
      { html: `<span class="pill ${d.action === "reject" ? "high" : d.action === "hold" ? "medium" : "INDEX_MATCH"}">${esc(d.action)}</span>` },
      rp(d.old_price), rp(d.new_price), d.actor, d.note || ""] })),
    { click: true, empty: "No decisions yet. Approve, reject or hold from the queue above or from any SKU's detail panel." });
}

/* ---------- detail drawer ---------- */
function ladder(r) {
  const cfg = S.snap.config.categories[r.category];
  const floor = r.cost / (1 - cfg.min_margin);
  const comps = Object.entries(r.comps);
  const vals = [r.cost, floor, r.current, r.proposed, ...comps.map((c) => c[1])];
  const lo = Math.min(...vals) * 0.97, hi = Math.max(...vals) * 1.03, W = 340, L = 10, R = W - 10;
  const x = (v) => L + ((v - lo) / (hi - lo)) * (R - L);
  const ours = [["cost", r.cost, "tick"], ["floor", floor, "floor"], ["now", r.current, "now"], ["proposed", r.proposed, "prop"]].sort((a, b) => a[1] - b[1]);
  const used = [];
  const labels = ours.map(([label, v, kind]) => {
    const px = x(v); let row = 0;
    while (used[row] != null && px - used[row] < 100) row++;
    used[row] = px;
    const anchor = px < 55 ? "start" : px > W - 55 ? "end" : "middle";
    return `<text x="${px.toFixed(1)}" y="${84 + row * 14}" text-anchor="${anchor}" font-size="10.5" fill="${kind === "prop" ? css("--accent") : css("--ink-2")}" font-weight="${kind === "prop" ? 700 : 400}">${label} ${rp(v)}</text>`;
  }).join("");
  const marks = ours.map(([, v, kind]) => {
    const px = x(v).toFixed(1);
    if (kind === "floor") return `<line x1="${px}" x2="${px}" y1="36" y2="72" stroke="${css("--bad")}" stroke-dasharray="3 3"/>`;
    if (kind === "tick") return `<line x1="${px}" x2="${px}" y1="54" y2="66" stroke="${css("--ink-2")}" stroke-width="2"/>`;
    if (kind === "now") return `<rect x="${px - 5}" y="55" width="10" height="10" fill="${css("--card")}" stroke="${css("--ink")}" stroke-width="1.5"/>`;
    return `<path d="M${px} 52 l8 8 -8 8 -8 -8z" fill="${css("--accent")}"/>`;
  }).join("");
  const compMarks = comps.map(([k, v]) => {
    const px = x(v).toFixed(1), ref = k === r.ref_competitor;
    return `<circle cx="${px}" cy="60" r="${ref ? 5.5 : 4}" fill="${ref ? css("--card") : css("--ink-3")}" stroke="${ref ? css("--accent") : "none"}" stroke-width="2"/>
      <text x="${px}" y="${ref ? 28 : 44}" text-anchor="middle" font-size="10.5" fill="${ref ? css("--accent") : css("--ink-3")}" font-weight="${ref ? 700 : 400}">${ref ? "ref " : ""}${esc(k.replace("Comp ", ""))}</text>`;
  }).join("");
  const h = 84 + (used.length - 1) * 14 + 8;
  return `<svg class="ladder" viewBox="0 0 ${W} ${h}" role="img" aria-label="Price ladder: cost, margin floor, competitor prices, current and proposed price">
    <line x1="${L}" x2="${R}" y1="60" y2="60" stroke="${css("--line")}" stroke-width="2"/>${compMarks}${marks}${labels}</svg>`;
}
function steps(r) {
  const t = r.trace, cfg = S.snap.config, cat = cfg.categories[r.category];
  if (r.reason === "OVERRIDE") return [`A manual override sets the price to ${rp(r.proposed)}.`];
  if (r.reason === "CAMPAIGN") return [`An active campaign sets the price to ${rp(r.proposed)}.`];
  if (r.reason === "NO_COMP_DATA") return [`No usable competitor price: ${t.competitors_seen} seen, ${t.dropped_stale} too old, ${t.dropped_below_cost} below cost. The current price ${rp(r.current)} is kept.`];
  const index = t.overstock ? cat.index_target - cfg.clearance.index_discount : cat.index_target;
  const floor = r.cost / (1 - cat.min_margin);
  return [
    `Reference: ${r.ref_competitor} at ${rp(r.ref_price)}, cheapest of ${t.used} usable prices (${t.dropped_stale} too old, ${t.dropped_below_cost} below cost, ${t.dropped_outlier} extreme promo dropped).`,
    `Target index ${idx(index)}${t.overstock ? ` (${idx(cat.index_target)} minus ${idx(cfg.clearance.index_discount)} clearance; ${r.doi} days of cover)` : ` for ${r.category}`}: ${rp(r.ref_price)} × ${idx(index)} = ${rp(r.ref_price * index)}.`,
    `Margin floor ${pct(cat.min_margin, 0)}: ${rp(r.cost)} ÷ ${(1 - cat.min_margin).toFixed(2)} = ${rp(floor)}. ${t.bound === "MARGIN_FLOOR" ? "The floor is higher, so the floor wins." : "The target clears the floor."}`,
    `Rounded up to a price point: ${rp(t.raw_target)} → ${rp(r.proposed)}.`,
  ];
}
function openDetail(id, opener) {
  const r = S.byId.get(id);
  if (!r) return;
  S.lastFocus = opener || document.activeElement;
  const comps = Object.entries(r.comps).sort((a, b) => a[1] - b[1]);
  const last = S.decisions.find((d) => d.sku_id === r.sku_id && d.snapshot_date === S.snap.as_of);
  const skuAlerts = S.snap.summary.alerts.filter((a) => a.sku_id === r.sku_id);
  const skuEps = S.snap.summary.episodes.filter((e) => e.sku_id === r.sku_id);
  $("detail").innerHTML = `
    <h3>${esc(r.name)}</h3>
    <div class="subt">${r.sku_id} · ${esc(r.category)} · ${esc(r.subcategory)} · ${pill(r.reason)}</div>
    <div class="strip"><span>Current<b>${rp(r.current)}</b></span><span>Proposed<b class="${cls(r.change_pct)}">${rp(r.proposed)}</b></span>
      <span>Change<b class="${cls(r.change_pct)}">${spct(r.change_pct)}</b></span><span>Cost<b>${rp(r.cost)}</b></span><span>Margin<b>${pct(r.margin)}</b></span>
      <span>Index<b>${idx(r.index)}</b></span><span>GP impact 30d<b class="${cls(r.gp_impact)}">${smoney(r.gp_impact)}</b></span></div>
    <div class="dgrid">
      <div>
        <h4>Price ladder</h4>${ladder(r)}
        <h4>How the price was built</h4><ol class="steps">${steps(r).map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
      </div>
      <div>
        <h4>Fresh competitor prices</h4>
        ${comps.length ? table([{ t: "Competitor" }, { t: "Price", n: 1 }, { t: "Our index", n: 1 }],
          comps.map(([k, v]) => ({ cells: [{ html: `${esc(k)}${k === r.ref_competitor ? ` <span class="pill INDEX_MATCH">reference</span>` : ""}` }, rp(v), idx(r.proposed / v)] }))) : `<p class="state">No usable competitor price.</p>`}
        <h4>Recent performance</h4>
        <div class="strip"><span>Margin 7d<b>${pct(r.margin_7d)}</b></span><span>4 weeks before<b>${pct(r.margin_prev)}</b></span>
          <span>Units 30d<b>${int(r.qty_30d)}</b></span><span>On hand<b>${int(r.on_hand)}</b></span><span>Cover<b>${int(r.doi)} days</b></span><span>Revenue 7d<b>${money(r.revenue_7d)}</b></span></div>
        <div id="dWeekly"></div>
      </div>
    </div>
    ${skuAlerts.length ? `<h4>Alerts</h4><ul class="steps">${skuAlerts.map((a) => `<li><span class="pill ${a.severity}">${a.severity}</span> ${esc(a.type)}: ${esc(a.detail)}</li>`).join("")}</ul>` : ""}
    ${skuEps.length ? `<h4>Past price tests</h4><ul class="steps">${skuEps.map((e) => `<li>${esc(e.type)} from ${e.start}: ${rp(e.old_price)} → ${rp(e.new_price)} (${spct(e.price_change)}), units ${spct(e.uplift)}, GP/day ${smoney(e.gp_change_day)}. ${esc(e.verdict)}.</li>`).join("")}</ul>` : ""}
    <h4>Decision</h4>
    ${last ? `<p class="subt">Already ${esc(last.action)} by ${esc(last.actor)} at ${new Date(last.created_at).toLocaleTimeString("en-GB", { timeStyle: "short" })}.</p>` : ""}
    <div class="decide">
      <input id="dActor" placeholder="Your name" value="${esc(store("mercury_actor") || "")}" aria-label="Your name">
      <input id="dNote" placeholder="Note (optional)" aria-label="Note">
      <span class="act"><button class="approve" data-d="approve" type="button">Approve</button><button class="reject" data-d="reject" type="button">Reject</button><button class="hold" data-d="hold" type="button">Hold</button></span>
    </div>
    <p class="msg" id="dMsg" role="status"></p>`;
  $("detail").querySelectorAll("[data-d]").forEach((b) => (b.onclick = () => {
    const name = $("dActor").value.trim().slice(0, 40);
    if (name) { store("mercury_actor", name); $("actor").value = name; }
    const err = decide(r, b.dataset.d, $("dNote").value.trim());
    $("dMsg").innerHTML = err ? `<span class="bad">${esc(err)}</span>` : `Saved: ${b.dataset.d} by ${esc(name)}.`;
  }));
  $("drawer").hidden = false; $("scrim").hidden = false;
  $("closeDrawer").focus();
  loadJSON("sales_weekly.json").then((w) => {
    const arr = w.skus[r.sku_id];
    if (!arr || $("drawer").hidden) return;
    const n = w.weeks.length, units = Array.from({ length: n }, (_, i) => arr[3 * i + 2]);
    const max = Math.max(...units, 1), W = 340, H = 50, bw = W / n;
    $("dWeekly").innerHTML = `<p class="subt" style="margin:8px 0 4px">Units per week, ${n} weeks (first and last partial)</p>
      <svg class="mini" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly units sold">${units.map((u, i) =>
        `<rect x="${(i * bw + 2).toFixed(1)}" y="${(H - (u / max) * (H - 4)).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${((u / max) * (H - 4)).toFixed(1)}" rx="1.5" fill="${alpha(css("--accent"), 0.55)}"><title>${w.weeks[i].start}: ${u} units</title></rect>`).join("")}</svg>`;
  }).catch(() => {});
}
function closeDetail() {
  if ($("drawer").hidden) return;
  $("drawer").hidden = true; $("scrim").hidden = true;
  S.lastFocus?.focus?.();
}

/* ---------- CSV exports ---------- */
const CSV = {
  categories: () => download(`mercury-categories-${S.snap.as_of}.csv`, ["category", "skus", "up", "down", "same", "avg_index", "avg_margin", "review", "gp_impact"],
    Object.entries(S.snap.summary.categories).map(([k, v]) => [k, v.skus, v.up, v.down, v.same, v.avg_index, v.avg_margin, v.review, v.gp_impact])),
  alerts: () => download(`mercury-alerts-${S.snap.as_of}.csv`, ["severity", "type", "sku_id", "name", "detail"], alertRows().map((a) => [a.severity, a.type, a.sku_id, S.byId.get(a.sku_id)?.name, a.detail])),
  prices: () => download(`mercury-prices-${S.snap.as_of}.csv`,
    ["sku_id", "name", "category", "subcategory", "cost", "current", "proposed", "change_pct", "ref_competitor", "ref_price", "index", "margin", "qty_30d", "gp_impact", "reason"],
    S.rows.map((r) => [r.sku_id, r.name, r.category, r.subcategory, r.cost, r.current, r.proposed, r.change_pct, r.ref_competitor, r.ref_price, r.index, r.margin, r.qty_30d, r.gp_impact, r.reason])),
  h2h: () => download(`mercury-head-to-head-${S.snap.as_of}.csv`, ["competitor", "skus", "cheaper", "same", "pricier", "avg_index"],
    Object.entries(S.snap.summary.head_to_head).map(([k, v]) => [k, v.skus, v.cheaper, v.same, v.pricier, v.avg_index])),
  matrix: () => { const m = S.snap.summary.index_matrix, comps = Object.keys(S.snap.summary.head_to_head);
    download(`mercury-index-matrix-${S.snap.as_of}.csv`, ["category", ...comps], Object.entries(m).map(([cat, row]) => [cat, ...comps.map((c) => row[c])])); },
  pivot: async () => { const w = await loadJSON("sales_weekly.json"), metric = segVal("pvMetric");
    download(`mercury-weekly-${metric}-${S.snap.as_of}.csv`, ["sku_id", "name", "category", "subcategory", ...w.weeks.map((x) => x.start)],
      Object.entries(w.skus).filter(([id]) => S.byId.has(id)).map(([id, arr]) => { const r = S.byId.get(id); return [id, r.name, r.category, r.subcategory, ...w.weeks.map((_, i) => pvValue(arr, i, metric))]; })); },
  episodes: () => download(`mercury-price-tests-${S.snap.as_of}.csv`,
    ["sku_id", "type", "start", "days", "old_price", "new_price", "price_change", "units_before", "units_during", "uplift", "gp_day_before", "gp_day_during", "gp_change_day", "verdict"],
    episodeRows().map((e) => [e.sku_id, e.type, e.start, e.days, e.old_price, e.new_price, e.price_change, e.units_before, e.units_during, e.uplift, e.gp_day_before, e.gp_day_during, e.gp_change_day, e.verdict])),
  personas: () => download(`mercury-personas-${S.snap.as_of}.csv`, ["persona", "customers", "gmv", "gmv_share", "orders_per_customer", "avg_basket", "price_sensitivity"],
    Object.entries(S.snap.summary.personas).map(([k, v]) => [k, v.customers, v.gmv, v.gmv_share, v.orders_per_customer, v.avg_basket, v.price_sensitivity])),
  queue: () => download(`mercury-review-queue-${S.snap.as_of}.csv`, ["sku_id", "name", "current", "proposed", "change_pct", "gp_impact", "reason"],
    queue().map((r) => [r.sku_id, r.name, r.current, r.proposed, r.change_pct, r.gp_impact, r.reason])),
  log: () => download("mercury-decisions.csv", ["created_at", "sku_id", "name", "action", "old_price", "new_price", "actor", "note", "snapshot_date"],
    S.decisions.map((d) => [d.created_at, d.sku_id, d.name, d.action, d.old_price, d.new_price, d.actor, d.note, d.snapshot_date])),
};

/* ---------- tabs, theme & init ---------- */
const TABS = ["overview", "alerts", "prices", "competitors", "margin", "results", "customers", "desk"];
const RENDER = { overview: renderOverview, alerts: renderAlerts, prices: renderPrices, competitors: renderCompetitors,
  margin: () => { renderMargin(); renderMarginPivot(); }, results: renderResults, customers: renderCustomers, desk: renderDesk };
const rendered = new Set();
function show(tab) {
  S.tab = tab;
  document.querySelectorAll("#tabs button").forEach((b) => (b.dataset.tab === tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.id === tab));
  if (!rendered.has(tab)) { RENDER[tab](); rendered.add(tab); }
  history.replaceState(null, "", "#" + tab);
}
function setTheme(dark) {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  $("themeBtn").setAttribute("aria-pressed", String(dark));
  store("mercury_theme", dark ? "dark" : "light");
  if (!S.snap) return;
  chartTheme();
  rendered.clear();
  show(S.tab);
}
function setCompact(on) {
  document.body.classList.toggle("compact", on);
  $("compactBtn").setAttribute("aria-pressed", String(on));
  store("mercury_compact", on ? "1" : "0");
}
const SEG_CHANGE = {
  aSev: renderAlerts, fDir: () => { S.page = 0; renderPrices(); }, pvMetric: renderMarginPivot, pvSecond: renderMarginPivot, pvCompare: renderMarginPivot,
  eType: () => { showAllEpisodes = false; renderResults(); }, abShare: () => {},
};
function clearFilters() {
  ["fSearch", "fCat", "fReason"].forEach((id) => ($(id).value = ""));
  document.querySelectorAll('.seg[data-for="fDir"] button').forEach((b, i) => b.classList.toggle("on", i === 0));
  S.page = 0; renderPrices();
}

async function init() {
  if (store("mercury_theme") === "dark") { document.documentElement.dataset.theme = "dark"; $("themeBtn").setAttribute("aria-pressed", "true"); }
  if (store("mercury_compact") === "1") setCompact(true);
  chartTheme();
  try {
    const res = await fetch("data/snapshot.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    S.snap = await res.json();
  } catch (e) {
    $("fresh").textContent = "Snapshot not available";
    document.querySelector("main").innerHTML = `<p class="state err">The snapshot could not be loaded (${esc(e.message)}). The daily job writes data/snapshot.json; if the last run failed, its error report explains why.</p>`;
    return;
  }
  const s = S.snap;
  s.skus.forEach((r) => S.byId.set(r.sku_id, r));
  loadDecisions();
  const gen = new Date(s.generated_at);
  $("fresh").textContent = `data through ${fmtDate(s.summary.sales_through)} · sync ${gen.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · synthetic`;
  $("fCat").innerHTML += Object.keys(s.summary.categories).sort().map((c) => `<option>${esc(c)}</option>`).join("");
  $("fReason").innerHTML += REASONS.map(([k, l]) => `<option value="${k}">${l}</option>`).join("");
  $("aType").innerHTML += [...new Set(s.summary.alerts.map((a) => a.type))].sort().map((t) => `<option>${esc(t)}</option>`).join("");
  $("eVerdict").innerHTML += VERDICTS.map((v) => `<option>${esc(v)}</option>`).join("");
  $("actor").value = store("mercury_actor") || "";
  $("alertCount").textContent = int(s.summary.alerts.filter((a) => a.severity === "high").length);
  $("queueCount").textContent = int(queue().length);

  ["fSearch", "fCat", "fReason"].forEach((id) => $(id).addEventListener("input", () => { S.page = 0; renderPrices(); }));
  $("aType").addEventListener("input", renderAlerts);
  $("eVerdict").addEventListener("input", () => { showAllEpisodes = false; renderEpisodeTable(); });
  $("fClear").onclick = clearFilters;
  $("prev").onclick = () => { S.page = Math.max(0, S.page - 1); renderPrices(); };
  $("next").onclick = () => { S.page += 1; renderPrices(); };
  $("actor").addEventListener("change", () => { store("mercury_actor", $("actor").value.trim().slice(0, 40)); renderDesk(); });
  $("pvCollapse").onclick = () => { PV.open.clear(); renderMarginPivot(); };
  $("abForm").addEventListener("submit", buildGroups);
  $("closeDrawer").onclick = closeDetail;
  $("scrim").onclick = closeDetail;
  $("themeBtn").onclick = () => setTheme(document.documentElement.dataset.theme !== "dark");
  $("compactBtn").onclick = () => setCompact(!document.body.classList.contains("compact"));
  document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => show(b.dataset.tab)));

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDetail();
    if (e.key === "Enter" || e.key === " ") {
      const th = e.target.closest?.("th[data-sort]"), tr = e.target.closest?.("tr.click");
      if (th) { e.preventDefault(); th.click(); } else if (tr && e.target === tr) { e.preventDefault(); openDetail(tr.dataset.sku, tr); }
    }
  });
  document.body.addEventListener("click", (e) => {
    const segBtn = e.target.closest(".seg button");
    if (segBtn) {
      const seg = segBtn.parentElement;
      seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === segBtn));
      SEG_CHANGE[seg.dataset.for]?.();
      return;
    }
    const csvBtn = e.target.closest("[data-csv]");
    if (csvBtn) return void CSV[csvBtn.dataset.csv]();
    if (e.target.closest("[data-clear]")) return clearFilters();
    const tw = e.target.closest(".tw");
    if (tw) { const k = tw.dataset.key; PV.open.has(k) ? PV.open.delete(k) : PV.open.add(k); return void renderMarginPivot(); }
    const act = e.target.closest(".act[data-sku] button");
    if (act) {
      const err = decide(S.byId.get(act.parentElement.dataset.sku), act.dataset.act);
      if (err) { $("queueNote").innerHTML = `<span class="bad">${esc(err)}</span>`; $("actor").focus(); }
      return;
    }
    const th = e.target.closest("th[data-sort]");
    if (th) {
      const k = th.dataset.sort;
      S.sort = S.sort.key === k ? { key: k, dir: -S.sort.dir } : { key: k, dir: ["sku_id", "name", "category", "reason"].includes(k) ? 1 : -1 };
      S.page = 0; return void renderPrices();
    }
    const tr = e.target.closest("tr.click");
    if (tr && !e.target.closest("#drawer")) openDetail(tr.dataset.sku, tr);
  });

  const start = location.hash.slice(1);
  show(TABS.includes(start) ? start : "overview");
}

init();
