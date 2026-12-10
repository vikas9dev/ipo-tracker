# IPO Tracker

**Live site: https://vikas9dev.github.io/ipo-tracker/** (updates every 3 hours)

A small site. It lists upcoming, open and recent Indian IPOs (mainboard and SME) with
their GMP. Click a row to see the GMP history, issue details, financials, peers and two
rule-based scores.

It runs in two ways, from the same code:

- **GitHub Pages** — a GitHub Actions job fetches new data every 3 hours and publishes a
  static copy. No server.
- **Local** — `npm start` runs a small server with a Refresh button.

No dependencies — Node 20 or newer only.

```bash
npm start          # local server: http://127.0.0.1:39531, fetches new data every 3 hours
npm run fetch      # one fetch by hand
npm run build      # static copy into site/ (what GitHub Pages serves)
npm test           # parser, matcher and score tests
```

`PORT`, `HOST`, `REFRESH_HOURS` and `IPO_DATA_DIR` can be set as environment variables.

> ⚠️ **Not advice.** GMP is an unofficial, unregulated number. The scores are fixed rules,
> shown point by point. Read the RHP before you apply.

## GitHub Pages

[`.github/workflows/update.yml`](.github/workflows/update.yml) runs every 3 hours, on the
"Run workflow" button, and on every push to `main`:

1. Runs the tests.
2. Checks out the `data` branch (the JSON files) into `data-wt/`.
3. Fetches new data and commits it to `data` (skipped on a push to `main`).
4. Builds `site/`: `public/` plus the API as plain files (`api/list.json`,
   `api/ipo/<id>.json`), and deploys it to Pages.

If a source fails, the site is still published. The page shows which source failed and the
last good data.

**One-time setup** for a new repo:

```bash
# 1. The data branch: only the JSON files, no code
git switch --orphan data
cp ../some-old-copy/data/*.json .     # or start empty: echo '{}' > meta.json
git add *.json && git commit -m "data: start" && git push -u origin data
git switch main
# 2. Settings → Pages → Source: "GitHub Actions"
```

> ⚠️ **One writer only.** The GMP history is built from this tracker's own snapshots
> (`gmp_history.json`). If you also run `npm start` with a copy of the data, the two histories
> differ. Use the local server for trying out changes, not as a second source.

## Where the data comes from

| Source | What we take | How often | If it fails |
|---|---|---|---|
| investorgain live GMP page | The main list: GMP, GMP range, subscription, price, lot, dates, status, listing gain | every run | Run fails; old data stays on screen with a warning |
| ipowatch GMP page | A second GMP, to cross-check | every run | Cross-check is skipped |
| NSE current issues | Official total subscription | every run | investorgain's figure is used |
| chittorgarh mainboard + SME lists | Archive: every IPO since the 1st of last month | once a day | Yesterday's list is kept |
| ipowatch detail page (per IPO) | Financials, KPIs, peers, anchor book, promoter holding | 6 h while open, else 1 day; once after listing | "No data" for the long-term score |
| ipowatch GMP page (per IPO) | The source's own day-by-day GMP history | same | Only this tracker's snapshots are charted |
| chittorgarh IPO page (per IPO) | Lot, subscription by category (QIB, NII, retail), listing-day open/high/low/close, broker views | same | Those parts are hidden |

Only public pages that a browser opens. At most 45 per-IPO pages per run, 1.2 s apart; the rest
wait for the next run.

**Google Chrome is needed for the archive.** The chittorgarh lists are built by JavaScript, so
the fetcher opens them in headless Chrome (`--dump-dom`). It looks for `google-chrome`,
`chromium` or the usual Windows path; set `CHROME_BIN` to point elsewhere. Without Chrome the
rest still works — only IPOs that dropped off the investorgain list are missed.

**GMP history** has two lines: ipowatch's day-by-day record (back to the first GMP quote) and
this tracker's own snapshots every few hours (kept in `gmp_history.json`, never pruned).

## Where the data is stored

Everything is plain JSON (UTF-8, 2-space indent, LF). On GitHub it lives on the `data` branch;
locally it is in `data/` (gitignored). The server reads these files on each request; nothing is
kept only in memory.

| File | What | Can it be rebuilt? |
|---|---|---|
| `ipos.json` | The merged list the site shows, with listing prices and last GMP filled in | Yes — next run |
| `gmp_history.json` | This tracker's own GMP snapshots | **No** — the `data` branch keeps it |
| `details.json` | Cache of every per-IPO page (ipowatch detail + GMP page, chittorgarh page) | Yes, slowly (45 pages per run) |
| `archive.json` | The chittorgarh lists | Yes — next day |
| `meta.json` | Last run time, errors per source, counts | Yes |

## The page

- Summary cards: open now, upcoming, average listing gain (30 days), GMP accuracy, best GMP now.
- "Open for bidding" cards with countdown, GMP, subscription and both scores.
- Table with status tabs, segment (Mainboard by default), month and search filters. Every column
  sorts: click once (high→low, or A→Z), twice to flip, three times for the default order.
- Click a card or row: a drawer with Overview, GMP history, Subscription & listing, Company.
- Links: `?tab=listed`, `#<ipo-id>`, `?pane=gmp#<ipo-id>`.
- The Refresh button shows only on the local server. On GitHub Pages the data updates on the schedule.

## The two scores

Both are fixed rules. Each panel lists every rule that fired, with its points.

**Listing gain** (if sold on listing day) — starts at 50.

| Rule | Points |
|---|---|
| GMP % of issue price: ≥40 / ≥25 / ≥15 / ≥8 / >3 / >0 / ≤0 | +35 / +25 / +15 / +5 / −5 / −15 / −30 |
| GMP now under 60% of its 7-day peak | −15 |
| GMP up 20%+ in 48 hours | +5 |
| The two GMP sources differ by 5+ points of issue price | −5 |
| Subscribed ≥50x / ≥10x | +15 / +8 |
| QIB subscribed ≥50x / ≥10x; QIB under 1x after close | +10 / +5; −10 |
| Closed under 3x, or under 2x on the last day | −15 / −10 |
| SME | −10 |

≥70 **Strong** · 55–69 **Fair** · under 55 **Weak** · no GMP yet → **Wait**.

**Long term** (hold 3+ years) — starts at 40, because companies list when their numbers look
best and the seller sets the price.

| Rule | Points |
|---|---|
| Profit in the last full year / loss | +10 / −20 |
| Profit grew every year / profit fell | +10 / −10 |
| Profit more than doubled in the last year (may not last) | −5 |
| PAT margin under 3% | −5 |
| Revenue growth a year ≥20% / ≥10% / below 0 | +10 / +5 / −10 |
| ROE ≥20% / ≥15% / under 10% | +10 / +5 / −10 |
| Debt/equity ≤0.5 / >1.5 (not scored for lenders) | +5 / −10 |
| P/E ≤0.8× peer median / >1.5× | +10 / −10 |
| OFS ≥75% / ≥50% of issue; fresh issue only | −10 / −5; +5 |
| SME | −15 |

≥75 **Strong** · 50–74 **Fair** · under 50 **Weak**.

Growth is measured on full financial years (the "31 MAR" columns) only. A part-year column,
such as "30 JUN", is shown but not scored.

## Files

| Path | What |
|---|---|
| `server.mjs` | Local server: page, API (`/api/list.json`, `/api/ipo/<id>.json`, `POST /api/refresh`) and the timer |
| `scripts/build-site.mjs` | The static copy for GitHub Pages: the same API as files |
| `lib/api.mjs` | The two API payloads, shared by the server and the build |
| `lib/fetcher.mjs` | One fetch run: sources → merge → snapshot |
| `lib/parse.mjs` | One parser per source |
| `lib/chrome.mjs` | Headless Chrome, for pages built by JavaScript |
| `lib/match.mjs` | Matches names across sources; `IPOWATCH_ALIASES` for brand names (OYO → Oravel Stays) |
| `lib/score.mjs` | The two scores |

When a source changes its layout, the run still finishes but fields come back empty, and the
banner on the page names the failing source. Fix the parser in `lib/parse.mjs` and its test.
