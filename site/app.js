/* Mercury dashboard. Plain JS, reads data/snapshot.json. Desk decisions are kept in this browser (demo). */
const S = { snap: null, rows: [], page: 0, charts: {}, decisions: [] };
const PAGE = 50;
const REASONS = ["OVERRIDE", "CAMPAIGN", "NO_COMP_DATA", "MARGIN_FLOOR", "CLEARANCE", "INDEX_MATCH"];
const COLORS = ["#2f5d8a", "#b04a2f", "#2f7a4f", "#a8761a", "#6b5b95", "#3f8f8f", "#8a6d3b", "#7a7a75"];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const rp = (n) => (n == null ? "–" : "Rp" + Math.round(n).toLocaleString("id-ID"));
const pct = (x, d = 1) => (x == null ? "–" : (x * 100).toFixed(d) + "%");
const idx = (x) => (x == null ? "–" : x.toFixed(2));
const dirOf = (r) => (r.proposed > r.current ? "up" : r.proposed < r.current ? "down" : "same");
const signed = (x) => (x == null ? "–" : (x > 0 ? "+" : "") + (x * 100).toFixed(1) + "%");

function store(key, val) {
  try { if (val === undefined) return localStorage.getItem(key); localStorage.setItem(key, val); } catch { return null; }
}

function table(head, rows, opts = {}) {
  const th = head.map((h) => `<th class="${h.n ? "n" : ""}">${esc(h.t)}</th>`).join("");
  const tr = rows.map((r) => `<tr${opts.click ? ` class="click" data-sku="${esc(r.sku)}"` : ""}>${r.cells
    .map((c, i) => `<td class="${head[i].n ? "n" : ""} ${c.cls || ""}">${c.html ?? esc(c)}</td>`).join("")}</tr>`).join("");
  return `<table><thead><tr>${th}</tr></thead><tbody>${tr || `<tr><td colspan="${head.length}" class="muted">No rows</td></tr>`}</tbody></table>`;
}

function chart(id, cfg) {
  S.charts[id]?.destroy();
  S.charts[id] = new Chart($(id), { ...cfg, options: { responsive: true, maintainAspectRatio: true, animation: false,
    plugins: { legend: { display: cfg.data.datasets.length > 1 } }, ...cfg.options } });
}

/* ---------- Overview ---------- */
function renderOverview() {
  const s = S.snap, rows = s.skus;
  const up = rows.filter((r) => dirOf(r) === "up").length, down = rows.filter((r) => dirOf(r) === "down").length;
  const avgM = rows.reduce((a, r) => a + r.margin, 0) / rows.length;
  const dq = s.data_quality;
  $("kpis").innerHTML = [
    ["SKUs priced", rows.length.toLocaleString("en")],
    ["Price up / down", `${up} / ${down}`],
    ["Avg proposed margin", pct(avgM)],
    ["Hit margin floor", (s.summary.reasons.MARGIN_FLOOR || 0).toLocaleString("en")],
    ["Bad rows skipped", `${dq.duplicate_sku_rows + dq.skus_without_cost}`],
  ].map(([l, v]) => `<div class="kpi"><div class="l">${l}</div><div class="v">${esc(v)}</div></div>`).join("");

  const rs = REASONS.filter((r) => s.summary.reasons[r]);
  chart("chReasons", { type: "bar", data: { labels: rs, datasets: [{ data: rs.map((r) => s.summary.reasons[r]), backgroundColor: COLORS[0] }] },
    options: { indexAxis: "y" } });
  const comps = Object.keys(s.summary.ref_competitors).sort();
  chart("chRef", { type: "bar", data: { labels: comps, datasets: [{ data: comps.map((c) => s.summary.ref_competitors[c]), backgroundColor: COLORS[5] }] } });

  const cats = s.summary.categories;
  $("catTable").innerHTML = table(
    [{ t: "Category" }, { t: "SKUs", n: 1 }, { t: "Up", n: 1 }, { t: "Down", n: 1 }, { t: "No change", n: 1 }, { t: "Avg index", n: 1 }, { t: "Avg margin", n: 1 }],
    Object.entries(cats).map(([k, v]) => ({ cells: [k, v.skus, v.up, v.down, v.same, idx(v.avg_index), pct(v.avg_margin)] })));
}

/* ---------- Proposed prices ---------- */
function filtered() {
  const q = $("fSearch").value.trim().toLowerCase(), cat = $("fCat").value, rs = $("fReason").value, d = $("fDir").value;
  return S.snap.skus.filter((r) => (!q || r.sku_id.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)) &&
    (!cat || r.category === cat) && (!rs || r.reason === rs) && (!d || dirOf(r) === d))
    .sort((a, b) => Math.abs(b.change_pct ?? 0) - Math.abs(a.change_pct ?? 0));
}

function renderPrices() {
  S.rows = filtered();
  const pages = Math.max(1, Math.ceil(S.rows.length / PAGE));
  S.page = Math.min(S.page, pages - 1);
  const slice = S.rows.slice(S.page * PAGE, (S.page + 1) * PAGE);
  $("fCount").textContent = `${S.rows.length.toLocaleString("en")} SKUs · biggest change first`;
  $("page").textContent = `Page ${S.page + 1} of ${pages}`;
  $("priceTable").innerHTML = table(
    [{ t: "SKU" }, { t: "Name" }, { t: "Category" }, { t: "Current", n: 1 }, { t: "Proposed", n: 1 }, { t: "Change", n: 1 },
      { t: "Ref comp" }, { t: "Index", n: 1 }, { t: "Margin", n: 1 }, { t: "Reason" }],
    slice.map((r) => ({ sku: r.sku_id, cells: [r.sku_id, r.name, r.category, rp(r.current), rp(r.proposed),
      { html: signed(r.change_pct), cls: dirOf(r) }, r.ref_competitor || "–", idx(r.index), pct(r.margin),
      { html: `<span class="tag ${r.reason}">${r.reason}</span>` }] })), { click: true });
}

/* ---------- Margin ---------- */
function renderMargin() {
  const s = S.snap, cat = $("mCat").value;
  const labels = s.summary.margin_daily.map((d) => d.date.slice(5));
  const ds = [{ label: "All categories", data: s.summary.margin_daily.map((d) => d.margin * 100), borderColor: COLORS[0], pointRadius: 0, tension: 0 }];
  if (cat) {
    const m = Object.fromEntries(s.summary.margin_daily_category.filter((d) => d.category === cat).map((d) => [d.date, d.margin]));
    ds.push({ label: cat, data: s.summary.margin_daily.map((d) => (m[d.date] ?? null) * 100), borderColor: COLORS[1], pointRadius: 0, tension: 0 });
  }
  chart("chMargin", { type: "line", data: { labels, datasets: ds },
    options: { scales: { y: { title: { display: true, text: "Gross margin (%)" } } } } });
}

/* ---------- Vs competitors ---------- */
function renderComp() {
  const s = S.snap, cats = Object.keys(s.summary.categories);
  chart("chIdxCat", { type: "bar", data: { labels: cats, datasets: [{ data: cats.map((c) => s.summary.categories[c].avg_index), backgroundColor: COLORS[0] }] },
    options: { scales: { y: { min: 0.9, title: { display: true, text: "Index (1.00 = same as competitor)" } } } } });
  const buckets = [["< 0.95", -Infinity, 0.95], ["0.95–1.00", 0.95, 1.0], ["1.00–1.05", 1.0, 1.05], ["1.05–1.10", 1.05, 1.1], ["≥ 1.10", 1.1, Infinity]];
  const withIdx = s.skus.filter((r) => r.index != null);
  chart("chIdxDist", { type: "bar", data: { labels: buckets.map((b) => b[0]),
    datasets: [{ data: buckets.map(([, lo, hi]) => withIdx.filter((r) => r.index >= lo && r.index < hi).length), backgroundColor: COLORS[5] }] },
    options: { scales: { y: { title: { display: true, text: "SKUs" } } } } });
  const top = [...withIdx].sort((a, b) => b.index - a.index).slice(0, 20);
  $("compTable").innerHTML = table(
    [{ t: "SKU" }, { t: "Name" }, { t: "Proposed", n: 1 }, { t: "Ref comp" }, { t: "Ref price", n: 1 }, { t: "Index", n: 1 }, { t: "Reason" }],
    top.map((r) => ({ sku: r.sku_id, cells: [r.sku_id, r.name, rp(r.proposed), r.ref_competitor, rp(r.ref_price), idx(r.index),
      { html: `<span class="tag ${r.reason}">${r.reason}</span>` }] })), { click: true });
}

/* ---------- Desk ---------- */
const DESK_KEY = "hl_decisions";

function loadDecisions() {
  try { S.decisions = JSON.parse(store(DESK_KEY) || "[]"); } catch { S.decisions = []; }
}

function renderDesk() {
  $("deskTable").innerHTML = table(
    [{ t: "When" }, { t: "SKU" }, { t: "Action" }, { t: "Old", n: 1 }, { t: "New", n: 1 }, { t: "By" }, { t: "Note" }],
    S.decisions.map((d) => ({ sku: d.sku_id, cells: [d.created_at.replace("T", " ").slice(0, 16), d.sku_id, d.action, rp(d.old_price), rp(d.new_price), d.actor, d.note || ""] })),
    { click: true });
}

/* ---------- Detail drawer ---------- */
function openDetail(id) {
  const r = S.snap.skus.find((x) => x.sku_id === id);
  if (!r) return;
  const t = r.trace, cfg = S.snap.config;
  const steps = [];
  if (r.reason === "OVERRIDE") steps.push(`Manual override sets the price to ${rp(r.proposed)}.`);
  else if (r.reason === "CAMPAIGN") steps.push(`An active campaign sets the price to ${rp(r.proposed)}.`);
  else if (r.reason === "NO_COMP_DATA") steps.push(`No fresh competitor price (${t.competitors_seen} seen, ${t.dropped_stale} stale). Current price kept.`);
  else {
    steps.push(`Reference: ${r.ref_competitor} at ${rp(r.ref_price)} (${t.used} fresh prices used, ${t.dropped_stale} stale, ${t.dropped_outlier} outlier and ${t.dropped_below_cost} below-cost dropped).`);
    const index = t.overstock ? t.index_target - cfg.clearance.index_discount : t.index_target;
    steps.push(`Target index ${idx(index)}${t.overstock ? ` (category ${idx(t.index_target)} minus clearance, DOI ${r.doi} > ${cfg.clearance.doi_threshold})` : ""} → ${rp(r.ref_price * index)}.`);
    steps.push(`Margin floor at ${pct(t.min_margin, 0)}: cost ${rp(r.cost)} ÷ (1 − ${t.min_margin}) = ${rp(r.cost / (1 - t.min_margin))}. ${t.bound === "MARGIN_FLOOR" ? "Floor is higher, so the floor wins." : "Target is above the floor."}`);
    steps.push(`Psychological rounding ${rp(t.raw_target)} → ${rp(r.proposed)}.`);
  }
  const actor = store("hl_actor") || "";
  $("detail").innerHTML = `
    <h3>${esc(r.sku_id)} · ${esc(r.name)}</h3>
    <p class="muted">${esc(r.category)} · <span class="tag ${r.reason}">${r.reason}</span></p>
    <dl class="kv">
      <dt>Current</dt><dd>${rp(r.current)}</dd>
      <dt>Proposed</dt><dd class="${dirOf(r)}">${rp(r.proposed)} (${signed(r.change_pct)})</dd>
      <dt>Cost</dt><dd>${rp(r.cost)}</dd>
      <dt>Margin</dt><dd>${pct(r.margin)}</dd>
      <dt>Index</dt><dd>${idx(r.index)}</dd>
      <dt>Days of inventory</dt><dd>${r.doi}</dd>
    </dl>
    <h3>How this price was set</h3>
    <ol class="steps">${steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
    <h3>Decision</h3>
    <div class="actions">
      <input id="actor" placeholder="Your name" value="${esc(actor)}">
      <input id="note" placeholder="Note (optional)">
      <button data-act="approve">Approve</button><button data-act="reject">Reject</button><button data-act="hold">Hold</button>
    </div>
    <div class="msg" id="deskMsg"></div>`;
  $("drawer").hidden = false;
  $("detail").querySelectorAll("[data-act]").forEach((b) => (b.onclick = () => decide(r, b.dataset.act)));
}

function decide(r, action) {
  const actor = $("actor").value.trim().slice(0, 40), msg = $("deskMsg");
  if (!actor) { msg.innerHTML = `<span class="err">Enter your name first.</span>`; return; }
  store("hl_actor", actor);
  S.decisions.unshift({ sku_id: r.sku_id, action, old_price: r.current, new_price: r.proposed,
    note: $("note").value.trim().slice(0, 280), actor, snapshot_date: S.snap.as_of, created_at: new Date().toISOString() });
  S.decisions = S.decisions.slice(0, 500);
  if (store(DESK_KEY, JSON.stringify(S.decisions)) === null) {
    msg.innerHTML = `<span class="err">Saved for this page only (browser storage is blocked).</span>`;
  } else {
    msg.textContent = `Saved: ${action} by ${actor}.`;
  }
  renderDesk();
}

/* ---------- Tabs & init ---------- */
function show(tab) {
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.id === tab));
  if (tab === "margin") renderMargin();
  if (tab === "comp") renderComp();
  if (tab === "desk") renderDesk();
  history.replaceState(null, "", "#" + tab);
}

async function init() {
  try {
    const res = await fetch("data/snapshot.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    S.snap = await res.json();
  } catch (e) {
    $("asof").textContent = `snapshot not available (${e.message})`;
    return;
  }
  const s = S.snap;
  $("asof").textContent = `as of ${s.as_of}`;
  const cats = Object.keys(s.summary.categories);
  $("fCat").innerHTML += cats.map((c) => `<option>${esc(c)}</option>`).join("");
  $("fReason").innerHTML += REASONS.map((r) => `<option>${r}</option>`).join("");
  $("mCat").innerHTML = `<option value="">(none)</option>` + cats.map((c) => `<option>${esc(c)}</option>`).join("");

  ["fSearch", "fCat", "fReason", "fDir"].forEach((id) => $(id).addEventListener("input", () => { S.page = 0; renderPrices(); }));
  $("mCat").onchange = renderMargin;
  $("prev").onclick = () => { S.page = Math.max(0, S.page - 1); renderPrices(); };
  $("next").onclick = () => { S.page += 1; renderPrices(); };
  $("closeDrawer").onclick = () => ($("drawer").hidden = true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("drawer").hidden = true; });
  document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => show(b.dataset.tab)));
  document.body.addEventListener("click", (e) => { const tr = e.target.closest("tr.click"); if (tr) openDetail(tr.dataset.sku); });

  loadDecisions();
  renderOverview();
  renderPrices();
  const start = location.hash.slice(1);
  show(["overview", "prices", "margin", "comp", "desk"].includes(start) ? start : "overview");
}

init();
