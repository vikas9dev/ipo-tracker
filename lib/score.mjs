// Two rule-based scores per IPO. Every point added or taken away comes with a
// reason line, so the verdict can be checked by hand. These are rules of thumb,
// not advice: GMP is unofficial and can be moved by a few traders.

import { num } from './html.mjs';

const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));
const pctFmt = (n) => `${n > 0 ? '+' : ''}${Math.round(n * 10) / 10}%`;

// Lenders: high debt is their business model, so debt/equity is not scored.
const FINANCIAL = /financ|microfin|bank|capital|credit|fincorp|fintech|lending|insurance|nbfc|holdings|housing/i;

function verdictOf(score, levels) {
  for (const [min, label, tone] of levels) if (score >= min) return { label, tone };
  const [, label, tone] = levels[levels.length - 1];
  return { label, tone };
}

// ---------------------------------------------------------------------------
// Listing gain — "apply, then sell on listing day?"
// ---------------------------------------------------------------------------

/** History points (oldest first) → trend facts used by the listing score. */
export function gmpTrend(history, nowMs = Date.now()) {
  const pts = (history || []).filter((h) => h.gmp != null);
  if (!pts.length) return null;
  const last = pts[pts.length - 1];
  const week = pts.filter((h) => nowMs - Date.parse(h.t) <= 7 * 864e5);
  const peak = Math.max(...week.map((h) => h.gmp), last.gmp);
  const before = [...pts].reverse().find((h) => nowMs - Date.parse(h.t) >= 48 * 36e5);
  return { last: last.gmp, peak, twoDaysAgo: before ? before.gmp : null, points: pts.length };
}

export function listingScore(ipo, { history = [], iwHistory = [], details = null, nowMs = Date.now() } = {}) {
  const reasons = [];
  const add = (impact, textLine) => reasons.push({ impact, text: textLine });

  if (ipo.status === 'listed') {
    return { score: null, verdict: { label: 'Listed', tone: 'muted' }, reasons: [], ...applyMath(ipo, details) };
  }
  const g = ipo.gmpPct;
  if (g == null) {
    add(0, 'No GMP quoted yet. Check again closer to the open date.');
    return { score: null, verdict: { label: 'Wait', tone: 'muted' }, reasons };
  }

  let s = 50;
  if (g >= 40) (s += 35), add(35, `GMP ${pctFmt(g)} of issue price: very strong demand.`);
  else if (g >= 25) (s += 25), add(25, `GMP ${pctFmt(g)}: strong.`);
  else if (g >= 15) (s += 15), add(15, `GMP ${pctFmt(g)}: good.`);
  else if (g >= 8) (s += 5), add(5, `GMP ${pctFmt(g)}: moderate. Small gain after the 1–2 day wait.`);
  else if (g > 3) (s -= 5), add(-5, `GMP ${pctFmt(g)}: weak. One bad market day can wipe it out.`);
  else if (g > 0) (s -= 15), add(-15, `GMP ${pctFmt(g)}: almost flat. Risk of listing below the issue price.`);
  else (s -= 30), add(-30, `GMP ${pctFmt(g)}: the grey market expects no gain or a loss.`);

  // Our own snapshots first; the source's day-by-day history until we have two of our own.
  const own = (history || []).filter((h) => h.gmp != null);
  const trend = gmpTrend(own.length >= 2 ? own : iwHistory, nowMs);
  if (trend && trend.peak > 0 && trend.last < trend.peak * 0.6) {
    s -= 15;
    add(-15, `GMP fell from ₹${trend.peak} to ₹${trend.last} in the last 7 days.`);
  } else if (trend && trend.twoDaysAgo != null && trend.twoDaysAgo > 0 && trend.last >= trend.twoDaysAgo * 1.2) {
    s += 5;
    add(5, `GMP is rising: ₹${trend.twoDaysAgo} two days ago → ₹${trend.last} now.`);
  } else if (ipo.gmpHigh != null && ipo.gmpHigh > 0 && ipo.gmp != null && ipo.gmp < ipo.gmpHigh * 0.5) {
    s -= 10;
    add(-10, `GMP is ₹${ipo.gmp}, under half its high of ₹${ipo.gmpHigh}.`);
  }

  if (ipo.iwGmp != null && ipo.gmp != null && ipo.priceHigh) {
    const gap = (Math.abs(ipo.iwGmp - ipo.gmp) / ipo.priceHigh) * 100;
    if (gap >= 5) {
      s -= 5;
      add(-5, `The two GMP sources disagree (₹${ipo.gmp} vs ₹${ipo.iwGmp}). Trust the number less.`);
    }
  }

  const sub = ipo.subNse ?? ipo.sub;
  if (sub != null && (ipo.status === 'open' || ipo.status === 'closed' || ipo.status === 'allotted')) {
    if (sub >= 50) (s += 15), add(15, `Subscribed ${sub}x: very high demand.`);
    else if (sub >= 10) (s += 8), add(8, `Subscribed ${sub}x: good demand.`);
    else if (ipo.status !== 'open' && sub < 3) (s -= 15), add(-15, `Closed at only ${sub}x subscription: weak demand.`);
    else if (ipo.closingToday && sub < 2) (s -= 10), add(-10, `Only ${sub}x subscribed on the last day.`);
  }

  // QIB = banks, mutual funds, insurers. They do their own research, so their demand counts most.
  const qib = ipo.subCat?.qib;
  if (qib != null && ipo.status !== 'upcoming') {
    if (qib >= 50) (s += 10), add(10, `Institutions (QIB) subscribed ${qib}x: big funds want it.`);
    else if (qib >= 10) (s += 5), add(5, `Institutions (QIB) subscribed ${qib}x.`);
    else if (ipo.status !== 'open' && qib < 1) (s -= 10), add(-10, `Institutions (QIB) did not fill their part (${qib}x).`);
  }

  if (ipo.segment === 'sme') {
    s -= 10;
    add(-10, 'SME IPO: GMP is easy to move, trading is thin, and the minimum bet is large.');
  }

  if (ipo.status === 'closed' || ipo.status === 'allotted') add(0, 'Bidding is closed. The score is for reference only.');

  const score = clamp(s);
  const verdict = verdictOf(score, [
    [70, 'Apply', 'good'],
    [55, 'Maybe', 'warn'],
    [0, 'Avoid', 'bad'],
  ]);
  return { score, verdict, reasons, ...applyMath(ipo, details) };
}

/** Money for one minimum application, profit at today's GMP, rough allotment chance. */
export function applyMath(ipo, details) {
  const first = details?.applications?.[0];
  const shares = first?.shares || ipo.lot || null;
  const minInvest = first?.amount || (shares && ipo.priceHigh ? shares * ipo.priceHigh : null);
  const profitAtGmp = shares && ipo.gmp != null ? Math.round(shares * ipo.gmp) : null;
  // Retail allotment is a lottery among applicants, so 1 ÷ retail subscription is a fair guess.
  // Without the retail figure, total subscription is a rougher stand-in.
  const retail = ipo.subCat?.retail;
  const sub = retail ?? ipo.subNse ?? ipo.sub;
  const allotChancePct = sub != null && sub > 1 ? Math.round((100 / sub) * 10) / 10 : sub != null ? 100 : null;
  return { minShares: shares, minInvest, profitAtGmp, allotChancePct, allotBasis: retail != null ? 'retail' : sub != null ? 'total' : null };
}

// ---------------------------------------------------------------------------
// Long term — "would I keep this stock for 3+ years?"
// ---------------------------------------------------------------------------

function row(fin, re) {
  if (!fin) return null;
  const k = Object.keys(fin.rows).find((x) => re.test(x));
  return k ? fin.rows[k] : null;
}

/** Full financial years only (the "31 MAR" columns), newest first. */
function fyValues(fin, values) {
  if (!fin || !values) return [];
  return fin.periods.map((p, i) => ({ p, v: values[i] })).filter((x) => /31\s*MAR/i.test(x.p) && x.v != null);
}

const kpi = (k, re) => {
  const key = Object.keys(k || {}).find((x) => re.test(x));
  return key ? num(k[key]) : null;
};

export function longTermScore(ipo, details) {
  const reasons = [];
  const add = (impact, textLine) => reasons.push({ impact, text: textLine });
  if (!details || !details.financials) {
    add(0, 'No financial data found for this IPO yet.');
    return { score: null, verdict: { label: 'No data', tone: 'muted' }, reasons };
  }
  // Start below the middle: companies list when their numbers look best, and the
  // seller (who knows the business best) sets the price.
  let s = 40;
  add(0, 'Starts at 40, not 50: sellers choose when to list and set the price.');
  const fin = details.financials;
  const rev = fyValues(fin, row(fin, /Total Income|Revenue/i));
  const pat = fyValues(fin, row(fin, /Profit After Tax|^PAT/i));

  if (pat.length) {
    const latest = pat[0];
    if (latest.v > 0) (s += 10), add(10, `Profitable: PAT ₹${latest.v} Cr in FY to ${latest.p}.`);
    else (s -= 20), add(-20, `Loss-making: PAT ₹${latest.v} Cr in FY to ${latest.p}.`);
    if (pat.length >= 2) {
      const prev = pat[1];
      if (pat.every((x) => x.v > 0) && pat.every((x, i) => i === 0 || pat[i - 1].v >= x.v)) (s += 10), add(10, 'Profit has grown every year.');
      else if (latest.v < prev.v) (s -= 10), add(-10, `Profit fell: ₹${prev.v} Cr → ₹${latest.v} Cr.`);
      // Companies often look their best in the year just before an IPO.
      if (prev.v > 0 && latest.v > prev.v * 2) {
        s -= 5;
        add(-5, `Profit more than doubled in the last year (₹${prev.v} → ₹${latest.v} Cr). Check that it can last.`);
      }
    }
  }

  const margin = kpi(details.kpis, /PAT Margin/i);
  if (margin != null && margin > 0 && margin < 3) (s -= 5), add(-5, `Thin profit margin: ${margin}%. Small cost changes can wipe out profit.`);

  if (rev.length >= 2 && rev[rev.length - 1].v > 0 && rev[0].v > 0) {
    const yrs = rev.length - 1;
    const cagr = (Math.pow(rev[0].v / rev[rev.length - 1].v, 1 / yrs) - 1) * 100;
    if (cagr >= 20) (s += 10), add(10, `Revenue grew ${pctFmt(cagr)} a year over ${yrs} years.`);
    else if (cagr >= 10) (s += 5), add(5, `Revenue grew ${pctFmt(cagr)} a year over ${yrs} years.`);
    else if (cagr < 0) (s -= 10), add(-10, `Revenue shrank ${pctFmt(cagr)} a year over ${yrs} years.`);
    else add(0, `Revenue grew only ${pctFmt(cagr)} a year.`);
  }

  const roe = kpi(details.kpis, /^ROE|RoNW/i);
  if (roe != null) {
    if (roe >= 20) (s += 10), add(10, `Return on equity ${roe}%: high.`);
    else if (roe >= 15) (s += 5), add(5, `Return on equity ${roe}%: decent.`);
    else if (roe < 10) (s -= 10), add(-10, `Return on equity ${roe}%: low.`);
  }

  const de = kpi(details.kpis, /Debt\s*\/\s*Equity/i);
  if (FINANCIAL.test(ipo.name)) add(0, 'Lender or finance company: debt/equity is not scored.');
  else if (de != null) {
    if (de <= 0.5) (s += 5), add(5, `Low debt: debt/equity ${de}.`);
    else if (de > 1.5) (s -= 10), add(-10, `High debt: debt/equity ${de}.`);
  }

  let pe = kpi(details.kpis, /P\/E/i);
  const eps = kpi(details.kpis, /EPS|Earning Per Share/i);
  if (pe == null && eps && ipo.priceHigh) pe = Math.round((ipo.priceHigh / eps) * 100) / 100;
  const peerPe = (details.peers || []).map((p) => p.pe).filter((x) => x != null && x > 0).sort((a, b) => a - b);
  if (pe != null && pe <= 0) add(0, 'P/E is not meaningful: the company makes a loss.');
  else if (pe != null && peerPe.length) {
    const mid = Math.floor(peerPe.length / 2);
    const median = Math.round((peerPe.length % 2 ? peerPe[mid] : (peerPe[mid - 1] + peerPe[mid]) / 2) * 100) / 100;
    const ratio = pe / median;
    if (ratio <= 0.8) (s += 10), add(10, `Priced cheaper than listed peers: P/E ${pe} vs peer median ${median}.`);
    else if (ratio > 1.5) (s -= 10), add(-10, `Priced much higher than peers: P/E ${pe} vs peer median ${median}.`);
    else add(0, `Priced close to peers: P/E ${pe} vs peer median ${median}.`);
  } else if (pe != null) add(0, `P/E ${pe}. No listed peers to compare with.`);

  const sum = details.summary || {};
  if (sum.issueSizeCr && sum.ofsCr != null) {
    const ofs = sum.ofsCr / sum.issueSizeCr;
    if (ofs >= 0.75) (s -= 10), add(-10, `${Math.round(ofs * 100)}% of the issue is OFS: most money goes to selling shareholders, not the company.`);
    else if (ofs >= 0.5) (s -= 5), add(-5, `${Math.round(ofs * 100)}% of the issue is OFS (existing holders selling).`);
    else if (ofs === 0) (s += 5), add(5, 'Fresh issue only: all money goes into the company.');
  }

  // The source writes 0 when it has no figure, so 0 is treated as unknown.
  const post = details.shareholding?.postPromoterPct;
  if (post) add(0, `Promoters will hold ${post}% after the IPO.`);

  if (ipo.segment === 'sme') {
    s -= 15;
    add(-15, 'SME company: small and less audited, and few buyers if you want to sell later.');
  }

  const score = clamp(s);
  const verdict = verdictOf(score, [
    [75, 'Hold-worthy', 'good'],
    [50, 'Neutral', 'warn'],
    [0, 'Avoid', 'bad'],
  ]);
  return { score, verdict, reasons };
}
