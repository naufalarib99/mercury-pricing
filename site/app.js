/* Mercury pricing desk. Plain JS over one snapshot JSON. Review decisions are kept in this browser (demo). */
"use strict";

const S = { snap: null, byId: new Map(), rows: [], sort: { key: "gp_abs", dir: -1 }, page: 0, decisions: [], lastFocus: null };
const PAGE = 100;
const REASONS = [
  ["OVERRIDE", "Override", "Set by hand"],
  ["CAMPAIGN", "Campaign", "Active campaign price"],
  ["NO_COMP_DATA", "No competitor data", "No fresh competitor price, current price kept"],
  ["MARGIN_FLOOR", "Margin floor", "Matching the competitor would break minimum margin"],
  ["CLEARANCE", "Clearance", "Overstocked, priced lower to move stock"],
  ["INDEX_MATCH", "Index match", "Priced to the category's target index"],
];
const REASON_LABEL = Object.fromEntries(REASONS.map(([k, l]) => [k, l]));

/* ---------- helpers ---------- */
const $ = (id) => document.getElementById(id);
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const int = (n) => (n == null ? "–" : Math.round(n).toLocaleString("en-US"));
const rp = (n) => (n == null ? "–" : "Rp" + Math.round(n).toLocaleString("en-US"));
const pct = (x, d = 1) => (x == null ? "–" : (x * 100).toFixed(d) + "%");
const idx = (x) => (x == null ? "–" : x.toFixed(2));
const sign = (x) => (x > 0 ? "+" : x < 0 ? "−" : "");
const spct = (x) => (x == null ? "–" : sign(x) + Math.abs(x * 100).toFixed(1) + "%");
function rpc(n) {
  const a = Math.abs(n);
  const v = a >= 1e9 ? (a / 1e9).toFixed(2) + "B" : a >= 1e6 ? (a / 1e6).toFixed(1) + "M" : a >= 1e3 ? (a / 1e3).toFixed(0) + "K" : String(Math.round(a));
  return sign(n) + "Rp" + v;
}
const dirOf = (r) => (r.proposed > r.current ? "up" : r.proposed < r.current ? "down" : "same");
const cls = (x) => (x > 0 ? "up" : x < 0 ? "down" : "muted");
function store(key, val) {
  try { if (val === undefined) return localStorage.getItem(key); localStorage.setItem(key, val); return true; } catch { return null; }
}
const tag = (reason) => `<span class="tag ${reason}">${esc(REASON_LABEL[reason] || reason)}</span>`;
const fmtDate = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function table(cols, rows, { click = false, sortable = false, empty = "No rows." } = {}) {
  const head = cols.map((c) => {
    const s = sortable && c.sort ? ` data-sort="${c.sort}" tabindex="0"${S.sort.key === c.sort ? ` aria-sort="${S.sort.dir > 0 ? "ascending" : "descending"}"` : ""}` : "";
    return `<th class="${c.n ? "n" : ""}" scope="col"${s}>${esc(c.t)}</th>`;
  }).join("");
  const body = rows.length ? rows.map((r) => `<tr${click ? ` class="click" tabindex="0" data-sku="${esc(r.sku)}"` : ""}>${r.cells
    .map((cell, i) => `<td class="${cols[i].n ? "n " : ""}${cell?.cls || ""}"${cell?.style ? ` style="${cell.style}"` : ""}>${cell?.html ?? esc(cell)}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${cols.length}" class="empty">${empty}</td></tr>`;
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

const money = (n) => (n == null ? "–" : (n < 0 ? "−" : "") + rpc(Math.abs(n)).replace(/^[+−]/, ""));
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

const charts = {};
function chart(id, cfg) {
  charts[id]?.destroy();
  charts[id] = new Chart($(id), cfg);
}

/* ---------- overview ---------- */
function queue() {
  const t = S.snap.config.desk.review_change;
  const done = new Set(S.decisions.filter((d) => d.snapshot_date === S.snap.as_of).map((d) => d.sku_id));
  return S.snap.skus.filter((r) => Math.abs(r.change_pct ?? 0) >= t && !done.has(r.sku_id))
    .sort((a, b) => Math.abs(b.gp_impact) - Math.abs(a.gp_impact));
}

function renderOverview() {
  const s = S.snap, rows = s.skus, m = s.summary;
  const up = rows.filter((r) => dirOf(r) === "up").length, down = rows.filter((r) => dirOf(r) === "down").length;
  const gp = rows.reduce((a, r) => a + r.gp_impact, 0);
  const marginNow = rows.reduce((a, r) => a + (r.current - r.cost) / r.current, 0) / rows.length;
  const marginNew = rows.reduce((a, r) => a + r.margin, 0) / rows.length;
  const q = queue().length;

  $("lead").innerHTML = `On ${fmtDate(s.as_of)} Mercury proposes <b class="up">${int(up)} price increases</b> and
    <b class="down">${int(down)} decreases</b> across ${int(rows.length)} SKUs. At the last 30 days' volume that is
    <b>${rpc(gp)}</b> of gross profit. ${int(m.reasons.MARGIN_FLOOR || 0)} SKUs are held at their margin floor, and
    <b>${int(q)}</b> changes of ${pct(s.config.desk.review_change, 0)} or more are waiting for review.
    ${int(m.alerts.length)} alerts need a look today, ${int(m.alerts.filter((a) => a.severity === "high").length)} of them high.`;

  $("strip").innerHTML = [
    ["SKUs priced", int(rows.length), ""],
    ["Up / down", `${int(up)} / ${int(down)}`, ""],
    ["GP impact, 30 days", rpc(gp), "at constant volume"],
    ["Avg margin", pct(marginNew), `was ${pct(marginNow)}`],
    ["Review queue", int(q), `≥ ${pct(s.config.desk.review_change, 0)} change`],
  ].map(([t, v, n]) => `<div><dt>${t}</dt><dd>${v}${n ? `<small>${n}</small>` : ""}</dd></div>`).join("");

  const cats = Object.entries(m.categories).sort((a, b) => a[1].gp_impact - b[1].gp_impact);
  chart("chImpact", {
    type: "bar",
    data: { labels: cats.map((c) => c[0]), datasets: [{ data: cats.map((c) => c[1].gp_impact / 1e6),
      backgroundColor: cats.map((c) => (c[1].gp_impact < 0 ? css("--down") : css("--up"))), barThickness: 14 }] },
    options: { indexAxis: "y", maintainAspectRatio: false, plugins: { legend: { display: false },
      tooltip: { callbacks: { label: (c) => rpc(c.raw * 1e6) } } },
      scales: { x: { title: { display: true, text: "Gross profit change, Rp million" }, grid: { color: (c) => (c.tick.value === 0 ? css("--ink-2") : css("--rule")) } },
        y: { grid: { display: false } } } },
  });

  const h = m.change_histogram, neg = (b) => b.bucket.startsWith("<") || b.bucket.startsWith("-");
  chart("chHist", {
    type: "bar",
    data: { labels: h.map((b) => b.bucket), datasets: [{ data: h.map((b) => b.skus),
      backgroundColor: h.map((b) => (b.bucket === "No change" ? css("--ink-3") : neg(b) ? css("--down") : css("--up"))) }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false } },
      scales: { x: { grid: { display: false }, ticks: { maxRotation: 60, minRotation: 60 } }, y: { title: { display: true, text: "SKUs" } } } },
  });

  const colors = { OVERRIDE: css("--ink"), CAMPAIGN: css("--ink-2"), NO_COMP_DATA: css("--rule-2"), MARGIN_FLOOR: css("--up"), CLEARANCE: css("--warn"), INDEX_MATCH: css("--accent") };
  const total = rows.length;
  $("reasonBar").innerHTML = REASONS.map(([k]) => `<span style="width:${((m.reasons[k] || 0) / total) * 100}%;background:${colors[k]}" title="${esc(REASON_LABEL[k])}: ${int(m.reasons[k] || 0)}"></span>`).join("");
  $("reasonLegend").innerHTML = REASONS.map(([k, l, d]) => `<li><i style="background:${colors[k]}"></i><span>${l}</span><span class="num">${int(m.reasons[k] || 0)}</span><em>${d}</em></li>`).join("");

  $("checks").innerHTML = m.data_health.map((c) => `<li><span class="mark ${c.blocking ? (c.ok ? "ok" : "bad") : "info"}">${c.blocking ? (c.ok ? "✓" : "✕") : "–"}</span>
    <span>${esc(c.check)}<small>${esc(c.limit)}</small></span><span class="num">${int(c.value)}</span></li>`).join("");

  const maxGp = Math.max(...cats.map((c) => Math.abs(c[1].gp_impact)));
  const catRows = Object.entries(m.categories).sort((a, b) => b[1].skus - a[1].skus);
  $("catTable").innerHTML = table(
    [{ t: "Category" }, { t: "SKUs", n: 1 }, { t: "Up", n: 1 }, { t: "Down", n: 1 }, { t: "Avg index", n: 1 }, { t: "Avg margin", n: 1 }, { t: "In review", n: 1 }, { t: "GP impact, 30d", n: 1 }],
    catRows.map(([k, v]) => ({ cells: [k, int(v.skus), int(v.up), int(v.down), idx(v.avg_index), pct(v.avg_margin), int(v.review),
      { html: `<span class="${cls(v.gp_impact)}">${rpc(v.gp_impact)}</span><span class="bar ${v.gp_impact < 0 ? "down" : "up"}" style="width:${(Math.abs(v.gp_impact) / maxGp) * 80}px"></span>` }] })));
}

/* ---------- proposed prices ---------- */
const SORTERS = {
  sku_id: (r) => r.sku_id, name: (r) => r.name, category: (r) => r.category, current: (r) => r.current, proposed: (r) => r.proposed,
  change_pct: (r) => r.change_pct ?? 0, index: (r) => r.index ?? -1, margin: (r) => r.margin, qty_30d: (r) => r.qty_30d,
  gp_impact: (r) => r.gp_impact, gp_abs: (r) => Math.abs(r.gp_impact), reason: (r) => r.reason,
};

function renderPrices() {
  const q = $("fSearch").value.trim().toLowerCase(), cat = $("fCat").value, rs = $("fReason").value, d = $("fDir").value;
  const key = SORTERS[S.sort.key], dir = S.sort.dir;
  S.rows = S.snap.skus.filter((r) => (!q || r.sku_id.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)) &&
    (!cat || r.category === cat) && (!rs || r.reason === rs) && (!d || dirOf(r) === d))
    .sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
  const pages = Math.max(1, Math.ceil(S.rows.length / PAGE));
  S.page = Math.min(S.page, pages - 1);
  const slice = S.rows.slice(S.page * PAGE, (S.page + 1) * PAGE);
  const filtered = q || cat || rs || d;
  $("fCount").textContent = `${int(S.rows.length)} of ${int(S.snap.skus.length)} SKUs${S.sort.key === "gp_abs" ? " · largest gross-profit impact first" : ""}`;
  $("page").textContent = S.rows.length ? `${int(S.page * PAGE + 1)}–${int(S.page * PAGE + slice.length)} of ${int(S.rows.length)}` : "";
  $("prev").disabled = S.page === 0; $("next").disabled = S.page >= pages - 1;
  $("priceTable").innerHTML = table(
    [{ t: "SKU", sort: "sku_id" }, { t: "Product", sort: "name" }, { t: "Category", sort: "category" }, { t: "Current", n: 1, sort: "current" },
      { t: "Proposed", n: 1, sort: "proposed" }, { t: "Change", n: 1, sort: "change_pct" }, { t: "Index", n: 1, sort: "index" },
      { t: "Margin", n: 1, sort: "margin" }, { t: "Units 30d", n: 1, sort: "qty_30d" }, { t: "GP impact", n: 1, sort: "gp_impact" }, { t: "Reason", sort: "reason" }],
    slice.map((r) => ({ sku: r.sku_id, cells: [{ html: `<span class="id num">${r.sku_id}</span>` }, { html: esc(r.name), cls: "prod" }, r.category,
      rp(r.current), rp(r.proposed),
      { html: `<span class="${cls(r.change_pct)}">${spct(r.change_pct)}</span><span class="bar ${dirOf(r)}" style="width:${Math.min(Math.abs(r.change_pct || 0), 0.3) / 0.3 * 36}px"></span>` },
      idx(r.index), pct(r.margin), int(r.qty_30d), { html: `<span class="${cls(r.gp_impact)}">${rpc(r.gp_impact)}</span>` }, { html: tag(r.reason) }] })),
    { click: true, sortable: true, empty: filtered ? `No SKUs match these filters.<button class="ghost" data-clear>Clear filters</button>` : "No SKUs in this snapshot." });
}

/* ---------- competitors ---------- */
function heat(i) {
  if (i == null) return "";
  const t = Math.max(-1, Math.min(1, (i - 1) / 0.08));
  return t < 0 ? `background:rgba(45,106,79,${(-t * 0.32).toFixed(3)})` : `background:rgba(168,72,26,${(t * 0.32).toFixed(3)})`;
}

function renderCompetitors() {
  const m = S.snap.summary, h = Object.entries(m.head_to_head);
  const tot = h.reduce((a, [, v]) => ({ skus: a.skus + v.skus, cheaper: a.cheaper + v.cheaper, pricier: a.pricier + v.pricier }), { skus: 0, cheaper: 0, pricier: 0 });
  const hardest = [...h].sort((a, b) => b[1].pricier / b[1].skus - a[1].pricier / a[1].skus)[0];
  $("compLead").innerHTML = `Across ${h.length} competitors, proposed prices are <b class="down">cheaper on ${pct(tot.cheaper / tot.skus, 0)}</b> of
    overlapping SKUs and <b class="up">pricier on ${pct(tot.pricier / tot.skus, 0)}</b>. ${esc(hardest[0])} is the hardest to beat: we are pricier on
    ${pct(hardest[1].pricier / hardest[1].skus, 0)} of the SKUs we share.`;

  const c = { cheaper: css("--down"), same: css("--rule-2"), pricier: css("--up") };
  $("h2hTable").innerHTML = table(
    [{ t: "Competitor" }, { t: "SKUs compared", n: 1 }, { t: "Cheaper · same · pricier" }, { t: "Cheaper", n: 1 }, { t: "Pricier", n: 1 }, { t: "Avg index", n: 1 }, { t: "Chosen as reference", n: 1 }],
    h.map(([k, v]) => ({ cells: [k, int(v.skus),
      { html: `<span class="split">${["cheaper", "same", "pricier"].map((x) => `<span style="width:${(v[x] / v.skus) * 100}%;background:${c[x]}"></span>`).join("")}</span>` },
      { html: `<span class="down">${pct(v.cheaper / v.skus, 0)}</span>` }, { html: `<span class="up">${pct(v.pricier / v.skus, 0)}</span>` },
      idx(v.avg_index), int(m.ref_competitors[k] || 0)] })));

  const comps = h.map(([k]) => k);
  const mx = Object.entries(m.index_matrix);
  $("matrix").innerHTML = table([{ t: "Category" }, ...comps.map((k) => ({ t: k, n: 1 }))],
    mx.map(([cat, row]) => ({ cells: [cat, ...comps.map((k) => ({ html: idx(row[k]), cls: "heat", style: heat(row[k]) }))] })));

  const top = S.snap.skus.filter((r) => r.index != null).sort((a, b) => b.index - a.index).slice(0, 25);
  $("topIndex").innerHTML = table(
    [{ t: "SKU" }, { t: "Product" }, { t: "Proposed", n: 1 }, { t: "Reference", n: 1 }, { t: "Index", n: 1 }, { t: "Margin", n: 1 }, { t: "Reason" }],
    top.map((r) => ({ sku: r.sku_id, cells: [{ html: `<span class="id num">${r.sku_id}</span>` }, { html: esc(r.name), cls: "prod" }, rp(r.proposed),
      `${rp(r.ref_price)} · ${r.ref_competitor}`, { html: `<span class="up">${idx(r.index)}</span>` }, pct(r.margin), { html: tag(r.reason) }] })), { click: true });
}

/* ---------- margin ---------- */
function renderMargin() {
  const d = S.snap.summary.margin_daily;
  chart("chMargin", {
    data: { labels: d.map((x) => x.date.slice(5)), datasets: [
      { type: "line", label: "Gross margin", data: d.map((x) => x.margin * 100), borderColor: css("--accent"), borderWidth: 2, pointRadius: 0, yAxisID: "m", tension: 0 },
      { type: "bar", label: "Revenue", data: d.map((x) => x.revenue / 1e6), backgroundColor: css("--rule-2"), yAxisID: "r" }] },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      plugins: { legend: { position: "top", align: "end", labels: { boxWidth: 12 } },
        tooltip: { callbacks: { label: (c) => (c.dataset.yAxisID === "m" ? `Margin ${c.raw.toFixed(1)}%` : `Revenue ${rpc(c.raw * 1e6)}`) } } },
      scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 12 } },
        r: { position: "left", title: { display: true, text: "Revenue, Rp million" }, grid: { color: css("--rule") } },
        m: { position: "right", title: { display: true, text: "Gross margin, %" }, grid: { display: false },
          suggestedMin: Math.floor(Math.min(...d.map((x) => x.margin * 100)) - 2), suggestedMax: Math.ceil(Math.max(...d.map((x) => x.margin * 100)) + 2) } } },
  });

  const byCat = {};
  for (const x of S.snap.summary.margin_daily_category) (byCat[x.category] ??= []).push(x.margin);
  const all = Object.values(byCat).flat().filter((v) => v != null);
  const lo = Math.min(...all), hi = Math.max(...all), W = 260, H = 54;
  const y = (v) => H - 4 - ((v - lo) / (hi - lo)) * (H - 8);
  $("multiples").innerHTML = Object.entries(byCat).sort().map(([cat, ser]) => {
    const pts = ser.map((v, i) => `${((i / (ser.length - 1)) * W).toFixed(1)},${y(v ?? lo).toFixed(1)}`).join(" ");
    const last7 = ser.slice(-7).filter((v) => v != null), avg = last7.reduce((a, b) => a + b, 0) / last7.length;
    return `<div class="mult"><header><span>${esc(cat)}</span><b>${pct(avg)}</b></header>
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(cat)} gross margin, 90 days, 7-day average ${pct(avg)}">
      <polyline points="${pts}" fill="none" stroke="${css("--accent")}" stroke-width="1.4" vector-effect="non-scaling-stroke"/></svg></div>`;
  }).join("");
}

/* ---------- desk ---------- */
function loadDecisions() {
  try { S.decisions = JSON.parse(store("mercury_decisions") || "[]"); } catch { S.decisions = []; }
}

function decide(r, action, note = "") {
  const actor = (store("mercury_actor") || "").trim();
  if (!actor) return "Enter your name in “Reviewing as” first.";
  S.decisions.unshift({ sku_id: r.sku_id, name: r.name, action, old_price: r.current, new_price: r.proposed,
    note: note.slice(0, 280), actor, snapshot_date: S.snap.as_of, created_at: new Date().toISOString() });
  S.decisions = S.decisions.slice(0, 1000);
  const saved = store("mercury_decisions", JSON.stringify(S.decisions));
  renderDesk();
  return saved ? null : "Saved for this visit only: browser storage is blocked.";
}

function renderDesk() {
  const q = queue(), t = S.snap.config.desk.review_change;
  $("queueCount").textContent = q.length ? int(q.length) : "";
  $("queueSub").textContent = `${int(q.length)} SKUs change by ${pct(t, 0)} or more and have no decision yet. Largest gross-profit impact first; showing the top 50.`;
  $("queueNote").textContent = store("mercury_actor") ? "" : "Add your name to approve, reject or hold.";
  $("queueTable").innerHTML = table(
    [{ t: "SKU" }, { t: "Product" }, { t: "Current", n: 1 }, { t: "Proposed", n: 1 }, { t: "Change", n: 1 }, { t: "GP impact", n: 1 }, { t: "Reason" }, { t: "Decision" }],
    q.slice(0, 50).map((r) => ({ sku: r.sku_id, cells: [{ html: `<span class="id num">${r.sku_id}</span>` }, { html: esc(r.name), cls: "prod" },
      rp(r.current), rp(r.proposed), { html: `<span class="${cls(r.change_pct)}">${spct(r.change_pct)}</span>` },
      { html: `<span class="${cls(r.gp_impact)}">${rpc(r.gp_impact)}</span>` }, { html: tag(r.reason) },
      { html: `<span class="act" data-sku="${r.sku_id}"><button class="approve" data-act="approve">Approve</button><button class="reject" data-act="reject">Reject</button><button data-act="hold">Hold</button></span>` }] })),
    { click: true, empty: "Queue is clear. Nothing above the review threshold is waiting." });
  $("logTable").innerHTML = table(
    [{ t: "When" }, { t: "SKU" }, { t: "Product" }, { t: "Decision" }, { t: "Old", n: 1 }, { t: "New", n: 1 }, { t: "By" }, { t: "Note" }],
    S.decisions.map((d) => ({ sku: d.sku_id, cells: [new Date(d.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }),
      { html: `<span class="id num">${esc(d.sku_id)}</span>` }, { html: esc(d.name || ""), cls: "prod" },
      { html: `<span class="${d.action === "approve" ? "down" : d.action === "reject" ? "up" : "muted"}">${esc(d.action)}</span>` },
      rp(d.old_price), rp(d.new_price), d.actor, d.note || ""] })),
    { click: true, empty: "No decisions yet. Approve, reject or hold a price from the queue or any SKU's detail panel." });
}

/* ---------- detail drawer ---------- */
function ladder(r) {
  const cfg = S.snap.config.categories[r.category];
  const floor = r.cost / (1 - cfg.min_margin);
  const comps = Object.entries(r.comps);
  const vals = [r.cost, floor, r.current, r.proposed, ...comps.map((c) => c[1])];
  const lo = Math.min(...vals) * 0.97, hi = Math.max(...vals) * 1.03, W = 452, L = 14, R = W - 14;
  const x = (v) => L + ((v - lo) / (hi - lo)) * (R - L);
  const ours = [["cost", r.cost, "tick"], ["floor", floor, "floor"], ["now", r.current, "now"], ["proposed", r.proposed, "prop"]].sort((a, b) => a[1] - b[1]);
  const rowsUsed = [];
  const labels = ours.map(([label, v, kind]) => {
    const px = x(v); let row = 0;
    while (rowsUsed[row] != null && px - rowsUsed[row] < 110) row++;
    rowsUsed[row] = px;
    const anchor = px < 60 ? "start" : px > W - 60 ? "end" : "middle";
    return `<text x="${px.toFixed(1)}" y="${86 + row * 15}" text-anchor="${anchor}" font-size="11" fill="${kind === "prop" ? css("--accent") : css("--ink-2")}" font-weight="${kind === "prop" ? 600 : 400}">${label} ${rp(v)}</text>`;
  }).join("");
  const marks = ours.map(([, v, kind]) => {
    const px = x(v).toFixed(1);
    if (kind === "floor") return `<line x1="${px}" x2="${px}" y1="36" y2="72" stroke="${css("--up")}" stroke-dasharray="3 3"/>`;
    if (kind === "tick") return `<line x1="${px}" x2="${px}" y1="54" y2="66" stroke="${css("--ink-2")}" stroke-width="2"/>`;
    if (kind === "now") return `<rect x="${px - 5}" y="55" width="10" height="10" fill="${css("--surface")}" stroke="${css("--ink")}" stroke-width="1.5"/>`;
    return `<path d="M${px} 52 l8 8 -8 8 -8 -8z" fill="${css("--accent")}"/>`;
  }).join("");
  const compMarks = comps.map(([k, v]) => {
    const px = x(v).toFixed(1), ref = k === r.ref_competitor;
    return `<circle cx="${px}" cy="60" r="${ref ? 5.5 : 4}" fill="${ref ? css("--surface") : css("--ink-3")}" stroke="${ref ? css("--accent") : "none"}" stroke-width="2"/>
      <text x="${px}" y="${ref ? 28 : 44}" text-anchor="middle" font-size="11" fill="${ref ? css("--accent") : css("--ink-3")}" font-weight="${ref ? 600 : 400}">${ref ? "ref " : ""}${esc(k.replace("Comp ", ""))}</text>`;
  }).join("");
  const h = 86 + (rowsUsed.length - 1) * 15 + 10;
  return `<svg class="ladder" viewBox="0 0 ${W} ${h}" role="img" aria-label="Price ladder: cost, margin floor, competitor prices, current and proposed price">
    <line x1="${L}" x2="${R}" y1="60" y2="60" stroke="${css("--rule-2")}"/>${compMarks}${marks}${labels}</svg>`;
}

function steps(r) {
  const t = r.trace, cfg = S.snap.config, cat = cfg.categories[r.category];
  if (r.reason === "OVERRIDE") return [`A manual override sets the price to ${rp(r.proposed)}.`];
  if (r.reason === "CAMPAIGN") return [`An active campaign sets the price to ${rp(r.proposed)}.`];
  if (r.reason === "NO_COMP_DATA") return [`No usable competitor price: ${t.competitors_seen} seen, ${t.dropped_stale} too old, ${t.dropped_below_cost} below cost. The current price ${rp(r.current)} is kept.`];
  const index = t.overstock ? cat.index_target - cfg.clearance.index_discount : cat.index_target;
  const floor = r.cost / (1 - cat.min_margin);
  return [
    `Reference: ${r.ref_competitor} at ${rp(r.ref_price)}, the cheapest of ${t.used} usable prices (${t.dropped_stale} too old, ${t.dropped_below_cost} below cost, ${t.dropped_outlier} extreme promo dropped).`,
    `Target index ${idx(index)}${t.overstock ? ` (${r.category} ${idx(cat.index_target)} minus ${idx(cfg.clearance.index_discount)} clearance, stock covers ${r.doi} days)` : ` for ${r.category}`}: ${rp(r.ref_price)} × ${idx(index)} = ${rp(r.ref_price * index)}.`,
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
    <p class="sub"><span class="num">${r.sku_id}</span> · ${esc(r.category)} · ${tag(r.reason)}</p>
    <dl class="facts">
      <div><dt>Current</dt><dd>${rp(r.current)}</dd></div>
      <div><dt>Proposed</dt><dd class="${cls(r.change_pct)}">${rp(r.proposed)}</dd></div>
      <div><dt>Change</dt><dd class="${cls(r.change_pct)}">${spct(r.change_pct)}</dd></div>
      <div><dt>Margin</dt><dd>${pct(r.margin)}</dd></div>
      <div><dt>Index</dt><dd>${idx(r.index)}</dd></div>
      <div><dt>GP impact, 30d</dt><dd class="${cls(r.gp_impact)}">${rpc(r.gp_impact)}</dd></div>
    </dl>
    <h4>Price ladder</h4>${ladder(r)}
    <h4>Recent performance</h4>
    <dl class="facts">
      <div><dt>Margin, last 7 days</dt><dd>${pct(r.margin_7d)}</dd></div>
      <div><dt>4 weeks before</dt><dd>${pct(r.margin_prev)}</dd></div>
      <div><dt>Units, 30 days</dt><dd>${int(r.qty_30d)}</dd></div>
      <div><dt>On hand</dt><dd>${int(r.on_hand)}</dd></div>
      <div><dt>Days of cover</dt><dd>${int(r.doi)}</dd></div>
      <div><dt>Revenue, 7 days</dt><dd>${money(r.revenue_7d)}</dd></div>
    </dl>
    <div id="dWeekly"></div>
    ${skuAlerts.length ? `<h4>Alerts</h4><ul class="steps">${skuAlerts.map((a) => `<li><span class="sev ${a.severity}">${a.severity}</span> ${esc(a.type)}: ${esc(a.detail)}</li>`).join("")}</ul>` : ""}
    ${skuEps.length ? `<h4>Past price tests</h4><ul class="steps">${skuEps.map((e) => `<li>${esc(e.type)} from ${e.start}: ${rp(e.old_price)} → ${rp(e.new_price)} (${spct(e.price_change)}), units ${spct(e.uplift)}, GP/day ${money(e.gp_change_day)}. ${esc(e.verdict)}.</li>`).join("")}</ul>` : ""}
    <h4>How the price was built</h4><ol class="steps">${steps(r).map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
    <h4>Fresh competitor prices</h4>
    ${comps.length ? `<table class="complist"><tbody>${comps.map(([k, v]) => `<tr><td>${esc(k)}${k === r.ref_competitor ? " <span class=\"tag INDEX_MATCH\">reference</span>" : ""}</td>
      <td class="n">${rp(v)}</td><td class="n">${idx(r.proposed / v)}</td></tr>`).join("")}</tbody></table>` : `<p class="sub">None usable.</p>`}
    <h4>Decision</h4>
    ${last ? `<p class="sub">Already ${esc(last.action)}d by ${esc(last.actor)} at ${new Date(last.created_at).toLocaleTimeString("en-GB", { timeStyle: "short" })}.</p>` : ""}
    <div class="decide">
      <input id="dActor" placeholder="Your name" value="${esc(store("mercury_actor") || "")}" aria-label="Your name">
      <input id="dNote" placeholder="Note (optional)" aria-label="Note">
      <span class="act"><button class="approve" data-d="approve">Approve</button><button class="reject" data-d="reject">Reject</button><button data-d="hold">Hold</button></span>
    </div>
    <p class="msg" id="dMsg" role="status"></p>`;
  $("detail").querySelectorAll("[data-d]").forEach((b) => (b.onclick = () => {
    const name = $("dActor").value.trim().slice(0, 40);
    if (name) { store("mercury_actor", name); $("actor").value = name; }
    const err = decide(r, b.dataset.d, $("dNote").value.trim());
    $("dMsg").innerHTML = err ? `<span class="err">${esc(err)}</span>` : `Saved: ${b.dataset.d} by ${esc(name)}.`;
  }));
  $("drawer").hidden = false; $("scrim").hidden = false;
  $("closeDrawer").focus();
  loadJSON("sales_weekly.json").then((w) => {
    const arr = w.skus[r.sku_id];
    if (!arr || $("drawer").hidden) return;
    const n = w.weeks.length, units = Array.from({ length: n }, (_, i) => arr[3 * i + 2]);
    const max = Math.max(...units, 1), W = 452, H = 56, bw = W / n;
    $("dWeekly").innerHTML = `<p class="sub">Units per week, ${n} weeks (first and last weeks are partial)</p>
      <svg class="mini" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly units sold">${units.map((u, i) =>
        `<rect x="${(i * bw + 2).toFixed(1)}" y="${(H - (u / max) * (H - 4)).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${((u / max) * (H - 4)).toFixed(1)}" fill="${css("--rule-2")}"><title>${w.weeks[i].start}: ${u} units</title></rect>`).join("")}</svg>`;
  }).catch(() => {});
}

function closeDetail() {
  if ($("drawer").hidden) return;
  $("drawer").hidden = true; $("scrim").hidden = true;
  S.lastFocus?.focus?.();
}

/* ---------- alerts ---------- */
function alertRows() {
  const t = $("aType").value, sv = $("aSev").value;
  return S.snap.summary.alerts.filter((a) => (!t || a.type === t) && (!sv || a.severity === sv));
}

function renderAlerts() {
  const all = S.snap.summary.alerts, by = {};
  all.forEach((a) => (by[a.type] = (by[a.type] || 0) + 1));
  $("alertLead").innerHTML = `${int(all.length)} things to check today: ` + Object.entries(by).sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `<b>${int(n)}</b> ${esc(t.toLowerCase())}`).join(", ") + ".";
  const rows = alertRows();
  $("alertTable").innerHTML = table(
    [{ t: "Severity" }, { t: "Alert" }, { t: "SKU" }, { t: "Product" }, { t: "Category" }, { t: "What we see" }],
    rows.map((a) => { const r = S.byId.get(a.sku_id); return { sku: a.sku_id, cells: [{ html: `<span class="sev ${a.severity}">${a.severity}</span>` }, a.type,
      { html: `<span class="id num">${a.sku_id}</span>` }, { html: esc(r?.name), cls: "prod" }, r?.category, { html: esc(a.detail), cls: "wrap" }] }; }),
    { click: true, empty: "No alerts match these filters." });
}

/* ---------- margin pivot ---------- */
const PV = { data: null, open: new Set(), cat: {}, sub: {}, skusOf: {} };
const PV_METRICS = { rev: "Revenue", gp: "Gross profit", mgn: "Margin %", units: "Units" };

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
  if (metric === "mgn") { const d = (v - prev) * 100; return `<em class="${cls(d)}">${sign(d)}${Math.abs(d).toFixed(1)} pt</em>`; }
  if (!prev) return "";
  const d = v / prev - 1;
  return `<em class="${cls(d)}">${spct(d)}</em>`;
}

async function renderMarginPivot() {
  if (!PV.data) {
    try { PV.data = await loadJSON("sales_weekly.json"); } catch (e) { $("pivot").innerHTML = `<p class="empty">Weekly sales not available (${esc(e.message)}).</p>`; return; }
    const n = PV.data.weeks.length;
    const add = (map, k, arr) => { const t = (map[k] ??= new Array(3 * n).fill(0)); arr.forEach((v, i) => (t[i] += v)); };
    for (const [id, arr] of Object.entries(PV.data.skus)) {
      const r = S.byId.get(id);
      if (!r) continue;
      const sk = r.category + "|" + r.subcategory;
      add(PV.cat, r.category, arr); add(PV.sub, sk, arr);
      (PV.skusOf[sk] ??= []).push(id);
    }
  }
  const weeks = PV.data.weeks, n = weeks.length, metric = $("pvMetric").value, second = $("pvSecond").value, cmp = $("pvCompare").value;
  const cell = (arr, w) => {
    const v = pvValue(arr, w, metric);
    return `${pvFmt(metric, v)}${second && second !== metric ? `<small>${pvFmt(second, pvValue(arr, w, second))}</small>` : ""}${cmp && w > 0 ? pvDelta(metric, v, pvValue(arr, w - 1, metric)) : ""}`;
  };
  const totalCell = (arr) => { const t = pvTotal(arr, n); return `<b>${pvFmt(metric, pvValue(t, 0, metric))}</b>${second && second !== metric ? `<small>${pvFmt(second, pvValue(t, 0, second))}</small>` : ""}`; };
  const sortKey = (arr) => { const t = pvTotal(arr, n); return pvValue(t, 0, metric === "mgn" ? "rev" : metric) ?? 0; };
  const head = `<tr><th scope="col">Category / product type / SKU</th>${weeks.map((w) => `<th class="n wk" scope="col" title="${w.start} to ${w.end}, ${w.days} days with data">${new Date(w.start + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })}${w.days < 7 ? "*" : ""}</th>`).join("")}<th class="n" scope="col">Total</th></tr>`;
  const rows = [];
  for (const cat of Object.keys(PV.cat).sort((a, b) => sortKey(PV.cat[b]) - sortKey(PV.cat[a]))) {
    const ck = "c:" + cat, open = PV.open.has(ck);
    rows.push(`<tr class="l0"><td><button class="tw" data-key="${esc(ck)}" aria-expanded="${open}">${esc(cat)}</button></td>${weeks.map((_, w) => `<td class="n">${cell(PV.cat[cat], w)}</td>`).join("")}<td class="n">${totalCell(PV.cat[cat])}</td></tr>`);
    if (!open) continue;
    const subs = Object.keys(PV.sub).filter((k) => k.startsWith(cat + "|")).sort((a, b) => sortKey(PV.sub[b]) - sortKey(PV.sub[a]));
    for (const sk of subs) {
      const key = "s:" + sk, so = PV.open.has(key), ids = PV.skusOf[sk];
      rows.push(`<tr class="l1"><td><button class="tw" data-key="${esc(key)}" aria-expanded="${so}">${esc(sk.split("|")[1])} <span class="muted">· ${ids.length} SKUs</span></button></td>${weeks.map((_, w) => `<td class="n">${cell(PV.sub[sk], w)}</td>`).join("")}<td class="n">${totalCell(PV.sub[sk])}</td></tr>`);
      if (!so) continue;
      const top = [...ids].sort((a, b) => sortKey(PV.data.skus[b]) - sortKey(PV.data.skus[a])).slice(0, 25);
      for (const id of top) rows.push(`<tr class="l2 click" tabindex="0" data-sku="${id}"><td title="${esc(S.byId.get(id).name)}">${esc(S.byId.get(id).name)}</td>${weeks.map((_, w) => `<td class="n">${cell(PV.data.skus[id], w)}</td>`).join("")}<td class="n">${totalCell(PV.data.skus[id])}</td></tr>`);
      if (ids.length > 25) rows.push(`<tr class="l2"><td colspan="${n + 2}" class="muted">Top 25 of ${ids.length} SKUs by ${PV_METRICS[metric === "mgn" ? "rev" : metric].toLowerCase()}. Search the rest in Proposed prices.</td></tr>`);
    }
  }
  $("pivot").innerHTML = `<table><thead>${head}</thead><tbody>${rows.join("")}</tbody></table>`;
}

/* ---------- price tests (episodes) ---------- */
const VERDICTS = ["Volume and GP up", "GP up, little volume change", "Volume up, GP down", "No lift, GP down"];
function episodeRows() {
  const t = $("eType").value, v = $("eVerdict").value;
  return S.snap.summary.episodes.filter((e) => (!t || e.type === t) && (!v || e.verdict === v));
}

function renderResults() {
  const eps = S.snap.summary.episodes;
  const up = eps.filter((e) => e.gp_change_day > 0), burn = eps.filter((e) => e.verdict === "Volume up, GP down");
  const promos = eps.filter((e) => e.type === "promo");
  const med = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : null; };
  $("resLead").innerHTML = `Of ${int(eps.length)} past promos and price changes, <b class="down">${int(up.length)} raised gross profit</b>.
    <b class="up">${int(burn.length)}</b> lifted volume but gave away more margin than they won back. The typical promo lifted units by
    <b>${spct(med(promos.map((e) => e.uplift)))}</b> for a price cut of ${spct(med(promos.map((e) => e.price_change)))}.`;
  $("resStrip").innerHTML = [
    ["Episodes measured", int(eps.length), ""],
    ["Raised GP", int(up.length), pct(up.length / eps.length, 0)],
    ["Volume up, GP down", int(burn.length), pct(burn.length / eps.length, 0)],
    ["Median promo uplift", spct(med(promos.map((e) => e.uplift))), "units per day"],
    ["Net GP per day", money(eps.reduce((a, e) => a + e.gp_change_day, 0)), "all episodes"],
  ].map(([t, v, n]) => `<div><dt>${t}</dt><dd>${v}${n ? `<small>${n}</small>` : ""}</dd></div>`).join("");

  chart("chEpisodes", {
    type: "scatter",
    data: { datasets: [{ data: eps.map((e) => ({ x: e.price_change * 100, y: e.uplift * 100, e })),
      pointBackgroundColor: eps.map((e) => (e.gp_change_day > 0 ? css("--down") : css("--up"))), pointRadius: 3.5, pointHoverRadius: 6 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false },
      tooltip: { callbacks: { label: (c) => { const e = c.raw.e; return `${e.sku_id} ${e.type}: price ${spct(e.price_change)}, units ${spct(e.uplift)}, GP/day ${money(e.gp_change_day)}`; } } } },
      onClick: (_, els) => { if (els[0]) openDetail(eps[els[0].index].sku_id); },
      scales: { x: { title: { display: true, text: "Price change, %" }, grid: { color: (c) => (c.tick.value === 0 ? css("--ink-2") : css("--rule")) } },
        y: { title: { display: true, text: "Units per day vs baseline, %" }, grid: { color: (c) => (c.tick.value === 0 ? css("--ink-2") : css("--rule")) } } } },
  });

  const types = ["promo", "price change"];
  $("verdictTable").innerHTML = table([{ t: "Verdict" }, ...types.map((t) => ({ t: t === "promo" ? "Promos" : "Price changes", n: 1 }))],
    VERDICTS.map((v) => ({ cells: [{ html: `<span class="verdict"><i style="background:${v.includes("GP up") ? css("--down") : css("--up")}"></i>${esc(v)}</span>` },
      ...types.map((t) => int(eps.filter((e) => e.type === t && e.verdict === v).length))] })));
  renderEpisodeTable();
}

let showAllEpisodes = false;
function renderEpisodeTable() {
  const all = episodeRows(), rows = showAllEpisodes ? all : all.slice(0, 50);
  $("episodeTable").innerHTML = table(
    [{ t: "SKU" }, { t: "Product" }, { t: "Type" }, { t: "Start" }, { t: "Days", n: 1 }, { t: "Price", n: 1 }, { t: "Change", n: 1 },
      { t: "Units/day before → during", n: 1 }, { t: "Uplift", n: 1 }, { t: "GP/day change", n: 1 }, { t: "Verdict" }],
    rows.map((e) => ({ sku: e.sku_id, cells: [{ html: `<span class="id num">${e.sku_id}</span>` }, { html: esc(S.byId.get(e.sku_id)?.name), cls: "prod" }, e.type, e.start,
      int(e.days), `${rp(e.old_price)} → ${rp(e.new_price)}`, { html: `<span class="${cls(e.price_change)}">${spct(e.price_change)}</span>` },
      `${e.units_before.toFixed(1)} → ${e.units_during.toFixed(1)}`, { html: `<span class="${cls(e.uplift)}">${spct(e.uplift)}</span>` },
      { html: `<span class="${e.gp_change_day > 0 ? "down" : "up"}">${money(e.gp_change_day)}</span>` }, e.verdict] })),
    { click: true, empty: "No episodes match these filters." }) +
    (all.length > 50 ? `<p class="pad-x sub" style="padding-top:12px">${showAllEpisodes ? `All ${int(all.length)} shown.` : `Showing the 50 that cost the most gross profit of ${int(all.length)}.`}
      <button class="ghost sm" id="epToggle" type="button">${showAllEpisodes ? "Show 50" : "Show all"}</button></p>` : "");
  const t = $("epToggle"); if (t) t.onclick = () => { showAllEpisodes = !showAllEpisodes; renderEpisodeTable(); };
}

/* ---------- customers & A/B ---------- */
function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;  // spread the bits
  return (h >>> 0) / 4294967296;
}

function renderCustomers() {
  const p = S.snap.summary.personas, rc = S.snap.summary.customer_reconciliation;
  const list = Object.entries(p), total = list.reduce((a, [, v]) => a + v.customers, 0);
  const topGmv = [...list].sort((a, b) => b[1].gmv_share - a[1].gmv_share)[0];
  const mostSens = [...list].sort((a, b) => b[1].price_sensitivity - a[1].price_sensitivity)[0];
  $("custLead").innerHTML = `${int(total)} customers in ${list.length} personas. <b>${esc(topGmv[0])}</b> shoppers are
    ${pct(topGmv[1].customers / total, 0)} of customers but <b>${pct(topGmv[1].gmv_share, 0)} of GMV</b>. <b>${esc(mostSens[0])}s</b> react most to price
    (sensitivity ${mostSens[1].price_sensitivity.toFixed(2)}), so they are the natural group for price tests.`;
  $("recon").innerHTML = `Customer GMV ${money(rc.customer_gmv)} reconciles to sales revenue ${money(rc.sales_revenue)}: difference <b>${rp(rc.difference)}</b>.`;
  $("personaTable").innerHTML = table(
    [{ t: "Persona" }, { t: "Customers", n: 1 }, { t: "Share of GMV", n: 1 }, { t: "Orders / 90d", n: 1 }, { t: "Avg basket", n: 1 }, { t: "Price sensitivity", n: 1 }],
    list.map(([k, v]) => ({ cells: [k, int(v.customers),
      { html: `${pct(v.gmv_share, 0)}<span class="bar" style="background:${css("--accent")};width:${v.gmv_share * 120}px"></span>` },
      v.orders_per_customer.toFixed(1), rp(v.avg_basket),
      { html: `${v.price_sensitivity.toFixed(2)}<span class="bar up" style="width:${v.price_sensitivity * 60}px"></span>` }] })));
  chart("chPersona", {
    type: "bubble",
    data: { datasets: list.map(([k, v], i) => ({ label: k, data: [{ x: v.price_sensitivity, y: v.avg_basket / 1000, r: Math.sqrt(v.customers) / 4 }],
      backgroundColor: [css("--accent"), css("--up"), css("--down"), css("--warn"), css("--ink-2")][i % 5] + "b3" })) },
    options: { maintainAspectRatio: false, plugins: { legend: { position: "bottom", labels: { boxWidth: 10 } },
      tooltip: { callbacks: { label: (c) => `${c.dataset.label}: basket Rp${int(c.raw.y * 1000)}, sensitivity ${c.raw.x.toFixed(2)}` } } },
      scales: { x: { min: 0, max: 1, title: { display: true, text: "Price sensitivity (0 to 1)" } }, y: { title: { display: true, text: "Avg basket, Rp thousand" }, beginAtZero: true } } },
  });
  if (!$("abPersonas").children.length) {
    $("abPersonas").innerHTML = list.map(([k]) => `<label><input type="checkbox" value="${esc(k)}" checked> ${esc(k)}</label>`).join("");
  }
}

let abResult = null;
async function buildGroups(e) {
  e.preventDefault();
  const out = $("abOut");
  const name = $("abName").value.trim();
  const picked = new Set([...$("abPersonas").querySelectorAll("input:checked")].map((i) => i.value));
  const lo = Number($("abSensMin").value), hi = Number($("abSensMax").value), recent = Number($("abRecent").value), shareB = Number($("abShare").value);
  if (!name) { out.innerHTML = `<p class="err">Give the test a name.</p>`; return; }
  if (!picked.size) { out.innerHTML = `<p class="err">Pick at least one persona.</p>`; return; }
  if (!(lo <= hi)) { out.innerHTML = `<p class="err">Sensitivity "from" must be at most "to".</p>`; return; }
  out.innerHTML = `<p class="sub">Loading customers…</p>`;
  let c;
  try { c = await loadJSON("customers.json"); } catch (err) { out.innerHTML = `<p class="err">Customers not available (${esc(err.message)}).</p>`; return; }
  const elig = c.rows.filter((r) => picked.has(c.personas[r[1]]) && r[2] >= lo && r[2] <= hi && r[5] < recent);
  const A = [], B = [];
  for (const r of elig) (fnv(`${name}:${r[0]}`) < shareB ? B : A).push(r);
  const metrics = [["Orders / 90d", 3, (v) => v.toFixed(2)], ["Avg basket", 4, (v) => rp(v)], ["Price sensitivity", 2, (v) => v.toFixed(3)], ["Days since last order", 5, (v) => v.toFixed(1)]];
  const stats = (rows, i) => { const n = rows.length || 1, m = rows.reduce((a, r) => a + r[i], 0) / n; return [m, rows.reduce((a, r) => a + (r[i] - m) ** 2, 0) / n]; };
  const bal = metrics.map(([label, i, f]) => { const [ma, va] = stats(A, i), [mb, vb] = stats(B, i); const smd = (mb - ma) / (Math.sqrt((va + vb) / 2) || 1); return { label, a: f(ma), b: f(mb), smd }; });
  const ok = A.length >= 100 && B.length >= 100 && bal.every((x) => Math.abs(x.smd) < 0.1);
  abResult = { name, A, B };
  out.innerHTML = `
    <p><b>${int(elig.length)}</b> eligible customers → <b>A ${int(A.length)}</b> · <b>B ${int(B.length)}</b>.
      <span class="balanced ${ok ? "down" : "up"}">${ok ? "Groups are balanced." : A.length < 100 || B.length < 100 ? "Too few customers for a reliable test." : "Groups are not balanced; try another name or a wider audience."}</span></p>
    ${table([{ t: "Metric" }, { t: "Group A", n: 1 }, { t: "Group B", n: 1 }, { t: "Std. difference", n: 1 }],
      bal.map((x) => ({ cells: [x.label, x.a, x.b, { html: `<span class="${Math.abs(x.smd) < 0.1 ? "down" : "up"}">${x.smd.toFixed(3)}</span>` }] })))}
    <p class="note">Balanced = every standardized difference under 0.1 and at least 100 customers per group.</p>
    <button class="ghost" id="abCsv" type="button">Export group list (CSV)</button>`;
  $("abCsv").onclick = () => download(`${name}-groups.csv`, ["customer_id", "test", "group"],
    [...abResult.A.map((r) => [r[0], name, "A"]), ...abResult.B.map((r) => [r[0], name, "B"])]);
}

/* ---------- tabs & init ---------- */
const TABS = ["overview", "alerts", "prices", "competitors", "margin", "results", "customers", "desk"];
const rendered = new Set();
function show(tab) {
  document.querySelectorAll("#tabs button").forEach((b) => (b.dataset.tab === tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.id === tab));
  if (!rendered.has(tab)) {
    ({ overview: renderOverview, alerts: renderAlerts, prices: renderPrices, competitors: renderCompetitors,
      margin: () => { renderMargin(); renderMarginPivot(); }, results: renderResults, customers: renderCustomers, desk: renderDesk })[tab]();
    rendered.add(tab);
  }
  history.replaceState(null, "", "#" + tab);
}

function clearFilters() {
  ["fSearch", "fCat", "fReason", "fDir"].forEach((id) => ($(id).value = ""));
  S.page = 0; renderPrices();
}

async function init() {
  Chart.defaults.font.family = '"Plex Sans", system-ui, sans-serif';
  Chart.defaults.font.size = 12;
  Chart.defaults.color = css("--ink-2");
  Chart.defaults.borderColor = css("--rule");
  Chart.defaults.animation = false;
  try {
    const res = await fetch("data/snapshot.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    S.snap = await res.json();
  } catch (e) {
    $("meta").textContent = `Snapshot not available (${e.message}).`;
    return;
  }
  const s = S.snap;
  s.skus.forEach((r) => S.byId.set(r.sku_id, r));
  loadDecisions();
  const gen = new Date(s.generated_at);
  $("meta").textContent = `Snapshot ${fmtDate(s.as_of)} · sales through ${fmtDate(s.summary.sales_through)} · competitor prices ≤ ${s.config.competitor.max_age_days} days old · generated ${gen.toLocaleTimeString("en-GB", { timeStyle: "short" })} · synthetic data`;
  const cats = Object.keys(s.summary.categories).sort();
  $("fCat").innerHTML += cats.map((c) => `<option>${esc(c)}</option>`).join("");
  $("fReason").innerHTML += REASONS.map(([k, l]) => `<option value="${k}">${l}</option>`).join("");
  $("actor").value = store("mercury_actor") || "";

  ["fSearch", "fCat", "fReason", "fDir"].forEach((id) => $(id).addEventListener("input", () => { S.page = 0; renderPrices(); }));
  $("fClear").onclick = clearFilters;
  $("pricesCsv").onclick = () => download(`mercury-prices-${s.as_of}.csv`,
    ["sku_id", "name", "category", "subcategory", "cost", "current", "proposed", "change_pct", "ref_competitor", "ref_price", "index", "margin", "qty_30d", "gp_impact", "reason"],
    S.rows.map((r) => [r.sku_id, r.name, r.category, r.subcategory, r.cost, r.current, r.proposed, r.change_pct, r.ref_competitor, r.ref_price, r.index, r.margin, r.qty_30d, r.gp_impact, r.reason]));
  const types = [...new Set(s.summary.alerts.map((a) => a.type))].sort();
  $("aType").innerHTML += types.map((t) => `<option>${esc(t)}</option>`).join("");
  ["aType", "aSev"].forEach((id) => $(id).addEventListener("input", renderAlerts));
  $("alertsCsv").onclick = () => download(`mercury-alerts-${s.as_of}.csv`, ["severity", "type", "sku_id", "name", "detail"],
    alertRows().map((a) => [a.severity, a.type, a.sku_id, S.byId.get(a.sku_id)?.name, a.detail]));
  $("alertCount").textContent = int(s.summary.alerts.filter((a) => a.severity === "high").length);
  ["pvMetric", "pvSecond", "pvCompare"].forEach((id) => $(id).addEventListener("input", renderMarginPivot));
  $("pvCollapse").onclick = () => { PV.open.clear(); renderMarginPivot(); };
  $("pivot").addEventListener("click", (e) => { const b = e.target.closest(".tw"); if (!b) return; const k = b.dataset.key; PV.open.has(k) ? PV.open.delete(k) : PV.open.add(k); renderMarginPivot(); });
  $("eVerdict").innerHTML += VERDICTS.map((v) => `<option>${esc(v)}</option>`).join("");
  ["eType", "eVerdict"].forEach((id) => $(id).addEventListener("input", renderEpisodeTable));
  $("episodesCsv").onclick = () => download(`mercury-price-tests-${s.as_of}.csv`,
    ["sku_id", "type", "start", "days", "old_price", "new_price", "price_change", "units_before", "units_during", "uplift", "gp_day_before", "gp_day_during", "gp_change_day", "verdict"],
    episodeRows().map((e) => [e.sku_id, e.type, e.start, e.days, e.old_price, e.new_price, e.price_change, e.units_before, e.units_during, e.uplift, e.gp_day_before, e.gp_day_during, e.gp_change_day, e.verdict]));
  $("abForm").addEventListener("submit", buildGroups);
  $("queueCsv").onclick = () => download(`mercury-review-queue-${s.as_of}.csv`, ["sku_id", "name", "current", "proposed", "change_pct", "gp_impact", "reason"],
    queue().map((r) => [r.sku_id, r.name, r.current, r.proposed, r.change_pct, r.gp_impact, r.reason]));
  $("logCsv").onclick = () => download("mercury-decisions.csv", ["created_at", "sku_id", "name", "action", "old_price", "new_price", "actor", "note", "snapshot_date"],
    S.decisions.map((d) => [d.created_at, d.sku_id, d.name, d.action, d.old_price, d.new_price, d.actor, d.note, d.snapshot_date]));
  $("prev").onclick = () => { S.page = Math.max(0, S.page - 1); renderPrices(); };
  $("next").onclick = () => { S.page += 1; renderPrices(); };
  $("actor").addEventListener("change", () => { store("mercury_actor", $("actor").value.trim().slice(0, 40)); renderDesk(); });
  $("closeDrawer").onclick = closeDetail;
  $("scrim").onclick = closeDetail;
  document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => show(b.dataset.tab)));

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDetail();
    if (e.key === "Enter" || e.key === " ") {
      const th = e.target.closest?.("th[data-sort]");
      const tr = e.target.closest?.("tr.click");
      if (th) { e.preventDefault(); th.click(); } else if (tr && e.target === tr) { e.preventDefault(); openDetail(tr.dataset.sku, tr); }
    }
  });
  document.body.addEventListener("click", (e) => {
    if (e.target.closest("[data-clear]")) return clearFilters();
    const act = e.target.closest(".act[data-sku] button");
    if (act) {
      const err = decide(S.byId.get(act.parentElement.dataset.sku), act.dataset.act);
      if (err) { $("queueNote").textContent = err; $("actor").focus(); }
      return;
    }
    const th = e.target.closest("th[data-sort]");
    if (th) {
      const k = th.dataset.sort;
      S.sort = S.sort.key === k ? { key: k, dir: -S.sort.dir } : { key: k, dir: ["sku_id", "name", "category", "reason"].includes(k) ? 1 : -1 };
      S.page = 0; return renderPrices();
    }
    const tr = e.target.closest("tr.click");
    if (tr && !e.target.closest("#drawer")) openDetail(tr.dataset.sku, tr);
  });

  const start = location.hash.slice(1);
  show(TABS.includes(start) ? start : "overview");
  $("queueCount").textContent = int(queue().length);
}

init();
