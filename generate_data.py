"""Generate synthetic grocery pricing data. Nothing here comes from a real company.

Master data (SKUs, costs, sales velocity) uses a fixed seed. Daily data
(competitor prices, campaigns, stock, overrides) uses a seed derived from
--date, so each day looks a little different but any day can be reproduced.

Usage: python generate_data.py [--date YYYY-MM-DD] [--out data/raw]
"""
import argparse
import csv
import math
import random
from datetime import date, timedelta
from pathlib import Path

N_SKUS = 8000
SALES_DAYS = 90
# Margin drift over the sales window, so the margin charts have a story: a price war in Staples
# and Dairy, better terms in Bakery and Frozen. Fraction of selling price at the end of the window.
DRIFT = {"Staples": -0.05, "Dairy": -0.03, "Beverages": -0.015, "Bakery": 0.03, "Frozen": 0.02, "Personal Care": 0.015}
COMPETITORS = ["Comp A", "Comp B", "Comp C", "Comp D", "Comp E", "Comp F"]
BRANDS = ["Northfield", "Sunvale", "Brightleaf", "Pinecrest", "Harborline", "Meadowgate", "Oakridge",
          "Riverbend", "Silverlane", "Goldcrest", "Stonebrook", "Willowmere", "Fairhaven", "Redcliff",
          "Bluepeak", "Greenhill", "Clearwater", "Ashford", "Kestrel", "Mapleton"]
CATEGORIES = {  # cost low, cost high, velocity (units/day), products, sizes
    "Dairy": (8000, 60000, 3.0, ["UHT Milk", "Yogurt", "Cheese Slices", "Butter", "Condensed Milk", "Fresh Milk"], ["200ml", "1L", "2L", "Pack of 6"]),
    "Beverages": (3000, 40000, 4.0, ["Mineral Water", "Green Tea", "Instant Coffee", "Orange Juice", "Soda", "Isotonic Drink"], ["330ml", "600ml", "1.5L", "Pack of 12"]),
    "Snacks": (5000, 35000, 3.5, ["Potato Chips", "Wafer", "Cookies", "Roasted Peanuts", "Chocolate Bar", "Crackers"], ["45g", "100g", "250g", "Family Pack"]),
    "Household": (10000, 90000, 1.2, ["Dish Soap", "Laundry Detergent", "Floor Cleaner", "Tissue Roll", "Trash Bags", "Glass Cleaner"], ["500ml", "1L", "2kg", "Refill"]),
    "Personal Care": (8000, 80000, 1.0, ["Shampoo", "Body Wash", "Toothpaste", "Deodorant", "Face Wash", "Hand Soap"], ["75ml", "170ml", "400ml", "Twin Pack"]),
    "Staples": (10000, 150000, 2.5, ["Rice", "Cooking Oil", "Sugar", "Wheat Flour", "Instant Noodles", "Salt"], ["1kg", "2kg", "5kg", "Pack of 5"]),
    "Frozen": (15000, 120000, 1.1, ["Chicken Nuggets", "French Fries", "Fish Fillet", "Dumplings", "Sausages", "Ice Cream"], ["300g", "500g", "1kg"]),
    "Baby": (20000, 250000, 0.6, ["Diapers", "Baby Wipes", "Formula Milk", "Baby Cereal", "Baby Lotion"], ["S", "M", "L", "XL"]),
    "Fresh Produce": (4000, 45000, 4.5, ["Bananas", "Tomatoes", "Shallots", "Spinach", "Carrots", "Apples"], ["250g", "500g", "1kg"]),
    "Meat & Seafood": (25000, 180000, 1.5, ["Chicken Breast", "Beef Mince", "Prawns", "Salmon Fillet", "Chicken Thigh"], ["250g", "500g", "1kg"]),
    "Bakery": (6000, 50000, 2.2, ["White Bread", "Whole Wheat Bread", "Croissant", "Donuts", "Muffins"], ["Single", "Pack of 4", "Loaf"]),
    "Condiments": (5000, 60000, 1.4, ["Soy Sauce", "Chili Sauce", "Ketchup", "Mayonnaise", "Oyster Sauce", "Vinegar"], ["135ml", "275ml", "600ml", "1L"]),
    "Breakfast": (10000, 90000, 1.0, ["Oats", "Cornflakes", "Granola", "Peanut Butter", "Strawberry Jam", "Honey"], ["250g", "400g", "750g"]),
    "Pet Care": (15000, 220000, 0.4, ["Dry Cat Food", "Wet Cat Food", "Dry Dog Food", "Cat Litter", "Pet Treats"], ["85g", "1kg", "3kg", "10kg"]),
}


def r100(x):
    return int(round(x / 100.0)) * 100


def write(path, header, rows):
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def master(rng):
    skus, costs, velocity = [], [], {}
    cats = list(CATEGORIES)
    for i in range(1, N_SKUS + 1):
        cat = cats[i % len(cats)]
        lo, hi, vel, products, sizes = CATEGORIES[cat]
        cost = r100(math.exp(rng.uniform(math.log(lo), math.log(hi))))  # more cheap items than expensive ones
        sku_id = f"SKU{i:05d}"
        name = f"{rng.choice(BRANDS)} {rng.choice(products)} {rng.choice(sizes)}"
        price = r100(cost * rng.uniform(1.13, 1.40))
        skus.append([sku_id, name, cat, price])
        costs.append([sku_id, cost])
        velocity[sku_id] = vel * rng.lognormvariate(0, 0.9)  # a few best sellers, a long tail
    return skus, costs, velocity


def daily(rng, skus, costs, today):
    cost_of = {c[0]: c[1] for c in costs}
    comp, camp, stock, override = [], [], [], []
    for sku_id, _, _, price in skus:
        cost = cost_of[sku_id]
        if rng.random() > 0.03:  # ~3% of SKUs have no competitor data at all
            for name in rng.sample(COMPETITORS, rng.randint(2, 5)):
                regular = r100(cost * rng.uniform(1.20, 1.50))
                promo = ""
                roll = rng.random()
                if roll < 0.03:
                    promo = r100(regular * rng.uniform(0.30, 0.50))  # extreme promo (outlier)
                elif roll < 0.28:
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
    return comp, camp, stock, override


def sales(rng, skus, costs, velocity, today):
    """Daily sales with weekend and payday lifts. Rows only for days with sales."""
    cost_of = {c[0]: c[1] for c in costs}
    rows = []
    for d in range(SALES_DAYS, 0, -1):
        day = today - timedelta(days=d)
        lift = (1.25 if day.weekday() >= 5 else 1.0) * (1.15 if day.day >= 25 or day.day <= 2 else 1.0)
        progress = (SALES_DAYS - d) / SALES_DAYS
        for sku_id, _, cat, price in skus:
            mean = velocity[sku_id] * lift
            qty = int(rng.expovariate(1 / mean)) if rng.random() < min(0.95, mean) else 0
            if qty:
                sell = r100(price * rng.uniform(0.92, 1.02) * (1 + DRIFT.get(cat, 0) * progress))
                rows.append([day.isoformat(), sku_id, qty, qty * sell, qty * cost_of[sku_id]])
    return rows


def corrupt(rng, skus, costs):
    """Add a few broken rows on purpose so the data checks have something to catch."""
    for row in rng.sample(skus, 5):
        skus.append(list(row))  # duplicate sku_id
    for row in rng.sample(costs, 40):
        row[1] = rng.choice(["", 0])  # missing or zero cost


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", default=date.today().isoformat())
    ap.add_argument("--out", default="data/raw")
    a = ap.parse_args()
    today = date.fromisoformat(a.date)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    skus, costs, velocity = master(random.Random(42))
    comp, camp, stock, override = daily(random.Random(42 + today.toordinal()), skus, costs, today)
    sale_rows = sales(random.Random(1000 + today.toordinal()), skus, costs, velocity, today)
    corrupt(random.Random(7), skus, costs)

    write(out / "sku_master.csv", ["sku_id", "name", "category", "current_price"], skus)
    write(out / "cost.csv", ["sku_id", "cost"], costs)
    write(out / "competitor_price.csv", ["sku_id", "competitor", "regular", "promo", "scraped_at"], comp)
    write(out / "campaign.csv", ["sku_id", "campaign_price", "start", "end"], camp)
    write(out / "stock.csv", ["sku_id", "qty", "doi"], stock)
    write(out / "override.csv", ["sku_id", "price", "reason"], override)
    write(out / "sales.csv", ["date", "sku_id", "qty", "revenue", "cogs"], sale_rows)
    print(f"Wrote synthetic data for {today} to {out}/ ({len(skus)} sku rows, {len(comp)} competitor rows, "
          f"{len(sale_rows)} sales rows)")


if __name__ == "__main__":
    main()
