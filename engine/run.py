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
from datetime import date, datetime, timezone
from pathlib import Path

import yaml

from engine import core
from engine.checks import DataCheckError, load_raw, parse_date, to_int, validate


def price_all(raw, cfg, today):
    skus, costs, issues = validate(raw, cfg)
    comp_cfg, clr = cfg["competitor"], cfg["clearance"]

    comps, below_cost = defaultdict(list), defaultdict(int)
    for r in raw["competitor_price"]:
        sku_id, reg = r["sku_id"], to_int(r["regular"])
        if sku_id not in costs or not reg or reg <= 0:
            continue
        promo = to_int(r["promo"]) or None
        if (promo or reg) < costs[sku_id] * comp_cfg["min_vs_cost"]:
            below_cost[sku_id] += 1  # loss leader or scrape error: not a price we should follow
            continue
        comps[sku_id].append({"competitor": r["competitor"], "regular": reg, "promo": promo,
                              "scraped_at": parse_date(r["scraped_at"])})
    campaign = {}
    for r in raw["campaign"]:
        if parse_date(r["start"]) <= today <= parse_date(r["end"]):
            campaign.setdefault(r["sku_id"], to_int(r["campaign_price"]))
    override = {r["sku_id"]: to_int(r["price"]) for r in raw["override"] if to_int(r["price"])}
    doi = {r["sku_id"]: to_int(r["doi"]) or 0 for r in raw["stock"]}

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
            "sku_id": sku_id, "name": sku["name"], "category": sku["category"],
            "cost": cost, "current": current, "proposed": proposed,
            "change_pct": round((proposed - current) / current, 4) if current else None,
            "ref_competitor": ref["competitor"] if ref else None,
            "ref_price": ref["price"] if ref else None,
            "index": round(proposed / ref["price"], 4) if ref else None,
            "margin": round((proposed - cost) / proposed, 4) if proposed else None,
            "reason": reason, "doi": doi.get(sku_id, 0),
            "trace": {
                "competitors_seen": len(comps.get(sku_id, [])) + below_cost[sku_id],
                "dropped_below_cost": below_cost[sku_id],
                "used": ref["used"] if ref else 0,
                "dropped_stale": ref["dropped_stale"] if ref else len(comps.get(sku_id, [])),
                "dropped_outlier": ref["dropped_outlier"] if ref else 0,
                "index_target": cat_cfg["index_target"],
                "min_margin": cat_cfg["min_margin"],
                "overstock": overstock,
                "bound": bound,
                "raw_target": round(raw_target, 2) if raw_target else None,
            },
        })
    return records, issues


def summarize(records, sales, costs_known):
    by_cat = defaultdict(lambda: {"skus": 0, "up": 0, "down": 0, "same": 0, "idx": [], "margin": []})
    reasons, ref_comp = defaultdict(int), defaultdict(int)
    for r in records:
        c = by_cat[r["category"]]
        c["skus"] += 1
        c["up" if r["proposed"] > r["current"] else "down" if r["proposed"] < r["current"] else "same"] += 1
        if r["index"] is not None:
            c["idx"].append(r["index"])
        c["margin"].append(r["margin"])
        reasons[r["reason"]] += 1
        if r["ref_competitor"]:
            ref_comp[r["ref_competitor"]] += 1
    cats = {k: {"skus": v["skus"], "up": v["up"], "down": v["down"], "same": v["same"],
                "avg_index": round(sum(v["idx"]) / len(v["idx"]), 4) if v["idx"] else None,
                "avg_margin": round(sum(v["margin"]) / len(v["margin"]), 4)}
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
    return {"categories": cats, "reasons": dict(reasons), "ref_competitors": dict(ref_comp),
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
    except DataCheckError as e:
        write_atomic(report_path, {"date": today.isoformat(), "problems": e.problems})
        print("DATA CHECK FAILED, nothing written:\n- " + "\n- ".join(e.problems), file=sys.stderr)
        return 1
    snapshot = {
        "as_of": today.isoformat(),
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "config": cfg,
        "data_quality": issues,
        "summary": summarize(records, raw["sales"], {r["sku_id"] for r in records}),
        "skus": records,
    }
    write_atomic(out_path, snapshot)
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
