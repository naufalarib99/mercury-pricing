"""Run the pricing engine: raw CSVs -> checks -> prices -> snapshot JSON.

Usage: python -m engine.run [--raw data/raw] [--out site/data/snapshot.json]
                            [--config config.yaml] [--date YYYY-MM-DD]
Exit code 1 and an error_report.json (next to --out) when the data checks fail;
the existing snapshot is left untouched.
"""
import argparse
import json
import os
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import yaml

from engine import core
from engine.checks import DataCheckError, load_raw, parse_date, to_int, validate


def margin_of(rev, cogs):
    return round((rev - cogs) / rev, 4) if rev else None


def price_all(raw, cfg, today):
    skus, costs, issues = validate(raw, cfg)
    comp_cfg, clr = cfg["competitor"], cfg["clearance"]

    comps, below_cost = defaultdict(list), defaultdict(int)
    fresh_by_comp = defaultdict(dict)  # sku -> {competitor: effective price} for head-to-head views
    for r in raw["competitor_price"]:
        sku_id, reg = r["sku_id"], to_int(r["regular"])
        if sku_id not in costs or not reg or reg <= 0:
            continue
        promo = to_int(r["promo"]) or None
        if (promo or reg) < costs[sku_id] * comp_cfg["min_vs_cost"]:
            below_cost[sku_id] += 1  # loss leader or scrape error: not a price we should follow
            continue
        scraped = parse_date(r["scraped_at"])
        comps[sku_id].append({"competitor": r["competitor"], "regular": reg, "promo": promo, "scraped_at": scraped})
        if (today - scraped).days <= comp_cfg["max_age_days"]:
            fresh_by_comp[sku_id][r["competitor"]] = promo or reg
    campaign = {}
    for r in raw["campaign"]:
        if parse_date(r["start"]) <= today <= parse_date(r["end"]):
            campaign.setdefault(r["sku_id"], to_int(r["campaign_price"]))
    override = {r["sku_id"]: to_int(r["price"]) for r in raw["override"] if to_int(r["price"])}
    doi = {r["sku_id"]: to_int(r["doi"]) or 0 for r in raw["stock"]}
    on_hand = {r["sku_id"]: to_int(r["qty"]) or 0 for r in raw["stock"]}
    since = (today - timedelta(days=cfg["desk"]["sales_window_days"])).isoformat()
    d7 = (today - timedelta(days=7)).isoformat()
    d35 = (today - timedelta(days=35)).isoformat()
    qty = defaultdict(int)
    recent = defaultdict(lambda: [0, 0, 0, 0])  # revenue/cogs last 7 days, revenue/cogs days 8-35
    below = defaultdict(lambda: [0, None])     # days sold below cost in last 7 days, lowest unit price
    for r in raw["sales"]:
        sku_id, q, rev, cogs = r["sku_id"], to_int(r["qty"]) or 0, to_int(r["revenue"]) or 0, to_int(r["cogs"]) or 0
        if r["date"] >= since:
            qty[sku_id] += q
        if r["date"] >= d7:
            recent[sku_id][0] += rev; recent[sku_id][1] += cogs
            if sku_id in costs and q and rev / q < costs[sku_id]:
                b = below[sku_id]
                b[0] += 1
                b[1] = min(b[1] or rev // q, rev // q)
        elif r["date"] >= d35:
            recent[sku_id][2] += rev; recent[sku_id][3] += cogs

    records = []
    for sku_id, sku in skus.items():
        if sku_id not in costs:
            continue
        cost, cat_cfg = costs[sku_id], cfg["categories"][sku["category"]]
        overstock = doi.get(sku_id, 0) > clr["doi_threshold"]
        ref = core.reference_price(comps.get(sku_id, []), today, comp_cfg["max_age_days"],
                                   comp_cfg["outlier_k"], comp_cfg["min_for_outlier"])
        bound, raw_target = None, None
        if ref:
            raw_target, bound = core.target_price(ref["price"], cost, cat_cfg["index_target"],
                                                  cat_cfg["min_margin"], overstock, clr["index_discount"])
        reason = core.reason_code(sku_id in override, sku_id in campaign, ref is not None, bound, overstock)

        if reason == core.OVERRIDE:
            proposed = override[sku_id]
        elif reason == core.CAMPAIGN:
            proposed = campaign[sku_id]
        elif reason == core.NO_COMP_DATA:
            proposed = sku["current_price"]
        else:
            proposed = core.psych_round(raw_target)

        current = sku["current_price"]
        records.append({
            "sku_id": sku_id, "name": sku["name"], "category": sku["category"], "subcategory": sku["subcategory"],
            "cost": cost, "current": current, "proposed": proposed,
            "change_pct": round((proposed - current) / current, 4) if current else None,
            "ref_competitor": ref["competitor"] if ref else None,
            "ref_price": ref["price"] if ref else None,
            "index": round(proposed / ref["price"], 4) if ref else None,
            "margin": round((proposed - cost) / proposed, 4) if proposed else None,
            "reason": reason, "doi": doi.get(sku_id, 0),
            "qty_30d": qty[sku_id], "gp_impact": (proposed - current) * qty[sku_id], "on_hand": on_hand.get(sku_id, 0),
            "margin_7d": margin_of(recent[sku_id][0], recent[sku_id][1]),
            "margin_prev": margin_of(recent[sku_id][2], recent[sku_id][3]),
            "revenue_7d": recent[sku_id][0],
            "below_cost_days": below[sku_id][0], "lowest_unit_price": below[sku_id][1],
            "comps": fresh_by_comp.get(sku_id, {}),
            "trace": {
                "competitors_seen": len(comps.get(sku_id, [])) + below_cost[sku_id],
                "dropped_below_cost": below_cost[sku_id],
                "used": ref["used"] if ref else 0,
                "dropped_stale": ref["dropped_stale"] if ref else len(comps.get(sku_id, [])),
                "dropped_outlier": ref["dropped_outlier"] if ref else 0,
                "overstock": overstock,
                "bound": bound,
                "raw_target": round(raw_target, 2) if raw_target else None,
            },
        })
    issues.update({
        "competitor_rows": len(raw["competitor_price"]),
        "competitor_rows_below_cost": sum(below_cost.values()),
        "competitor_rows_stale": sum(1 for v in comps.values() for p in v
                                     if (today - p["scraped_at"]).days > comp_cfg["max_age_days"]),
        "skus_without_fresh_competitor": sum(1 for r in records if r["ref_price"] is None),
    })
    return records, issues


CHANGE_BUCKETS = [(-1e9, -0.20, "< -20%"), (-0.20, -0.10, "-20 to -10%"), (-0.10, -0.05, "-10 to -5%"),
                  (-0.05, -0.005, "-5 to 0%"), (-0.005, 0.005, "No change"), (0.005, 0.05, "0 to 5%"),
                  (0.05, 0.10, "5 to 10%"), (0.10, 0.20, "10 to 20%"), (0.20, 1e9, "> 20%")]


def head_to_head(records):
    """For each competitor: how our proposed prices compare on the SKUs both of us sell."""
    h2h = defaultdict(lambda: {"skus": 0, "cheaper": 0, "same": 0, "pricier": 0, "idx": []})
    matrix = defaultdict(lambda: defaultdict(list))
    for r in records:
        for comp, price in r["comps"].items():
            i = r["proposed"] / price
            h = h2h[comp]
            h["skus"] += 1
            h["cheaper" if i < 0.995 else "same" if i <= 1.005 else "pricier"] += 1
            h["idx"].append(i)
            matrix[r["category"]][comp].append(i)
    avg = lambda v: round(sum(v) / len(v), 4) if v else None
    return ({c: {**{k: v for k, v in h.items() if k != "idx"}, "avg_index": avg(h["idx"])} for c, h in sorted(h2h.items())},
            {cat: {c: avg(v) for c, v in sorted(row.items())} for cat, row in sorted(matrix.items())})


def alerts(records):
    """What to check today. Each alert names the SKU, the rule and the number behind it."""
    by_qty = sorted(r["qty_30d"] for r in records)
    key_cut = by_qty[int(len(by_qty) * 0.8)] if by_qty else 0  # top 20% by units = key items
    out = []
    for r in records:
        key = r["qty_30d"] >= key_cut and r["qty_30d"] > 0
        if r["below_cost_days"]:
            out.append({"sku_id": r["sku_id"], "type": "Sold below cost", "severity": "high",
                        "detail": f"{r['below_cost_days']} of the last 7 days; lowest unit price Rp{r['lowest_unit_price']:,} vs cost Rp{r['cost']:,}",
                        "value": r["lowest_unit_price"] - r["cost"]})
        if (r["margin_7d"] is not None and r["margin_prev"] is not None and r["revenue_7d"] >= 1_000_000
                and r["margin_prev"] - r["margin_7d"] >= 0.05):
            out.append({"sku_id": r["sku_id"], "type": "Margin fell", "severity": "medium",
                        "detail": f"{r['margin_prev']:.1%} -> {r['margin_7d']:.1%} (last 7 days vs the 4 weeks before)",
                        "value": r["margin_7d"] - r["margin_prev"]})
        if key and (r["on_hand"] == 0 or r["doi"] <= 2):
            out.append({"sku_id": r["sku_id"], "type": "Key item running out", "severity": "high" if r["on_hand"] == 0 else "medium",
                        "detail": f"{r['on_hand']} units on hand, {r['doi']} day{'' if r['doi'] == 1 else 's'} of cover; top-20% seller",
                        "value": r["doi"]})
        if key and r["ref_price"] is None and r["reason"] not in ("OVERRIDE", "CAMPAIGN"):
            out.append({"sku_id": r["sku_id"], "type": "Key item without competitor price", "severity": "medium",
                        "detail": "no fresh competitor price; current price kept", "value": 0})
    rank = {"high": 0, "medium": 1}
    return sorted(out, key=lambda a: (rank[a["severity"]], a["type"], a["value"]))


def episodes(raw, costs, today):
    """Did past promos and price changes pay off? Each episode vs the same SKU's own 14-day baseline."""
    daily = defaultdict(dict)
    for r in raw["sales"]:
        daily[r["sku_id"]][r["date"]] = (to_int(r["qty"]) or 0, to_int(r["revenue"]) or 0, to_int(r["cogs"]) or 0)
    out = []
    for e in raw["price_episodes"]:
        sku_id = e["sku_id"]
        if sku_id not in costs:
            continue
        start, end = parse_date(e["start"]), min(parse_date(e["end"]), today - timedelta(days=1))
        base_days = [(start - timedelta(days=i)).isoformat() for i in range(1, 15)]
        run_days = [(start + timedelta(days=i)).isoformat() for i in range((end - start).days + 1)][:14]
        if len(run_days) < 5:
            continue
        def per_day(days):
            q = sum(daily[sku_id].get(d, (0, 0, 0))[0] for d in days)
            gp = sum(daily[sku_id].get(d, (0, 0, 0))[1] - daily[sku_id].get(d, (0, 0, 0))[2] for d in days)
            return q / len(days), gp / len(days)
        bq, bgp = per_day(base_days)
        rq, rgp = per_day(run_days)
        if bq < 1:  # too few sales in the baseline to measure a change
            continue
        old, new = to_int(e["old_price"]), to_int(e["new_price"])
        uplift, gp_change = rq / bq - 1, rgp - bgp
        if gp_change > 0 and uplift > 0.05:
            verdict = "Volume and GP up"
        elif gp_change > 0:
            verdict = "GP up, little volume change"
        elif uplift > 0.05:
            verdict = "Volume up, GP down"
        else:
            verdict = "No lift, GP down"
        out.append({"sku_id": sku_id, "type": e["type"], "start": e["start"], "days": len(run_days),
                    "old_price": old, "new_price": new, "price_change": round(new / old - 1, 4),
                    "units_before": round(bq, 2), "units_during": round(rq, 2), "uplift": round(uplift, 4),
                    "gp_day_before": round(bgp), "gp_day_during": round(rgp), "gp_change_day": round(gp_change),
                    "verdict": verdict})
    return sorted(out, key=lambda x: x["gp_change_day"])


def weekly(raw, records, today):
    """Revenue, cost and units per SKU per Monday-start week, for the margin pivot."""
    known = {r["sku_id"] for r in records}
    days = sorted({r["date"] for r in raw["sales"]})
    if not days:
        return {"weeks": [], "skus": {}}
    first = parse_date(days[0])
    first_monday = first - timedelta(days=first.weekday())
    last = parse_date(days[-1])
    n = (last - first_monday).days // 7 + 1
    weeks = []
    for i in range(n):
        ws = first_monday + timedelta(days=7 * i)
        we = ws + timedelta(days=6)
        covered = (min(we, last) - max(ws, first)).days + 1
        weeks.append({"start": ws.isoformat(), "end": we.isoformat(), "days": covered})
    data = defaultdict(lambda: [0] * (3 * n))
    for r in raw["sales"]:
        if r["sku_id"] not in known:
            continue
        w = (parse_date(r["date"]) - first_monday).days // 7
        row = data[r["sku_id"]]
        row[3 * w] += to_int(r["revenue"]) or 0
        row[3 * w + 1] += to_int(r["cogs"]) or 0
        row[3 * w + 2] += to_int(r["qty"]) or 0
    return {"weeks": weeks, "fields": ["revenue", "cogs", "units"], "skus": dict(data)}


def customer_views(raw, sales_revenue):
    """Persona summary for the snapshot, plus a compact customer list (IDs only) for the A/B builder."""
    personas = sorted({r["persona"] for r in raw["customers"]})
    pidx = {p: i for i, p in enumerate(personas)}
    rows, agg = [], defaultdict(lambda: {"customers": 0, "gmv": 0, "orders": 0, "sens": 0.0})
    for r in raw["customers"]:
        sens, orders, aov, gmv, last = float(r["price_sensitivity"]), to_int(r["orders_90d"]) or 0, to_int(r["avg_basket"]) or 0, to_int(r["gmv_90d"]) or 0, to_int(r["days_since_last_order"]) or 0
        rows.append([r["customer_id"], pidx[r["persona"]], sens, orders, aov, last])
        a = agg[r["persona"]]
        a["customers"] += 1; a["gmv"] += gmv; a["orders"] += orders; a["sens"] += sens
    total_gmv = sum(a["gmv"] for a in agg.values())
    summary = {p: {"customers": a["customers"], "gmv": a["gmv"], "gmv_share": round(a["gmv"] / total_gmv, 4) if total_gmv else 0,
                   "orders_per_customer": round(a["orders"] / a["customers"], 2), "avg_basket": round(a["gmv"] / a["orders"]) if a["orders"] else 0,
                   "price_sensitivity": round(a["sens"] / a["customers"], 3)} for p, a in sorted(agg.items())}
    recon = {"customer_gmv": total_gmv, "sales_revenue": sales_revenue,
             "difference": total_gmv - sales_revenue}
    return summary, recon, {"personas": personas, "fields": ["id", "persona", "sensitivity", "orders", "avg_basket", "days_since_last"], "rows": rows}


def data_health(issues, cfg, n_skus):
    c = cfg["checks"]
    rows = [
        ("Priceable SKUs", issues["priceable_skus"], f">= {c['min_skus']:,}", issues["priceable_skus"] >= c["min_skus"]),
        ("SKUs without valid cost", issues["skus_without_cost"], f"<= {c['max_missing_cost_ratio']:.0%} of SKUs",
         issues["skus_without_cost"] <= c["max_missing_cost_ratio"] * (n_skus + issues["skus_without_cost"])),
        ("Duplicate SKU rows", issues["duplicate_sku_rows"], f"<= {c['max_duplicate_ratio']:.0%} of rows", True),
    ]
    out = [{"check": a, "value": b, "limit": l, "ok": ok, "blocking": True} for a, b, l, ok in rows]
    out += [{"check": a, "value": b, "limit": l, "ok": True, "blocking": False} for a, b, l in [
        ("Competitor prices older than limit", issues["competitor_rows_stale"], "dropped"),
        ("Competitor prices below min vs cost", issues["competitor_rows_below_cost"], "dropped"),
        ("SKUs with no fresh competitor price", issues["skus_without_fresh_competitor"], "current price kept"),
    ]]
    if "customer_gmv_difference" in issues:
        out.append({"check": "Customer GMV vs sales revenue", "value": issues["customer_gmv_difference"],
                    "limit": "difference in Rp, should be 0", "ok": issues["customer_gmv_difference"] == 0, "blocking": False})
    return out


def summarize(records, sales, costs_known, cfg, issues):
    review = cfg["desk"]["review_change"]
    by_cat = defaultdict(lambda: {"skus": 0, "up": 0, "down": 0, "same": 0, "idx": [], "margin": [],
                                  "gp_impact": 0, "review": 0})
    reasons, ref_comp = defaultdict(int), defaultdict(int)
    for r in records:
        c = by_cat[r["category"]]
        c["skus"] += 1
        c["up" if r["proposed"] > r["current"] else "down" if r["proposed"] < r["current"] else "same"] += 1
        if r["index"] is not None:
            c["idx"].append(r["index"])
        c["margin"].append(r["margin"])
        c["gp_impact"] += r["gp_impact"]
        c["review"] += abs(r["change_pct"] or 0) >= review
        reasons[r["reason"]] += 1
        if r["ref_competitor"]:
            ref_comp[r["ref_competitor"]] += 1
    cats = {k: {"skus": v["skus"], "up": v["up"], "down": v["down"], "same": v["same"],
                "avg_index": round(sum(v["idx"]) / len(v["idx"]), 4) if v["idx"] else None,
                "avg_margin": round(sum(v["margin"]) / len(v["margin"]), 4),
                "gp_impact": v["gp_impact"], "review": v["review"]}
            for k, v in sorted(by_cat.items())}

    cat_of = {r["sku_id"]: r["category"] for r in records}
    daily = defaultdict(lambda: [0, 0])
    daily_cat = defaultdict(lambda: [0, 0])
    for s in sales:
        if s["sku_id"] not in costs_known:
            continue
        rev, cogs = to_int(s["revenue"]) or 0, to_int(s["cogs"]) or 0
        daily[s["date"]][0] += rev
        daily[s["date"]][1] += cogs
        if s["sku_id"] in cat_of:
            k = (s["date"], cat_of[s["sku_id"]])
            daily_cat[k][0] += rev
            daily_cat[k][1] += cogs
    margin_daily = [{"date": d, "revenue": v[0], "margin": round((v[0] - v[1]) / v[0], 4) if v[0] else None}
                    for d, v in sorted(daily.items())]
    margin_daily_cat = [{"date": d, "category": c, "revenue": v[0],
                         "margin": round((v[0] - v[1]) / v[0], 4) if v[0] else None}
                        for (d, c), v in sorted(daily_cat.items())]
    hist = [{"bucket": label, "skus": sum(1 for r in records if lo <= (r["change_pct"] or 0) < hi)}
            for lo, hi, label in CHANGE_BUCKETS]
    h2h, matrix = head_to_head(records)
    return {"categories": cats, "reasons": dict(reasons), "ref_competitors": dict(ref_comp),
            "change_histogram": hist, "head_to_head": h2h, "index_matrix": matrix,
            "data_health": data_health(issues, cfg, len(records)),
            "margin_daily": margin_daily, "margin_daily_category": margin_daily_cat}


def write_atomic(path, obj):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, separators=(",", ":")))
    os.replace(tmp, path)


def run(raw_dir, out_path, config_path, today):
    cfg = yaml.safe_load(Path(config_path).read_text())
    report_path = Path(out_path).with_name("error_report.json")
    try:
        raw = load_raw(raw_dir)
        records, issues = price_all(raw, cfg, today)
        costs = {r["sku_id"]: r["cost"] for r in records}
        sales_revenue = sum(to_int(r["revenue"]) or 0 for r in raw["sales"])
        personas, recon, customer_list = customer_views(raw, sales_revenue)
        issues["customer_gmv_difference"] = recon["difference"]
        eps = episodes(raw, costs, today)
        weeks = weekly(raw, records, today)
    except DataCheckError as e:
        write_atomic(report_path, {"date": today.isoformat(), "problems": e.problems})
        print("DATA CHECK FAILED, nothing written:\n- " + "\n- ".join(e.problems), file=sys.stderr)
        return 1
    summary = summarize(records, raw["sales"], set(costs), cfg, issues)
    summary.update({"alerts": alerts(records), "episodes": eps, "personas": personas, "customer_reconciliation": recon,
                    "sales_through": max((r["date"] for r in raw["sales"]), default=None)})
    snapshot = {
        "as_of": today.isoformat(),
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "config": cfg,
        "data_quality": issues,
        "summary": summary,
        "skus": records,
    }
    out_dir = Path(out_path).parent
    write_atomic(out_dir / "sales_weekly.json", weeks)
    write_atomic(out_dir / "customers.json", customer_list)
    write_atomic(out_path, snapshot)  # written last: the dashboard only reads a complete set
    if report_path.exists():
        report_path.unlink()
    print(f"Priced {len(records)} SKUs for {today} -> {out_path}")
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", default="data/raw")
    ap.add_argument("--out", default="site/data/snapshot.json")
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--date", default=date.today().isoformat())
    a = ap.parse_args()
    sys.exit(run(a.raw, a.out, a.config, date.fromisoformat(a.date)))


if __name__ == "__main__":
    main()
