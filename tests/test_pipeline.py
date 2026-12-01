"""Data checks and end-to-end runs. The fail-closed tests pass before core.py is written."""
import csv
import json
import subprocess
import sys
from datetime import date
from pathlib import Path

import pytest
import yaml

from engine.run import run

ROOT = Path(__file__).resolve().parents[1]
TODAY = date(2026, 12, 1)


@pytest.fixture
def raw(tmp_path):
    out = tmp_path / "raw"
    subprocess.run([sys.executable, str(ROOT / "generate_data.py"), "--date", TODAY.isoformat(),
                    "--out", str(out)], check=True, capture_output=True)
    return out


def rewrite(path, fn):
    with open(path, newline="") as f:
        rows = list(csv.DictReader(f))
    header = list(rows[0].keys())
    rows = fn(rows)
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=header)
        w.writeheader()
        w.writerows(rows)


def test_fail_closed_on_empty_master(raw, tmp_path):
    rewrite(raw / "sku_master.csv", lambda rows: rows[:10])
    out = tmp_path / "site" / "snapshot.json"
    assert run(raw, out, ROOT / "config.yaml", TODAY) == 1
    assert not out.exists()
    report = json.loads((tmp_path / "site" / "error_report.json").read_text())
    assert any("priceable" in p for p in report["problems"])


def test_fail_closed_on_missing_costs(raw, tmp_path):
    rewrite(raw / "cost.csv", lambda rows: [{**r, "cost": ""} if i % 5 == 0 else r for i, r in enumerate(rows)])
    out = tmp_path / "snapshot.json"
    assert run(raw, out, ROOT / "config.yaml", TODAY) == 1
    assert not out.exists()


def test_fail_closed_on_too_many_duplicates(raw, tmp_path):
    rewrite(raw / "sku_master.csv", lambda rows: rows + rows[:200])
    assert run(raw, tmp_path / "snapshot.json", ROOT / "config.yaml", TODAY) == 1


def test_fail_closed_keeps_previous_snapshot(raw, tmp_path):
    out = tmp_path / "snapshot.json"
    out.write_text('{"old": true}')
    (raw / "stock.csv").unlink()
    assert run(raw, out, ROOT / "config.yaml", TODAY) == 1
    assert json.loads(out.read_text()) == {"old": True}


def test_end_to_end_snapshot(raw, tmp_path):
    out = tmp_path / "snapshot.json"
    assert run(raw, out, ROOT / "config.yaml", TODAY) == 0
    snap = json.loads(out.read_text())
    cfg = yaml.safe_load((ROOT / "config.yaml").read_text())
    assert snap["as_of"] == TODAY.isoformat()
    assert len(snap["skus"]) >= cfg["checks"]["min_skus"]
    assert snap["data_quality"]["duplicate_sku_rows"] == 5
    for r in snap["skus"]:
        if r["ref_price"] is not None:  # below-cost competitor prices are never used as reference
            assert r["ref_price"] >= r["cost"] * cfg["competitor"]["min_vs_cost"], r["sku_id"]
        floor = r["cost"] / (1 - cfg["categories"][r["category"]]["min_margin"])
        if r["reason"] in ("INDEX_MATCH", "CLEARANCE", "MARGIN_FLOOR"):
            assert r["proposed"] >= floor - 1e-6, r["sku_id"]
            assert str(r["proposed"]).endswith("900" if r["proposed"] > 9990 else "90")
    assert sum(snap["summary"]["reasons"].values()) == len(snap["skus"])


def test_end_to_end_side_outputs(raw, tmp_path):
    out = tmp_path / "snapshot.json"
    assert run(raw, out, ROOT / "config.yaml", TODAY) == 0
    snap = json.loads(out.read_text())
    m = snap["summary"]
    # customers reconcile exactly to sales revenue
    assert m["customer_reconciliation"]["difference"] == 0
    # every alert points at a priced SKU and has a known type
    ids = {r["sku_id"] for r in snap["skus"]}
    kinds = {"Sold below cost", "Margin fell", "Key item running out", "Key item without competitor price"}
    assert m["alerts"] and all(a["sku_id"] in ids and a["type"] in kinds for a in m["alerts"])
    # below-cost alerts really are below cost
    assert all(a["value"] < 0 for a in m["alerts"] if a["type"] == "Sold below cost")
    # episode verdicts agree with their own numbers
    for e in m["episodes"]:
        assert (e["gp_change_day"] > 0) == e["verdict"].startswith(("Volume and GP up", "GP up"))
    weekly = json.loads((tmp_path / "sales_weekly.json").read_text())
    assert sum(w["days"] for w in weekly["weeks"]) == 90
    customers = json.loads((tmp_path / "customers.json").read_text())
    assert len(customers["rows"]) == len({r[0] for r in customers["rows"]})
