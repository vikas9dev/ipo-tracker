import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyMath, gmpTrend, listingScore, longTermScore } from '../lib/score.mjs';

const NOW = Date.parse('2026-12-10T06:00:00Z');
const base = { name: 'Test Co', segment: 'mainboard', status: 'open', priceHigh: 100, lot: 150, gmp: 30, gmpPct: 30, sub: 60 };

test('strong GMP and subscription → Apply', () => {
  const r = listingScore(base, { nowMs: NOW });
  assert.equal(r.verdict.label, 'Apply');
  assert.ok(r.reasons.length >= 2);
});

test('no GMP → Wait, listed → Listed', () => {
  assert.equal(listingScore({ ...base, gmp: null, gmpPct: null }).verdict.label, 'Wait');
  assert.equal(listingScore({ ...base, status: 'listed' }).verdict.label, 'Listed');
});

test('flat GMP → Avoid; SME is marked down', () => {
  assert.equal(listingScore({ ...base, gmp: 1, gmpPct: 1, sub: 2 }, { nowMs: NOW }).verdict.label, 'Avoid');
  const main = listingScore(base, { nowMs: NOW }).score;
  const sme = listingScore({ ...base, segment: 'sme' }, { nowMs: NOW }).score;
  assert.equal(main - sme, 10);
});

test('GMP falling from its peak costs points', () => {
  const history = [
    { t: '2026-12-08T06:00:00Z', gmp: 60 },
    { t: '2026-12-10T05:00:00Z', gmp: 30 },
  ];
  const r = listingScore(base, { history, nowMs: NOW });
  assert.ok(r.reasons.some((x) => x.impact === -15 && /fell/.test(x.text)));
  assert.deepEqual(gmpTrend(history, NOW), { last: 30, peak: 60, twoDaysAgo: 60, points: 2 });
});

test('the two GMP sources disagreeing is flagged', () => {
  const r = listingScore({ ...base, iwGmp: 20 }, { nowMs: NOW });
  assert.ok(r.reasons.some((x) => /disagree/.test(x.text)));
});

test('applyMath uses the min application from the detail page when present', () => {
  const m = applyMath(base, { applications: [{ shares: 300, amount: 30000 }] });
  assert.deepEqual(m, { minShares: 300, minInvest: 30000, profitAtGmp: 9000, allotChancePct: 1.7, allotBasis: 'total' });
  // With the retail figure, the chance uses it instead of the total.
  assert.deepEqual(applyMath({ ...base, subCat: { retail: 4 } }, null).allotChancePct, 25);
  assert.equal(applyMath({ ...base, sub: 0.5 }, null).allotChancePct, 100);
});

const det = (over = {}) => ({
  financials: {
    periods: ['30 JUN 2026', '31 MAR 2026', '31 MAR 2025', '31 MAR 2024'],
    rows: { 'Total Income': [50, 200, 160, 120], 'Profit After Tax': [5, 30, 25, 20] },
  },
  kpis: { ROE: '22%', 'Debt/Equity Ratio': '0.3', 'Price/Earning P/E Ratio': '20x' },
  peers: [{ pe: 30 }, { pe: 35 }, { pe: 40 }],
  summary: { issueSizeCr: 100, freshCr: 100, ofsCr: 0 },
  ...over,
});

test('long term: steady grower priced under peers → Hold-worthy', () => {
  const r = longTermScore(base, det());
  assert.equal(r.verdict.label, 'Hold-worthy');
  // The partial quarter (30 JUN) is ignored: growth is measured on full years only.
  assert.ok(r.reasons.some((x) => /Revenue grew \+29\.1% a year over 2 years/.test(x.text)));
});

test('long term: loss-maker, mostly OFS → Avoid', () => {
  const d = det({
    financials: { periods: ['31 MAR 2026', '31 MAR 2025'], rows: { 'Total Income': [100, 90], 'Profit After Tax': [-10, -5] } },
    kpis: {},
    summary: { issueSizeCr: 100, freshCr: 10, ofsCr: 90 },
  });
  assert.equal(longTermScore(base, d).verdict.label, 'Avoid');
});

test('long term: SME, sudden profit jump and thin margin all cost points', () => {
  const d = det({
    financials: { periods: ['31 MAR 2026', '31 MAR 2025'], rows: { 'Total Income': [1000, 700], 'Profit After Tax': [16, 7] } },
    kpis: { 'PAT Margin': '1.4%' },
  });
  const r = longTermScore({ ...base, segment: 'sme' }, d);
  assert.ok(r.reasons.some((x) => x.impact === -15 && /SME/.test(x.text)));
  assert.ok(r.reasons.some((x) => x.impact === -5 && /doubled/.test(x.text)));
  assert.ok(r.reasons.some((x) => x.impact === -5 && /margin/.test(x.text)));
});

test('long term: lenders skip debt/equity; zero promoter holding is not shown', () => {
  const r = longTermScore({ ...base, name: 'Veritas Finance' }, det({ kpis: { 'Debt/Equity Ratio': '4' }, shareholding: { postPromoterPct: 0 } }));
  assert.ok(r.reasons.some((x) => /not scored/.test(x.text)));
  assert.ok(!r.reasons.some((x) => /Promoters will hold/.test(x.text)));
});

test('long term: no financials → No data', () => {
  assert.equal(longTermScore(base, null).verdict.label, 'No data');
});
