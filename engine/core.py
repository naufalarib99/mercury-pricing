"""The four core pricing functions. Contracts are in the docstrings; tests in tests/test_core.py."""
import math
import statistics

# Reason codes, in priority order (first match wins).
OVERRIDE = "OVERRIDE"
CAMPAIGN = "CAMPAIGN"
NO_COMP_DATA = "NO_COMP_DATA"
MARGIN_FLOOR = "MARGIN_FLOOR"
CLEARANCE = "CLEARANCE"
INDEX_MATCH = "INDEX_MATCH"


def reference_price(prices, today, max_age_days, outlier_k, min_for_outlier):
    """Pick the competitor price we price against.

    prices: list of dicts with keys
        competitor (str), regular (int), promo (int or None), scraped_at (date)
    Steps:
      1. Drop rows where (today - scraped_at).days > max_age_days  ("stale").
      2. Effective price of a row = promo if promo else regular.
      3. If at least min_for_outlier rows remain: compute Q1, median, Q3 of the
         effective prices with statistics.quantiles(values, n=4, method="inclusive"),
         IQR = Q3 - Q1, and drop rows whose effective price < median - outlier_k * IQR.
      4. Return the row with the lowest effective price (ties: competitor name A-Z).
    Returns None if no fresh rows remain, else a dict:
        {"competitor": str, "price": int, "used": int,
         "dropped_stale": int, "dropped_outlier": int}
    """
    fresh = [p for p in prices if (today - p["scraped_at"]).days <= max_age_days]
    if not fresh:
        return None

    def effective(p):
        return p["promo"] if p["promo"] else p["regular"]

    kept = fresh
    if len(fresh) >= min_for_outlier:
        q1, median, q3 = statistics.quantiles([effective(p) for p in fresh], n=4, method="inclusive")
        low = median - outlier_k * (q3 - q1)
        kept = [p for p in fresh if effective(p) >= low]
    best = min(kept, key=lambda p: (effective(p), p["competitor"]))
    return {"competitor": best["competitor"], "price": effective(best), "used": len(kept),
            "dropped_stale": len(prices) - len(fresh), "dropped_outlier": len(fresh) - len(kept)}


def target_price(ref_price, cost, index_target, min_margin, overstock, clearance_discount):
    """Target price before rounding.

    index = index_target - clearance_discount if overstock else index_target
    target = ref_price * index
    floor  = cost / (1 - min_margin)        # lowest price that keeps min_margin
    Returns (price, bound): (floor, "MARGIN_FLOOR") if target < floor,
    else (target, "INDEX").
    """
    index = index_target - clearance_discount if overstock else index_target
    target = ref_price * index
    floor = cost / (1 - min_margin)
    return (floor, MARGIN_FLOOR) if target < floor else (target, "INDEX")


def psych_round(price):
    """Round UP to a psychological price ending.

    price > 9990  -> smallest int >= price ending in 900   (12340 -> 12900)
    price <= 9990 -> smallest int >= price ending in 90    (4520 -> 4590, 450 -> 490)
    Never returns less than price. Works with float input (12340.5 -> 12900).
    """
    step, ending = (1000, 900) if price > 9990 else (100, 90)
    return int(math.ceil((price - ending) / step) * step + ending)


def reason_code(has_override, has_campaign, has_reference, bound, overstock):
    """One readable reason per SKU, first match wins:
    OVERRIDE -> CAMPAIGN -> NO_COMP_DATA (no reference) -> MARGIN_FLOOR (bound)
    -> CLEARANCE (overstock) -> INDEX_MATCH.
    """
    if has_override:
        return OVERRIDE
    if has_campaign:
        return CAMPAIGN
    if not has_reference:
        return NO_COMP_DATA
    if bound == MARGIN_FLOOR:
        return MARGIN_FLOOR
    if overstock:
        return CLEARANCE
    return INDEX_MATCH
