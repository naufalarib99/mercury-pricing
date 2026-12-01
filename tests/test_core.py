"""Tests for the four core functions you write in engine/core.py."""
import random
from datetime import date, timedelta

import pytest

from engine import core

TODAY = date(2026, 12, 1)


def row(comp, regular, promo=None, age=0):
    return {"competitor": comp, "regular": regular, "promo": promo,
            "scraped_at": TODAY - timedelta(days=age)}


def ref(prices, k=1.5, min_n=3, max_age=7):
    return core.reference_price(prices, TODAY, max_age, k, min_n)


# ---------- reference_price ----------

def test_ref_picks_lowest_effective_price_and_uses_promo():
    r = ref([row("A", 10000), row("B", 11000, promo=9500), row("C", 10500)])
    assert r["competitor"] == "B" and r["price"] == 9500


def test_ref_drops_stale_rows():
    r = ref([row("A", 8000, age=8), row("B", 10000, age=7), row("C", 10500)])
    assert r["competitor"] == "B" and r["dropped_stale"] == 1


def test_ref_all_stale_returns_none():
    assert ref([row("A", 8000, age=10), row("B", 9000, age=30)]) is None


def test_ref_empty_returns_none():
    assert ref([]) is None


def test_ref_drops_extreme_promo_outlier():
    # effective prices 4000/10000/10500/11000: Q1 8500, median 10250, Q3 10625
    # -> low cut 10250 - 1.5 * 2125 = 7062.5; the 4000 promo is an outlier
    r = ref([row("A", 10000), row("B", 10500), row("C", 11000, promo=4000), row("D", 11000)])
    assert r["competitor"] == "A" and r["price"] == 10000 and r["dropped_outlier"] == 1


def test_ref_no_outlier_filter_below_min_count():
    r = ref([row("A", 10000), row("B", 11000, promo=4000)])
    assert r["competitor"] == "B" and r["price"] == 4000 and r["dropped_outlier"] == 0


def test_ref_tie_breaks_by_competitor_name():
    r = ref([row("Comp D", 9000), row("Comp B", 9000), row("Comp C", 9500)])
    assert r["competitor"] == "Comp B"


def test_ref_counts_used():
    r = ref([row("A", 10000), row("B", 10200), row("C", 10400, age=9)])
    assert r["used"] == 2


# ---------- target_price ----------

def test_target_index_bound():
    price, bound = core.target_price(10000, 7000, 0.98, 0.10, False, 0.05)
    assert bound == "INDEX" and price == pytest.approx(9800)


def test_target_margin_floor():
    price, bound = core.target_price(10000, 9500, 0.98, 0.10, False, 0.05)
    assert bound == core.MARGIN_FLOOR and price == pytest.approx(9500 / 0.9)


def test_target_clearance_lowers_index():
    price, bound = core.target_price(10000, 5000, 0.98, 0.10, True, 0.05)
    assert bound == "INDEX" and price == pytest.approx(9300)


def test_target_clearance_still_respects_floor():
    price, bound = core.target_price(10000, 9000, 1.00, 0.10, True, 0.05)
    assert bound == core.MARGIN_FLOOR and price == pytest.approx(9000 / 0.9)


# ---------- psych_round ----------

@pytest.mark.parametrize("price,expected", [
    (12340, 12900), (12900, 12900), (12901, 13900), (12340.5, 12900),
    (4520, 4590), (4590, 4590), (450, 490), (50, 90),
    (9990, 9990), (9991, 10900), (299999, 299900 + 1000),
])
def test_psych_round_examples(price, expected):
    assert core.psych_round(price) == expected


def test_psych_round_never_lower_and_right_ending():
    rng = random.Random(1)
    for _ in range(5000):
        p = rng.uniform(10, 300000)
        x = core.psych_round(p)
        assert x >= p
        assert x % 1000 == 900 if p > 9990 else x % 100 == 90
        assert x - p < (1000 if p > 9990 else 100)


# ---------- reason_code ----------

@pytest.mark.parametrize("args,expected", [
    ((True, True, True, "MARGIN_FLOOR", True), core.OVERRIDE),
    ((False, True, True, "MARGIN_FLOOR", True), core.CAMPAIGN),
    ((False, False, False, None, True), core.NO_COMP_DATA),
    ((False, False, True, "MARGIN_FLOOR", True), core.MARGIN_FLOOR),
    ((False, False, True, "INDEX", True), core.CLEARANCE),
    ((False, False, True, "INDEX", False), core.INDEX_MATCH),
])
def test_reason_priority(args, expected):
    assert core.reason_code(*args) == expected
