import assert from 'node:assert/strict';
import { test } from 'node:test';
import { slugVariants } from '../lib/fetcher.mjs';
import { bestMatch, similarity } from '../lib/match.mjs';

test('same company, different spelling', () => {
  assert.equal(similarity('Mehta Hitech', 'Mehta Hitech Industries Limited'), 1);
  assert.equal(similarity('Gujarat Victory Forging', 'Gujarat Victory Forgings'), 1);
  assert.equal(similarity('Tmc Transformers (India)', 'Tmc Transformers'), 1);
  assert.equal(similarity('Atomberg Technologies', 'Atomberg Technologies Limited'), 1);
});

test('different companies do not match', () => {
  assert.ok(similarity('Shree Balajee Tapes & Packaging', 'Shree Siddhivinayak Greentech Industries') < 0.75);
  assert.equal(similarity('Mehta', 'Mehta Hitech'), 0); // a single word must match exactly
  assert.equal(similarity('Veritas Finance', 'InCred Holdings'), 0);
});

test('bestMatch picks the best candidate above the bar', () => {
  const c = [{ name: 'Milestone Gears Limited' }, { name: 'Mehta Hitech Industries Limited' }];
  assert.equal(bestMatch('Mehta Hitech', c).name, 'Mehta Hitech Industries Limited');
  assert.equal(bestMatch('Lalbaba Engineering', c), null);
});

test('slug variants for a 404', () => {
  assert.deepEqual(slugVariants('sobo-films-holdings'), ['sobo-films-holdings', 'sobo-films', 'sobo-films-industries']);
  assert.deepEqual(slugVariants('mehta-hitech-industries'), ['mehta-hitech-industries', 'mehta-hitech']);
});

test('fetch rules: archive start, slugs, cache refresh', async () => {
  const { archiveFrom, slugify, due, enrich } = await import('../lib/fetcher.mjs');
  assert.equal(archiveFrom(new Date('2026-12-10T06:00:00Z')), '2026-11-01');
  assert.equal(archiveFrom(new Date('2027-01-05T06:00:00Z')), '2026-12-01');
  assert.equal(slugify('Foodlink F&B Holdings'), 'foodlink-fb-holdings');
  const now = new Date('2026-12-10T06:00:00Z');
  const at = (h) => new Date(now - h * 36e5).toISOString();
  assert.equal(due(null, { status: 'open' }, now), true);
  assert.equal(due({ fetchedAt: at(2) }, { status: 'open' }, now), false);
  assert.equal(due({ fetchedAt: at(7) }, { status: 'open' }, now), true);
  assert.equal(due({ fetchedAt: at(48), final: true }, { status: 'listed' }, now), false); // listed + final: never again
  assert.equal(due({ fetchedAt: at(2) }, { status: 'listed' }, now), true); // listed, not yet final
  assert.equal(due({ fetchedAt: at(2), error: 'x' }, { status: 'open' }, now), false); // errors wait a day

  // An archive IPO gets its listing price from chittorgarh and its last GMP from ipowatch.
  const x = enrich(
    { status: 'listed', priceHigh: 136, listing: '2026-11-27', gmp: null, listingPrice: null, listingGainPct: null },
    {
      cg: { data: { lot: 110, subscription: { qib: 4.95, retail: 0.48, total: 1.52 }, listingDay: { nse: { open: 134, close: 132.5 } } } },
      gmpPage: { points: [{ t: '2026-11-20T05:00:00.000Z', gmp: 9 }, { t: '2026-11-26T05:00:00.000Z', gmp: 1 }, { t: '2026-11-28T05:00:00.000Z', gmp: 0 }] },
    },
    now,
  );
  assert.deepEqual(
    [x.lot, x.sub, x.listingPrice, x.listingGainPct, x.listingClose, x.gmp, x.gmpPct, x.gmpHigh],
    [110, 1.52, 134, -1.47, 132.5, 1, 0.74, 9],
  );
});
