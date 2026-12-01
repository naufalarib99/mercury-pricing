"""Generate synthetic grocery pricing data. Nothing here comes from a real company.

Master data (SKUs, costs) uses a fixed seed. Daily data (competitor prices,
campaigns, stock, overrides, sales) uses a seed derived from --date, so each
day looks a little different but any day can be reproduced exactly.

Usage: python generate_data.py [--date YYYY-MM-DD] [--out data/raw]
"""
import argparse
import csv
import random
from datetime import date, timedelta
from pathlib import Path

N_SKUS = 2000
COMPETITORS = ["Comp A", "Comp B", "Comp C", "Comp D"]
CATEGORIES = {  # (cost low, cost high, products)
    "Dairy": (8000, 60000, ["UHT Milk", "Yogurt", "Cheese Slice", "Butter", "Sweetened Condensed Milk"]),
    "Beverages": (3000, 40000, ["Mineral Water", "Green Tea", "Instant Coffee", "Orange Juice", "Soda"]),
    "Snacks": (5000, 35000, ["Potato Chips", "Wafer", "Cookies", "Peanuts", "Chocolate Bar"]),
    "Household": (10000, 90000, ["Dish Soap", "Laundry Detergent", "Floor Cleaner", "Tissue Roll", "Trash Bag"]),
    "Personal Care": (8000, 80000, ["Shampoo", "Body Wash", "Toothpaste", "Deodorant", "Face Wash"]),
    "Staples": (10000, 150000, ["Rice", "Cooking Oil", "Sugar", "Flour", "Instant Noodles Pack"]),
    "Frozen": (15000, 120000, ["Chicken Nuggets", "Frozen Fries", "Fish Fillet", "Dumplings", "Sausage"]),
    "Baby": (20000, 250000, ["Diapers", "Baby Wipes", "Formula Milk", "Baby Cereal", "Baby Lotion"]),
}
SIZES = ["S", "M", "L", "XL", "Family Pack"]


def r100(x):
    return int(round(x / 100.0)) * 100


def write(path, header, rows):
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def master(rng):
    skus, costs = [], []
    cats = list(CATEGORIES)
    for i in range(1, N_SKUS + 1):
        cat = cats[i % len(cats)]
        lo, hi, products = CATEGORIES[cat]
        cost = r100(rng.uniform(lo, hi))
        sku_id = f"SKU{i:05d}"
        name = f"{rng.choice(products)} {rng.choice(SIZES)} Brand {chr(65 + rng.randrange(12))}"
        price = r100(cost * rng.uniform(1.18, 1.45))
        skus.append([sku_id, name, cat, price])
        costs.append([sku_id, cost])
    return skus, costs


def daily(rng, skus, costs, today):
    cost_of = {c[0]: c[1] for c in costs}
    comp, camp, stock, override, sales = [], [], [], [], []
    for sku_id, _, _, price in skus:
        cost = cost_of[sku_id]
        if rng.random() > 0.03:  # ~3% of SKUs have no competitor data at all
            for name in rng.sample(COMPETITORS, rng.randint(2, 4)):
                regular = r100(cost * rng.uniform(1.20, 1.50))
                promo = ""
                roll = rng.random()
                if roll < 0.03:
                    promo = r100(regular * rng.uniform(0.30, 0.50))  # extreme promo (outlier)
                elif roll < 0.30:
                    promo = r100(regular * rng.uniform(0.82, 0.95))
                age = rng.randint(8, 20) if rng.random() < 0.08 else rng.randint(0, 3)
                comp.append([sku_id, name, regular, promo, (today - timedelta(days=age)).isoformat()])
        if rng.random() < 0.03:
            start = today - timedelta(days=rng.randint(0, 6))
            end = start + timedelta(days=rng.randint(2, 10))
            camp.append([sku_id, r100(price * 0.9), start.isoformat(), end.isoformat()])
        doi = rng.randint(61, 120) if rng.random() < 0.08 else rng.randint(3, 40)
        stock.append([sku_id, rng.randint(0, 400), doi])
        if rng.random() < 0.005:
            override.append([sku_id, r100(price * rng.uniform(0.9, 1.05)), "Manual adjustment (demo)"])
    for d in range(60, 0, -1):
        day = (today - timedelta(days=d)).isoformat()
        for sku_id, _, _, price in skus:
            if rng.random() < 0.3:
                qty = rng.randint(1, 30)
                cost = cost_of[sku_id]
                sell = r100(price * rng.uniform(0.92, 1.02))
                sales.append([day, sku_id, qty, qty * sell, qty * cost])
    return comp, camp, stock, override, sales


def corrupt(rng, skus, costs):
    """Add a few broken rows on purpose so the data checks have something to catch."""
    for row in rng.sample(skus, 5):
        skus.append(list(row))  # duplicate sku_id
    for row in rng.sample(costs, 20):
        row[1] = rng.choice(["", 0])  # missing or zero cost


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", default=date.today().isoformat())
    ap.add_argument("--out", default="data/raw")
    a = ap.parse_args()
    today = date.fromisoformat(a.date)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    skus, costs = master(random.Random(42))
    comp, camp, stock, override, sales = daily(random.Random(42 + today.toordinal()), skus, costs, today)
    corrupt(random.Random(7), skus, costs)

    write(out / "sku_master.csv", ["sku_id", "name", "category", "current_price"], skus)
    write(out / "cost.csv", ["sku_id", "cost"], costs)
    write(out / "competitor_price.csv", ["sku_id", "competitor", "regular", "promo", "scraped_at"], comp)
    write(out / "campaign.csv", ["sku_id", "campaign_price", "start", "end"], camp)
    write(out / "stock.csv", ["sku_id", "qty", "doi"], stock)
    write(out / "override.csv", ["sku_id", "price", "reason"], override)
    write(out / "sales.csv", ["date", "sku_id", "qty", "revenue", "cogs"], sales)
    print(f"Wrote synthetic data for {today} to {out}/ ({len(skus)} sku rows, {len(comp)} competitor rows)")


if __name__ == "__main__":
    main()
