"""Load raw CSVs and decide whether the data is safe to price from (fail-closed)."""
import csv
from datetime import date
from pathlib import Path


class DataCheckError(Exception):
    """Raised when input data is too broken to produce prices. Nothing gets written."""

    def __init__(self, problems):
        super().__init__("; ".join(problems))
        self.problems = problems


def read_csv(path):
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def to_int(value):
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def load_raw(raw_dir):
    raw = Path(raw_dir)
    need = ["sku_master", "cost", "competitor_price", "campaign", "stock", "override", "sales",
            "price_episodes", "customers"]
    missing = [n for n in need if not (raw / f"{n}.csv").exists()]
    if missing:
        raise DataCheckError([f"missing file: {n}.csv" for n in missing])
    return {n: read_csv(raw / f"{n}.csv") for n in need}


def validate(raw, cfg):
    """Return (skus, costs, issues). Raise DataCheckError if limits are crossed.

    skus:  {sku_id: {name, category, current_price}}  (first row wins on duplicates)
    costs: {sku_id: cost}  only SKUs with a valid positive cost
    """
    c = cfg["checks"]
    problems = []
    rows = raw["sku_master"]
    skus, dupes = {}, 0
    for r in rows:
        if r["sku_id"] in skus:
            dupes += 1
            continue
        skus[r["sku_id"]] = {"name": r["name"], "category": r["category"], "subcategory": r.get("subcategory") or "",
                             "current_price": to_int(r["current_price"])}
    if rows and dupes / len(rows) > c["max_duplicate_ratio"]:
        problems.append(f"duplicate sku rows {dupes}/{len(rows)} above limit {c['max_duplicate_ratio']:.0%}")

    unknown_cat = sorted({s["category"] for s in skus.values()} - set(cfg["categories"]))
    if unknown_cat:
        problems.append(f"categories missing from config: {', '.join(unknown_cat)}")

    costs = {}
    for r in raw["cost"]:
        v = to_int(r["cost"])
        if r["sku_id"] in skus and v and v > 0 and r["sku_id"] not in costs:
            costs[r["sku_id"]] = v
    bad_cost = len(skus) - len(costs)
    if skus and bad_cost / len(skus) > c["max_missing_cost_ratio"]:
        problems.append(f"SKUs without valid cost {bad_cost}/{len(skus)} above limit {c['max_missing_cost_ratio']:.0%}")

    priceable = sum(1 for s in skus if s in costs)
    if priceable < c["min_skus"]:
        problems.append(f"only {priceable} priceable SKUs, need at least {c['min_skus']}")

    if problems:
        raise DataCheckError(problems)
    issues = {"duplicate_sku_rows": dupes, "skus_without_cost": bad_cost, "priceable_skus": priceable}
    return skus, costs, issues


def parse_date(s):
    return date.fromisoformat(s)
