# Mercury

A small, end-to-end pricing intelligence system for a grocery catalog: a rule-based pricing engine that fails safely, runs every morning on its own, and publishes a dashboard where every proposed price can be explained, reviewed and approved.

**Live demo:** https://naufalarib99.github.io/mercury-pricing/ · **All data is synthetic.**

![Overview](docs/overview.png)
![Margin](docs/margin.png)

Inspired by real pricing work in e-grocery. The rules, numbers and code here are my own generic design, rebuilt from scratch; nothing comes from any employer.

## What it does

1. **Generates a day of synthetic data**: 8,000 SKUs in 14 categories, 6 competitors, campaigns, stock, overrides and 90 days of sales (weekend and payday lifts, a price war in two categories), with deliberately broken rows.
2. **Checks the data first.** Too few SKUs, too many missing costs or duplicate SKUs → the engine stops, writes `error_report.json`, and leaves yesterday's snapshot untouched.
3. **Prices every SKU** and records why:
   - picks a reference competitor price (drops stale prices, below-cost prices and extreme promos via median − k × IQR),
   - applies a category target index (lower for overstocked items),
   - never goes below the category's minimum margin,
   - rounds up to a psychological price (…900 / …90),
   - assigns one reason code: `OVERRIDE → CAMPAIGN → NO_COMP_DATA → MARGIN_FLOOR → CLEARANCE → INDEX_MATCH`.
4. **Publishes a static snapshot** to a pricing desk with 8 views:
   - **Overview**: a one-paragraph brief of the day, gross-profit impact by category at constant volume, size of the changes, why each price was set, and the data checks that ran.
   - **Alerts**: what to check today (sold below cost, margin fell, key items running out, key items with no competitor price).
   - **Proposed prices**: all SKUs, searchable, filterable and sortable.
   - **Competitors**: head to head against each competitor and a category × competitor price-index heatmap.
   - **Margin**: 90 days of revenue and gross margin; a drill-down pivot (category → product type → SKU × week) with a second metric and week-over-week comparison; small multiples per category.
   - **Price tests**: every past promo and price change measured against the same SKU's own baseline: volume uplift, gross profit per day, verdict.
   - **Customers**: personas by price sensitivity and basket size (GMV reconciles to sales revenue to the rupiah), and an A/B test builder with deterministic assignment, a balance check and CSV export.
   - **Review desk**: changes of 15% or more queue for approve / reject / hold, with a decision log (kept in the visitor's browser in this public demo).
5. **Explains every price** in a side panel: a price ladder (cost, margin floor, every competitor, current, proposed) and the calculation step by step.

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
- **Trust patterns.** Rules and definitions under every view, freshness in the header, card codes (OV-1, MG-2…) so people can point at a number, CSV export on every list.

## Run locally

```bash
pip install -r requirements.txt
python -m pytest -q                 # 36 tests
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
Chart.js (`site/vendor/`) is MIT-licensed by its authors. IBM Plex and Source Serif 4 (`site/vendor/fonts/`) are under the SIL Open Font License.
