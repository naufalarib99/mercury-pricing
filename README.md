# Mercury

A small, end-to-end pricing intelligence system for a grocery catalog: a rule-based pricing engine that fails safely, runs every morning on its own, and publishes a dashboard where every proposed price can be explained, reviewed and approved.

**Live demo:** _add your GitHub Pages URL here_ · **All data is synthetic.**

Inspired by real pricing work in e-grocery. The rules, numbers and code here are my own generic design, rebuilt from scratch; nothing comes from any employer.

## What it does

1. **Generates a day of synthetic data**: 2,000 SKUs, 4 competitors, campaigns, stock, overrides and 60 days of sales, with deliberately broken rows.
2. **Checks the data first.** Too few SKUs, too many missing costs or duplicate SKUs → the engine stops, writes `error_report.json`, and leaves yesterday's snapshot untouched.
3. **Prices every SKU** and records why:
   - picks a reference competitor price (drops stale prices, below-cost prices and extreme promos via median − k × IQR),
   - applies a category target index (lower for overstocked items),
   - never goes below the category's minimum margin,
   - rounds up to a psychological price (…900 / …90),
   - assigns one reason code: `OVERRIDE → CAMPAIGN → NO_COMP_DATA → MARGIN_FLOOR → CLEARANCE → INDEX_MATCH`.
4. **Publishes a static snapshot** to a dashboard with 5 tabs: Overview, Proposed prices, Margin, Vs competitors, Desk.
5. **Explains every price** step by step in a side panel (reference, target index, margin floor, rounding, reason).
6. **Desk approval**: approve / reject / hold with who, when, old and new price. In this public demo the log is kept in the visitor's browser.

```mermaid
flowchart LR
  G[generate_data.py] --> E[Pricing engine<br/>Python, daily cron]
  E -- bad data --> X[Stop + error report<br/>no output]
  E --> S[snapshot.json]
  S --> D[Dashboard<br/>GitHub Pages]
  D --> K[Desk approval<br/>decision log]
```

## Design decisions

- **Fail closed.** A half-written price file is worse than yesterday's file. Checks run before any pricing, and the snapshot is written atomically.
- **Every price is explainable.** Each SKU carries a trace (competitors seen, dropped, target, bound, rounding) and one reason code.
- **Config, not code.** Targets, margin floors, outlier and clearance settings live in `config.yaml`.
- **Static snapshot, no server.** The engine does the work once a day; the dashboard only reads one JSON file. Cheap, fast and easy to audit.
- **Tests gate the deploy.** If any test fails, nothing new is published.

## Run locally

```bash
pip install -r requirements.txt
python -m pytest -q                 # 35 tests
python generate_data.py             # writes data/raw/
python -m engine.run                # writes site/data/snapshot.json
python -m http.server -d site       # dashboard at http://localhost:8000
```

## Deploy (GitHub Pages, free)

1. Push to `main`.
2. Repo **Settings → Pages → Source: GitHub Actions**.
3. The `daily-pricing` workflow tests, prices and deploys every morning at 06:07 WIB (and on every push).

## Project layout

```
config.yaml            pricing rules (all numbers)
generate_data.py       synthetic data
engine/checks.py       loading + fail-closed data checks
engine/core.py         the four core pricing functions
engine/run.py          orchestration + snapshot
tests/                 unit tests (core) and pipeline tests (fail-closed, end-to-end)
site/                  dashboard (plain HTML/JS, Chart.js)
.github/workflows/     daily test -> price -> deploy
```

## License

© 2026 Naufal Arib Damarwan. All rights reserved. Shared for portfolio review only; no permission is granted to copy, modify or reuse this code.
Chart.js (`site/vendor/`) is MIT-licensed by its authors.
