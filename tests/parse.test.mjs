import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeCfEmail } from '../lib/html.mjs';
import { collectIpowatchLinks, parseDate, parseInvestorgain, parseIpowatchDetail, parseIpowatchGmp, parseNseCurrent } from '../lib/parse.mjs';

const NOW = new Date('2026-12-10T06:00:00Z');

// Hand-made rows with the same structure as the investorgain live GMP table.
const igRow = (name, badges, gmpHtml, extra = {}) => `
<tr><td data-label="Name"><div><a href="/gmp/${extra.slug}/${extra.id}/" title="${name}">${name}</a> ${badges}</div></td>
<td data-label="GMP"><div>&#8377;${gmpHtml}</div></td>
<td data-label="&amp;#128293;Rating"><span>${extra.fire || '&#128293;'}</span></td>
<td data-label="Sub"><div>${extra.sub || '-'}</div></td>
<td data-label="Price (₹)"><div>${extra.price || ''}</div></td>
<td data-label="IPO Size"><div>&#8377;967.00 Cr</div></td>
<td data-label="Lot"><div>${extra.lot || ''}</div></td>
<td data-label="Open"><div>10-Dec<br><small><b>GMP: 74</b></small></div></td>
<td data-label="Close"><div>14-Dec</div></td>
<td data-label="BoA Dt"><div>15-Dec</div></td>
<td data-label="Listing"><div>17-Dec</div></td>
<td data-label="Updated-On"><small><b>10-Dec 11:37</b></small></td>
<td data-label="Anchor"><span>✅</span></td></tr>`;

const IG = `<table>
<tr><th>Name</th></tr>
${igRow('Lalbaba Engineering', '<span class="badge rounded-pill bg-secondary">IPO</span><span class="badge rounded-pill bg-success">O</span>', '<b>74</b> (17.54%)<br><small><b>29 ↓ / 74 ↑</b></small>', { slug: 'lalbaba-engineering-ipo', id: 1929, sub: '0.11x', price: '422', lot: '35', fire: '&#128293;&#128293;&#128293;' })}
${igRow('Alps Digital Devices', '<span class="badge rounded-pill bg-secondary">NSE SME</span><span class="badge rounded-pill bg-warning">U</span>', '<b>--</b> (0.00%)<br><small><b>0 ↓ / 0 ↑</b></small>', { slug: 'alps-digital-devices-ipo', id: 2514, price: '118', lot: '1,200' })}
${igRow('Mehta Hitech', '<span class="badge rounded-pill bg-secondary">IPO</span><span class="badge">CT</span>', '<b>24</b> (10.00%)<br><small><b>23 ↓ / 30 ↑</b></small>', { slug: 'mehta-hitech-ipo', id: 2086, sub: '14.93x', price: '240', lot: '60' })}
${igRow('Encube Ethicals', `<span class="badge rounded-pill bg-secondary">IPO</span><span class='text-success d-inline ms-2'><small><b><a href="/cdn-cgi/l/email-protection" class="__cf_email__" data-cfemail="531f136a67667d6363">[email&#160;protected]</a> (43.84%)</b></small></span>`, '<b>213</b> (32.42%)<br><small><b>166 ↓ / 239 ↑</b></small>', { slug: 'encube-ethicals-ipo', id: 2365, sub: '85.96x', price: '657', lot: '22' })}
</table>`;

test('parseDate infers the year and accepts several formats', () => {
  assert.equal(parseDate('15-Dec', NOW), '2026-12-15');
  assert.equal(parseDate('3-Jan', NOW), '2027-01-03');
  assert.equal(parseDate('08-Dec-2026'), '2026-12-08');
  assert.equal(parseDate('31 MAR 2026'), '2026-03-31');
  assert.equal(parseDate(''), null);
});

test('decodeCfEmail reverses the Cloudflare obfuscation', () => {
  assert.equal(decodeCfEmail('531f136a67667d6363'), 'L@945.00');
});

test('investorgain: open mainboard row', () => {
  const [r] = parseInvestorgain(IG, NOW);
  assert.equal(r.id, 'lalbaba-engineering');
  assert.equal(r.igId, 1929);
  assert.equal(r.segment, 'mainboard');
  assert.equal(r.status, 'open');
  assert.equal(r.gmp, 74);
  assert.equal(r.gmpPct, 17.54);
  assert.deepEqual([r.gmpLow, r.gmpHigh], [29, 74]);
  assert.equal(r.sub, 0.11);
  assert.equal(r.priceHigh, 422);
  assert.equal(r.lot, 35);
  assert.equal(r.sizeCr, 967);
  assert.equal(r.open, '2026-12-10');
  assert.equal(r.gmpAtOpen, 74);
  assert.equal(r.rating, 3);
  assert.equal(r.anchor, true);
});

test('investorgain: SME with no GMP yet has null GMP and null range', () => {
  const r = parseInvestorgain(IG, NOW)[1];
  assert.equal(r.segment, 'sme');
  assert.equal(r.exchange, 'NSE SME');
  assert.equal(r.status, 'upcoming');
  assert.equal(r.gmp, null);
  assert.equal(r.gmpPct, null);
  assert.equal(r.gmpLow, null);
  assert.equal(r.lot, 1200);
});

test('investorgain: CT badge means open and closing today', () => {
  const r = parseInvestorgain(IG, NOW)[2];
  assert.equal(r.status, 'open');
  assert.equal(r.closingToday, true);
});

test('investorgain: listed row reads the listing price and gain', () => {
  const r = parseInvestorgain(IG, NOW)[3];
  assert.equal(r.status, 'listed');
  assert.equal(r.listingPrice, 945);
  assert.equal(r.listingGainPct, 43.84);
});

test('ipowatch GMP list and links', () => {
  const html = `<table><tr><th>IPO NAME</th></tr>
    <tr><td><a href="/mehta-hitech-industries-ipo-details/">Mehta Hitech</a></td><td>+₹24</td><td>↑</td><td>₹225 - ₹240</td><td>+10%</td><td>8 Dec - 10 Dec</td><td>Mainboard</td><td>Open</td><td>10 Dec 2026</td></tr>
    <tr><td><a href="/x-y-ipo-details/">X Y</a></td><td>-₹2</td><td>↓</td><td>₹50</td><td>-4%</td><td></td><td>NSE Emerge</td><td>Closed</td><td></td></tr></table>
    <a href="https://ipowatch.in/oravel-stays-ipo-details/">Oravel Stays (Oyo) IPO</a>
    <a href="/aditya-creative-ornaments-ipo-details/">Aditya Creative Ornaments Open</a>`;
  const g = parseIpowatchGmp(html);
  assert.deepEqual(g.map((x) => [x.slug, x.gmp, x.gmpPct]), [['mehta-hitech-industries', 24, 10], ['x-y', -2, -4]]);
  const links = collectIpowatchLinks(html);
  assert.ok(links.some((l) => l.slug === 'oravel-stays' && l.name === 'Oravel Stays (Oyo)'));
  assert.ok(links.some((l) => l.name === 'Aditya Creative Ornaments'));
});

test('ipowatch detail: facts, financials, KPIs, peers, anchors, shareholding', () => {
  const html = `
    <p>GMP ₹24 Subscription 13.62x ₹1,474.86 Cr</p>
    <table><tr><td>IPO Date</td><td>08 Dec 2026 to 10 Dec 2026</td></tr><tr><td>Price Band</td><td>₹225.00 - ₹240.00</td></tr>
      <tr><td>Lot Size</td><td>60 Shares</td></tr><tr><td>Total Issue Size</td><td>Approx 153.50 Cr63,96,000 Equity</td></tr>
      <tr><td>Fresh Issue</td><td>Approx 153.50 Cr</td></tr><tr><td>Offer for Sale</td><td>Approx 0.00 Cr0 Equity Shares</td></tr></table>
    <table><tr><th>Application</th><th>Lots</th><th>Shares</th><th>Amount</th></tr><tr><td>Retail (Min)</td><td>1</td><td>60</td><td>₹14,400</td></tr></table>
    <table><tr><td>Period Ended</td><td>30 JUN 2026</td><td>31 MAR 2026</td><td>31 MAR 2025</td></tr>
      <tr><td>Total Income</td><td>87.53</td><td>330.27</td><td>257.52</td></tr><tr><td>Profit After Tax</td><td>4.32</td><td>11.98</td><td>-18.53</td></tr></table>
    <table><tr><td>KPI</td><td>31 Mar 2026</td></tr><tr><td>ROE</td><td>21.71%</td></tr><tr><td>Debt/Equity Ratio</td><td>0.62</td></tr></table>
    <table><tr><td>Company Name</td><td>EPS (₹)</td><td>P/E (x)</td><td>NAV</td><td>RoNW</td><td>Income</td></tr><tr><td>Jyoti CNC</td><td>14.78</td><td>70.36</td><td>88</td><td>16.79</td><td>2,093.13</td></tr></table>
    <table><tr><th>Investor</th><th>Shares</th><th>Allocation</th></tr><tr><td>A Fund</td><td>1</td><td>₹9.17 Cr</td></tr><tr><td>B Fund</td><td>1</td><td>₹6.00 Cr</td></tr></table>
    <table><tr><td>Particular</td><td>Pre IPO</td><td>Post IPO</td></tr><tr><td>Promoter and Promoter Group</td><td>95.16%</td><td>69.85%</td></tr></table>`;
  const d = parseIpowatchDetail(html, NOW);
  assert.equal(d.summary.open, '2026-12-08');
  assert.equal(d.summary.close, '2026-12-10');
  assert.deepEqual([d.summary.priceLow, d.summary.priceHigh, d.summary.lot], [225, 240, 60]);
  assert.deepEqual([d.summary.issueSizeCr, d.summary.freshCr, d.summary.ofsCr], [153.5, 153.5, 0]);
  assert.equal(d.summary.subscriptionX, 13.62);
  assert.equal(d.applications[0].amount, 14400);
  assert.deepEqual(d.financials.rows['Profit After Tax'], [4.32, 11.98, -18.53]);
  assert.equal(d.kpis.ROE, '21.71%');
  assert.equal(d.peers[0].pe, 70.36);
  assert.deepEqual([d.anchors.count, d.anchors.totalCr], [2, 15.17]);
  assert.equal(d.shareholding.postPromoterPct, 69.85);
});

test('NSE current issues', () => {
  const [r] = parseNseCurrent([{ companyName: 'Mehta Hitech Industries Limited', symbol: 'MEHTAHITEC', issueStartDate: '08-Dec-2026', issueEndDate: '10-Dec-2026', noOfTime: '15.42528582823717', issueType: 'Fresh Issue' }]);
  assert.deepEqual([r.symbol, r.open, r.close, r.sub], ['MEHTAHITEC', '2026-12-08', '2026-12-10', 15.43]);
  assert.deepEqual(parseNseCurrent({ error: 1 }), []);
});

test('ipowatch GMP history page: IST times, signs, oldest first', async () => {
  const { parseIpowatchGmpHistory, istToIso } = await import('../lib/parse.mjs');
  assert.equal(istToIso('10-Dec-2026 07:37 AM'), '2026-12-10T02:07:00.000Z');
  assert.equal(istToIso('09-Dec-2026 12:05 PM'), '2026-12-09T06:35:00.000Z');
  assert.equal(istToIso('09-Dec-2026 12:05 AM'), '2026-12-08T18:35:00.000Z');
  const html = `<table><tr><th>Date &amp; Time</th><th>GMP *</th><th>% Change</th><th>Trend</th></tr>
    <tr><td>10-Dec-2026 07:37 AM</td><td>+₹24</td><td>+10%</td><td>↓</td></tr>
    <tr><td>08-Dec-2026 05:00 PM</td><td>-₹2</td><td>-1%</td><td>↓</td></tr></table>`;
  assert.deepEqual(parseIpowatchGmpHistory(html), [
    { t: '2026-12-08T11:30:00.000Z', gmp: -2 },
    { t: '2026-12-10T02:07:00.000Z', gmp: 24 },
  ]);
});

test('chittorgarh list and IPO page', async () => {
  const { parseChittorgarhList, parseChittorgarhIpo } = await import('../lib/parse.mjs');
  const list = `<table><tr><th>Company▲▼</th><th>Opening Date▲▼</th><th>Closing Date▲▼</th><th>Listing Date▲▼</th><th>Issue Price (Rs.)▲▼</th><th>Issue Amount (Rs.cr.)▲▼</th><th>Listing at▲▼</th></tr>
    <tr><td><a href="https://www.chittorgarh.com/ipo/mahanadi-coalfields-ipo/3247/">Mahanadi Coalfields Ltd.</a></td><td>19-Nov-2026</td><td>23-Nov-2026</td><td>27-Nov-2026</td><td>136.00</td><td>8,997.52</td><td>BSE, NSE</td></tr>
    <tr><td><a href="https://www.chittorgarh.com/ipo/lalbaba-engineering-ipo/3301/">Lalbaba Engineering Ltd. O</a></td><td>10-Dec-2026</td><td>14-Dec-2026</td><td></td><td>400.00 to 422.00</td><td>967</td><td>BSE, NSE</td></tr></table>`;
  const rows = parseChittorgarhList(list, 'mainboard');
  assert.deepEqual(rows.map((r) => [r.name, r.cgSlug, r.open, r.listing, r.priceHigh, r.sizeCr]), [
    ['Mahanadi Coalfields', 'mahanadi-coalfields', '2026-11-19', '2026-11-27', 136, 8997.52],
    ['Lalbaba Engineering', 'lalbaba-engineering', '2026-12-10', null, 422, 967],
  ]);
  const page = `<table><tr><td>Lot Size</td><td>110 Shares</td></tr></table>
    <table><tr><th>Price Details</th><th>BSE</th><th>NSE</th></tr><tr><td>Final Issue Price</td><td>₹136.00</td><td>₹136.00</td></tr>
      <tr><td>Open</td><td>₹133.15</td><td>₹134.00</td></tr><tr><td>Low</td><td>₹130.70</td><td>₹130.75</td></tr>
      <tr><td>High</td><td>₹137.85</td><td>₹137.89</td></tr><tr><td>Last Trade</td><td>₹132.60</td><td>₹132.50</td></tr></table>
    <table><tr><th>Category</th><th>Subscription (x)</th></tr><tr><td>QIB (Ex Anchor)</td><td>4.95</td></tr><tr><td>NII</td><td>0.66</td></tr>
      <tr><td>bNII (&gt; ₹10L)</td><td>0.62</td></tr><tr><td>Retail</td><td>0.48</td></tr><tr><td>Total</td><td>1.52</td></tr></table>
    <table><tr><th>Review By</th><th>Subscribe</th><th>May Apply</th><th>Neutral</th><th>Avoid</th></tr><tr><td>Brokers</td><td>10</td><td>2</td><td>2</td><td>0</td></tr></table>`;
  const d = parseChittorgarhIpo(page);
  assert.equal(d.lot, 110);
  assert.deepEqual(d.listingDay.nse, { issue: 136, open: 134, low: 130.75, high: 137.89, close: 132.5 });
  assert.deepEqual(d.subscription, { qib: 4.95, nii: 0.66, bnii: 0.62, retail: 0.48, total: 1.52 });
  assert.deepEqual(d.reviews, { subscribe: 10, mayApply: 2, neutral: 2, avoid: 0 });
});

// --- Layouts since 17 Dec 2026: GMP only in the page's embedded Next.js data ---------------

/** Wrap a payload the way a Next.js page embeds it. */
const flight = (payload) => `<script>self.__next_f.push([1,${JSON.stringify(payload)}])</script>`;

test('investorgain without a GMP column: GMP from the embedded GMP %', async () => {
  const { gmpFromPct } = await import('../lib/parse.mjs');
  const row = (name, id, price) => `<tr><td data-label="Name"><div><a href="/gmp/${name}-ipo/${id}/" title="${name}">${name}</a> <span class="badge rounded-pill bg-secondary">IPO</span><span class="badge rounded-pill bg-success">O</span></div></td>
    <td data-label="Price (₹)"><div>${price}</div></td><td data-label="Open"><div>18-Dec</div></td></tr>`;
  const rows = [
    { '~id': 2424, '~max_gmp1': '310', '~gmp_percent_calc': '57.51', Name: '<a href=\\"/gmp/a-ipo/2424/\\">A</a>' },
    { '~id': 2500, '~max_gmp1': '0', '~gmp_percent_calc': '0.00' },
    { '~id': 2501, '~max_gmp1': '8', '~gmp_percent_calc': '0.00' },
  ];
  const html = `<table>${row('anjali', 2424, '539')}${row('maharaja', 2500, '84')}${row('transline', 2501, '280')}</table>
    ${flight(`5:["$","div",null,{"rows":${JSON.stringify(rows)}}]`)}`;
  const [a, m, t] = parseInvestorgain(html, NOW);
  assert.deepEqual([a.gmp, a.gmpPct, a.gmpHigh, a.gmpLow], [310, 57.51, 310, null]);
  assert.deepEqual([m.gmp, m.gmpPct, m.gmpHigh], [null, null, null], 'both zero: not quoted yet');
  assert.deepEqual([t.gmp, t.gmpPct, t.gmpHigh], [0, 0, 8], 'quoted before, ₹0 today');
  assert.equal(gmpFromPct(0.77, 13), 0.1);
  assert.equal(gmpFromPct(4.58, 142), 6.5);
  assert.equal(gmpFromPct(5, null), null);
});

test('ipowatch GMP list from the embedded IPO list', () => {
  const ipos = [
    { slug: 'anjali-labtech-ipo-details', name: 'Anjali Labtech ', type: 'Mainboard', issueStatus: 'Open', premiumPct: 56.22, gmp: 303, gmpGL: 1, gmpDisplay: '₹303.00' },
    { slug: 'ndr-invit-trust-ipo-details', name: 'NDR InvIT Trust', type: 'Mainboard', issueStatus: 'Open', premiumPct: 0, gmp: 0, gmpGL: 1, gmpDisplay: '₹0.00' },
    { slug: 'maharaja-polyfab-ipo-details', name: 'Maharaja Polyfab', type: 'BSE SME', issueStatus: 'Upcoming', premiumPct: 0, gmp: 0, gmpGL: null, gmpDisplay: '—' },
  ];
  const html = `<table><tr><th>IPO NAME</th><th>PRICE BAND</th></tr><tr><td>Anjali Labtech</td><td>₹539</td></tr></table>
    ${flight(`7:["$","$L1",null,{"initialIpos":${JSON.stringify(ipos)},"x":[1]}]`)}`;
  assert.deepEqual(
    parseIpowatchGmp(html).map((x) => [x.name, x.slug, x.gmp, x.gmpPct, x.status]),
    [
      ['Anjali Labtech', 'anjali-labtech', 303, 56.22, 'Open'],
      ['NDR InvIT Trust', 'ndr-invit-trust', 0, 0, 'Open'],
      ['Maharaja Polyfab', 'maharaja-polyfab', null, null, 'Upcoming'],
    ],
  );
});

test('ipowatch GMP history from the embedded data: IST dates, oldest first', async () => {
  const { parseIpowatchGmpHistory } = await import('../lib/parse.mjs');
  const hist = [
    { gmp: 303, date: '2026-12-17T08:01:00', ipoPrice: 539 },
    { gmp: -2, date: '2026-12-16T17:20:00', ipoPrice: 539 },
  ];
  const html = flight(`9:{"detail":[{"a":"]"}],"gmpHistory":${JSON.stringify(hist)},"timeline":[]}`);
  assert.deepEqual(parseIpowatchGmpHistory(html), [
    { t: '2026-12-16T11:50:00.000Z', gmp: -2 },
    { t: '2026-12-17T02:31:00.000Z', gmp: 303 },
  ]);
  assert.deepEqual(parseIpowatchGmpHistory(flight('{"gmpHistory":[]}')), []);
});

test('gmpCheck: missing GMP everywhere is an error, not a quiet success', async () => {
  const { gmpCheck } = await import('../lib/fetcher.mjs');
  const none = gmpCheck([{ gmp: null }, { gmp: null }], [{ gmp: null }]);
  assert.equal(none.none, true);
  assert.deepEqual(Object.keys(none.errors).sort(), ['investorgain-gmp', 'ipowatch-gmp']);
  const igOnlyMissing = gmpCheck([{ gmp: 5, gmpFrom: 'ipowatch' }, { gmp: null }], [{ gmp: 5 }]);
  assert.equal(igOnlyMissing.none, false);
  assert.deepEqual(Object.keys(igOnlyMissing.errors), ['investorgain-gmp']);
  assert.deepEqual(gmpCheck([{ gmp: 1 }], []), { errors: {}, none: false });
  assert.deepEqual(gmpCheck([], []), { errors: {}, none: false });
});
