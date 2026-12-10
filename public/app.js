// IPO tracker front end. Plain JS, no build step.
// Every string from the sources goes through esc() before it reaches innerHTML.

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const inr = (n, d = 0) => (n == null ? '–' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: d }));
const signed = (n, suffix = '') => (n == null ? '–' : `${n > 0 ? '+' : ''}${inr(n, 2)}${suffix}`);
const cls = (n) => (n == null ? '' : n > 0 ? 'pos' : n < 0 ? 'neg' : '');
const round2 = (n) => Math.round(n * 100) / 100;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso) => {
  if (!iso) return '–';
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MON[m - 1]}`;
};
const monthName = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${MON[m - 1]} ${y}`;
};
const ago = (iso) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};
const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const TABS = [
  { key: 'open', label: 'Open now', test: (x) => x.status === 'open' },
  { key: 'upcoming', label: 'Upcoming', test: (x) => x.status === 'upcoming' || x.status === 'unknown' },
  { key: 'closed', label: 'Closed, not listed', test: (x) => x.status === 'closed' || x.status === 'allotted' },
  { key: 'listed', label: 'Listed', test: (x) => x.status === 'listed' },
  { key: 'all', label: 'All', test: () => true },
];
// Order used until a column header is clicked.
const DEFAULT_SORT = {
  open: (a, b) => (a.close || '').localeCompare(b.close || ''),
  upcoming: (a, b) => (a.open || '9').localeCompare(b.open || '9'),
  closed: (a, b) => (a.listing || '').localeCompare(b.listing || ''),
  listed: (a, b) => (b.listing || '').localeCompare(a.listing || ''),
  all: (a, b) => (b.open || '').localeCompare(a.open || ''),
};

const subOf = (x) => x.subNse ?? x.sub;
const gmpGap = (x) => (x.gmpPct != null && x.listingGainPct != null ? round2(x.listingGainPct - x.gmpPct) : null);

// ---------------------------------------------------------------------------
// Columns: label, how to sort, how to draw. Text columns sort A→Z first, numbers high→low.
// ---------------------------------------------------------------------------

const COLUMNS = [
  { key: 'name', label: 'IPO', type: 'text', value: (x) => x.name.toLowerCase(), cell: nameCell },
  { key: 'dates', label: 'Dates', type: 'text', value: (x) => x.open || '', cell: (x) => `${day(x.open)} – ${day(x.close)}<br><span class="small">Lists ${day(x.listing)}</span>` },
  { key: 'price', label: 'Price ₹', labelListed: 'Issue → Listed ₹', num: true, value: (x) => x.priceHigh, cell: priceCell },
  { key: 'minInvest', label: 'Min. apply ₹', num: true, value: (x) => x.minInvest, cell: (x) => inr(x.minInvest) },
  { key: 'gmp', label: 'GMP', num: true, value: (x) => x.gmpPct, cell: gmpCell },
  { key: 'vsActual', label: 'GMP vs actual', show: (t) => t === 'listed' || t === 'all', num: true, value: (x) => x.listingGainPct, cell: vsActualCell, title: 'Actual listing gain, and how far the last GMP was from it' },
  { key: 'profit', label: 'Profit / appl.', show: (t) => t !== 'listed', num: true, value: (x) => (x.status === 'listed' ? null : x.profitAtGmp), cell: (x) => (x.status === 'listed' || x.profitAtGmp == null ? '–' : `<span class="${cls(x.profitAtGmp)}">₹${inr(x.profitAtGmp)}</span>`) },
  { key: 'sub', label: 'Subscribed', num: true, value: subOf, cell: subCell },
  { key: 'listingScore', label: 'Listing gain', show: (t) => t !== 'listed', value: (x) => x.listingScore?.score, cell: (x) => verdict(x.listingScore?.verdict, x.listingScore?.score) },
  { key: 'longTerm', label: 'Long term', value: (x) => x.longTerm?.score, cell: (x) => verdict(x.longTerm?.verdict, x.longTerm?.score) },
];

// Mainboard by default: SME IPOs need ₹2 lakh+ per application and their GMP is easy to move.
const cols = () => COLUMNS.filter((c) => !c.show || c.show(state.tab));

const state = { data: null, tab: null, segment: 'mainboard', month: 'all', q: '', openId: null, sort: null, pane: new URLSearchParams(location.search).get('pane') || 'overview' };

// ---------------------------------------------------------------------------

async function load() {
  const res = await fetch('api/list.json');
  state.data = await res.json();
  if (!state.tab) {
    // First load. ?tab=listed picks the tab; /#mehta-hitech opens that IPO's drawer.
    const want = new URLSearchParams(location.search).get('tab');
    const linked = state.data.ipos.find((x) => x.id === decodeURIComponent(location.hash.slice(1)));
    if (linked) state.openId = linked.id;
    if (TABS.some((t) => t.key === want)) state.tab = want;
    else if (linked) state.tab = TABS.find((t) => t.key !== 'all' && t.test(linked)).key;
    else state.tab = state.data.ipos.some((x) => x.status === 'open') ? 'open' : 'upcoming';
  }
  renderHeader();
  renderMonths();
  renderAll();
  // First load only: a /#id link opens its drawer. Later reloads re-fill an open drawer in place.
  if (state.openId && $('#drawer').hidden) openDrawer(state.openId, { keepFocus: true });
  else if (state.openId) refreshDrawer();
}

async function refreshDrawer() {
  const res = await fetch(`api/ipo/${encodeURIComponent(state.openId)}.json`);
  if (res.ok && state.openId) {
    detailCache = await res.json();
    renderDrawer();
  }
}

function renderAll() {
  renderKpis();
  renderOpenCards();
  renderRows();
}

function renderHeader() {
  const d = state.data;
  $('#status-line').textContent = d.running
    ? 'Fetching new data…'
    : `Updated ${ago(d.fetchedAt)} · every ${d.refreshHours} h · ${d.ipos.length} IPOs`;
  // The static GitHub Pages copy is rebuilt on a schedule; only the local server can fetch on demand.
  $('#refresh').hidden = d.mode === 'static';
  $('#refresh').disabled = d.running;
  const errs = Object.entries(d.meta?.errors || {});
  if (d.meta && d.meta.ok === false) errs.unshift(['last run', `failed at ${when(d.meta.lastRun)}. Showing data from ${ago(d.fetchedAt)}.`]);
  const box = $('#errors');
  box.hidden = !errs.length;
  box.innerHTML = errs.map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(v)}</div>`).join('');
}

/** Month filter: every month an IPO opened in, newest first. */
function renderMonths() {
  const months = [...new Set(state.data.ipos.map((x) => (x.open || '').slice(0, 7)).filter(Boolean))].sort().reverse();
  if (state.month !== 'all' && !months.includes(state.month)) state.month = 'all';
  $('#month').innerHTML = `<option value="all">All months</option>${months.map((m) => `<option value="${m}"${m === state.month ? ' selected' : ''}>${monthName(m)}</option>`).join('')}`;
}

const segOk = (x) => state.segment === 'all' || x.segment === state.segment;
const monthOk = (x) => state.month === 'all' || (x.open || '').startsWith(state.month);
const filterOk = (x) => segOk(x) && monthOk(x);

function renderTabs() {
  $('#tabs').innerHTML = TABS.map((t) => {
    const n = state.data.ipos.filter((x) => t.test(x) && filterOk(x)).length;
    return `<button role="tab" data-tab="${t.key}" aria-selected="${t.key === state.tab}">${esc(t.label)}<span class="count">${n}</span></button>`;
  }).join('');
}

function sorter() {
  if (!state.sort) return DEFAULT_SORT[state.tab];
  const col = COLUMNS.find((c) => c.key === state.sort.key);
  const dir = state.sort.dir === 'asc' ? 1 : -1;
  return (a, b) => {
    const va = col.value(a);
    const vb = col.value(b);
    // Empty values always go last, whichever way the column is sorted.
    if (va == null || va === '') return vb == null || vb === '' ? 0 : 1;
    if (vb == null || vb === '') return -1;
    return (typeof va === 'string' ? va.localeCompare(vb) : va - vb) * dir;
  };
}

function visible() {
  const tab = TABS.find((t) => t.key === state.tab);
  const q = state.q.trim().toLowerCase();
  return state.data.ipos.filter((x) => tab.test(x) && filterOk(x) && (!q || x.name.toLowerCase().includes(q))).sort(sorter());
}

function renderHead() {
  $('#head').innerHTML = cols().map((c) => {
    const label = state.tab === 'listed' && c.labelListed ? c.labelListed : c.label;
    const active = state.sort?.key === c.key;
    const aria = active ? (state.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none';
    const arrow = active ? (state.sort.dir === 'asc' ? '▲' : '▼') : '↕';
    return `<th scope="col" class="${c.num ? 'num' : ''}" aria-sort="${aria}"${c.title ? ` title="${esc(c.title)}"` : ''}>
      <button type="button" class="sort" data-sort="${c.key}">${esc(label)} <span class="arrow${active ? ' on' : ''}" aria-hidden="true">${arrow}</span></button></th>`;
  }).join('');
}

function renderRows() {
  renderTabs();
  renderHead();
  const rows = visible();
  $('#empty').hidden = rows.length > 0;
  $('#rows').innerHTML = rows
    .map((x) => {
      const cells = cols().map((c) => {
        const label = state.tab === 'listed' && c.labelListed ? c.labelListed : c.label;
        return `<td data-label="${esc(label)}" class="${c.num ? 'num' : ''}">${c.cell(x)}</td>`;
      }).join('');
      return `<tr class="row${state.openId === x.id ? ' active' : ''}" tabindex="0" data-id="${esc(x.id)}" aria-haspopup="dialog">${cells}</tr>`;
    })
    .join('');
}

// ---------------------------------------------------------------------------
// Summary cards and "open for bidding" cards
// ---------------------------------------------------------------------------

const todayIso = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

function kpi(label, value, note, isText = false) {
  return `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value${isText ? ' text' : ''}">${value}</div><div class="kpi-note">${note}</div></div>`;
}

function renderKpis() {
  const all = state.data.ipos.filter(segOk);
  const open = all.filter((x) => x.status === 'open');
  const upcoming = all.filter((x) => x.status === 'upcoming').sort((a, b) => (a.open || '9').localeCompare(b.open || '9'));
  const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const listed = all.filter((x) => x.status === 'listed' && x.listingGainPct != null && (x.listing || '') >= since);
  const avg = listed.length ? round2(listed.reduce((t, x) => t + x.listingGainPct, 0) / listed.length) : null;
  const up = listed.filter((x) => x.listingGainPct > 0).length;
  const gaps = listed.map(gmpGap).filter((g) => g != null);
  const avgMiss = gaps.length ? round2(gaps.reduce((t, g) => t + Math.abs(g), 0) / gaps.length) : null;
  const tooHigh = gaps.filter((g) => g < 0).length;
  const best = [...open, ...upcoming].filter((x) => x.gmpPct != null).sort((a, b) => b.gmpPct - a.gmpPct)[0];
  const seg = state.segment === 'all' ? 'all segments' : state.segment === 'sme' ? 'SME' : 'mainboard';
  $('#kpis').innerHTML = [
    kpi('Open now', open.length, `${open.filter((x) => x.closingToday).length} closing today · ${esc(seg)}`),
    kpi('Upcoming', upcoming.length, upcoming[0] ? `next: ${esc(upcoming[0].name)}, ${day(upcoming[0].open)}` : 'none announced'),
    kpi('Avg listing gain', avg == null ? '–' : `<span class="${cls(avg)}">${signed(avg, '%')}</span>`, listed.length ? `${up} of ${listed.length} listed above issue · last 30 days` : 'no listings in 30 days'),
    kpi('GMP accuracy', avgMiss == null ? '–' : `±${inr(avgMiss, 1)} pts`, gaps.length ? `average miss · GMP was too high in ${tooHigh} of ${gaps.length}` : 'needs listed IPOs'),
    kpi('Best GMP now', best ? `<span class="${cls(best.gmpPct)}">${signed(best.gmpPct, '%')}</span>` : '–', best ? esc(best.name) : 'no GMP quoted'),
  ].join('');
}

function renderOpenCards() {
  const open = state.data.ipos.filter((x) => x.status === 'open' && segOk(x)).sort((a, b) => (a.close || '').localeCompare(b.close || ''));
  $('#open-section').hidden = !open.length;
  $('#open-sub').textContent = open.length ? `${open.length} IPO${open.length > 1 ? 's' : ''} · sorted by closing date` : '';
  $('#open-cards').innerHTML = open
    .map((x) => {
      const left = x.close ? daysBetween(todayIso(), x.close) : null;
      const countdown = x.closingToday || left === 0 ? 'Closes today' : left == null ? '' : `${left} day${left > 1 ? 's' : ''} left`;
      const stat = (l, v) => `<div class="stat"><div class="l">${l}</div><div class="v">${v}</div></div>`;
      return `<button type="button" class="ipo-card" data-id="${esc(x.id)}" aria-haspopup="dialog">
        <div class="card-top">
          <div><div class="card-name">${esc(x.name)}</div><div class="chips" style="margin-top:4px">${segChip(x)}</div></div>
          ${countdown ? `<span class="countdown${x.closingToday || left === 0 ? ' urgent' : ''}">${countdown}</span>` : ''}
        </div>
        <div class="card-gmp">${x.gmp == null ? '<span class="muted">GMP not quoted</span>' : `<span class="big ${cls(x.gmp)}">₹${inr(x.gmp, 2)}</span><span class="${cls(x.gmpPct)}">${signed(x.gmpPct, '%')}</span>${sparkline(x.spark || [])}`}</div>
        <div class="stats">
          ${stat('Price', `₹${inr(x.priceHigh)}`)}
          ${stat('Min. apply', x.minInvest == null ? '–' : `₹${inr(x.minInvest)}`)}
          ${stat('Subscribed', subOf(x) == null ? '–' : `${inr(subOf(x), 2)}x`)}
        </div>
        <div class="card-verdicts">
          <span class="small">Listing</span> ${verdict(x.listingScore?.verdict, x.listingScore?.score)}
          <span class="small">Long term</span> ${verdict(x.longTerm?.verdict, x.longTerm?.score)}
        </div>
      </button>`;
    })
    .join('');
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

function sparkline(vals) {
  const v = vals.filter((x) => x != null);
  if (v.length < 2) return '';
  const w = 60;
  const h = 18;
  const min = Math.min(...v);
  const max = Math.max(...v);
  const span = max - min || 1;
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${(h - 2 - ((x - min) / span) * (h - 4)).toFixed(1)}`).join(' ');
  const up = v[v.length - 1] >= v[0];
  return `<svg class="spark" width="${w}" height="${h}" aria-hidden="true"><polyline fill="none" stroke="var(${up ? '--good' : '--bad'})" stroke-width="1.5" points="${pts}"/></svg>`;
}

function verdict(v, score) {
  if (!v) return '–';
  const t = score != null ? ` title="Score ${score} / 100"` : '';
  return `<span class="verdict ${esc(v.tone)}"${t}>${esc(v.label)}${score != null ? ` · ${score}` : ''}</span>`;
}

function segChip(x) {
  return x.segment === 'sme' ? `<span class="chip sme">${esc(x.exchange)}</span>` : '<span class="chip">Mainboard</span>';
}

function statusChip(x) {
  if (x.status === 'open') return `<span class="chip open">${x.closingToday ? 'Closes today' : 'Open'}</span>`;
  const label = { upcoming: 'Upcoming', closed: 'Closed', allotted: 'Allotted', listed: 'Listed' }[x.status];
  return label ? `<span class="chip">${label}</span>` : '';
}

function nameCell(x) {
  return `<span class="name">${esc(x.name)}</span>${segChip(x)}${x.status === 'open' ? statusChip(x) : ''}`;
}

// Listed: issue price (upper band) and the price it listed at. Otherwise: the price band.
function priceCell(x) {
  if (x.status === 'listed') {
    const listed = x.listingPrice == null ? '–' : `<b class="${cls(x.listingPrice - x.priceHigh)}">${inr(x.listingPrice, 2)}</b>`;
    return `<span class="small">Issue</span> ${inr(x.priceHigh)}<br><span class="small">Listed</span> ${listed}`;
  }
  return `${x.priceLow && x.priceLow !== x.priceHigh ? `${inr(x.priceLow)}–` : ''}${inr(x.priceHigh)}`;
}

function gmpCell(x) {
  if (x.gmp == null) return '<span class="small">not quoted</span>';
  const label = x.status === 'listed' ? '<span class="small">last </span>' : '';
  return `${label}<b class="${cls(x.gmp)}">₹${inr(x.gmp, 2)}</b> <span class="small">(${signed(x.gmpPct, '%')})</span>${x.status === 'listed' ? '' : sparkline(x.spark || [])}`;
}

function vsActualCell(x) {
  if (x.status !== 'listed') return '<span class="small">after listing</span>';
  if (x.listingGainPct == null) return '–';
  const gap = gmpGap(x);
  const gapText = gap == null ? '' : `<br><span class="small" title="Actual gain minus GMP %">${gap >= 0 ? 'beat' : 'missed'} GMP by ${inr(Math.abs(gap), 2)} pts</span>`;
  return `<b class="${cls(x.listingGainPct)}">${signed(x.listingGainPct, '%')}</b>${gapText}`;
}

function subCell(x) {
  const s = subOf(x);
  if (s == null) return '–';
  const q = x.subCat?.qib;
  const r = x.subCat?.retail;
  const parts = [q != null ? `QIB ${inr(q, 1)}x` : null, r != null ? `Retail ${inr(r, 1)}x` : null].filter(Boolean).join(' · ');
  return `${inr(s, 2)}x${parts ? `<br><span class="small">${parts}</span>` : ''}`;
}

// ---------------------------------------------------------------------------
// Detail panel
// ---------------------------------------------------------------------------

let lastFocus = null;
let detailCache = null;

async function openDrawer(id, { keepFocus = false } = {}) {
  const x = state.data.ipos.find((i) => i.id === id);
  if (!x) return;
  if (!keepFocus) lastFocus = document.activeElement;
  state.openId = id;
  window.history.replaceState(null, '', `#${encodeURIComponent(id)}`);
  $('#drawer-title').textContent = x.name;
  $('#drawer-chips').innerHTML = `${segChip(x)}${statusChip(x)}`;
  $('#drawer-body').innerHTML = '<p class="muted">Loading…</p>';
  $('#drawer').hidden = false;
  $('#scrim').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#drawer-close').focus();
  renderRows();
  // Stats: count each IPO opened as an event (GoatCounter; absent locally or when blocked).
  window.goatcounter?.count?.({ path: `ipo/${id}`, title: x.name, event: true });
  const res = await fetch(`api/ipo/${encodeURIComponent(id)}.json`);
  if (state.openId !== id) return;
  if (!res.ok) {
    $('#drawer-body').innerHTML = '<p class="neg">Could not load this IPO.</p>';
    return;
  }
  detailCache = await res.json();
  renderDrawer();
}

function closeDrawer() {
  state.openId = null;
  detailCache = null;
  $('#drawer').hidden = true;
  $('#scrim').hidden = true;
  document.body.style.overflow = '';
  window.history.replaceState(null, '', location.pathname + location.search);
  renderRows();
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
}

function renderDrawer() {
  if (detailCache) $('#drawer-body').innerHTML = renderDetail(detailCache);
}

function scoreCard(title, s, extra = '') {
  const reasons = (s.reasons || [])
    .map((r) => `<li><span class="impact ${cls(r.impact)}">${r.impact ? signed(r.impact) : '·'}</span><span>${esc(r.text)}</span></li>`)
    .join('');
  return `<section class="card">
    <h3>${esc(title)}</h3>
    <div class="score-head">${verdict(s.verdict)}<span class="score-num">${s.score ?? '–'}</span><span class="small">/ 100</span></div>
    ${s.score != null ? `<div class="bar"><span style="width:${Number(s.score)}%"></span></div>` : ''}
    <ul class="reasons">${reasons}</ul>${extra}
  </section>`;
}

function kv(pairs) {
  return `<dl class="kv">${pairs.filter(([, v]) => v != null && v !== '' && v !== '–').map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;
}

/** Two lines: our own snapshots (investorgain) and ipowatch's day-by-day history. */
function gmpChart(own, iw, ipo) {
  const s1 = own.filter((h) => h.gmp != null).map((h) => ({ t: Date.parse(h.t), y: h.gmp }));
  const s2 = iw.map((h) => ({ t: Date.parse(h.t), y: h.gmp }));
  const all = [...s1, ...s2];
  if (all.length < 2) {
    return `<p class="small">Not enough points for a chart yet. It fills in as the tracker takes snapshots.</p>`;
  }
  const W = 640;
  const H = 220;
  const L = 44;
  const R = 12;
  const T = 12;
  const B = 28;
  let min = Math.min(0, ...all.map((p) => p.y));
  let max = Math.max(...all.map((p) => p.y));
  if (max === min) max = min + 1;
  const pad = (max - min) * 0.1;
  max += pad;
  if (min < 0) min -= pad;
  const t0 = Math.min(...all.map((p) => p.t));
  const t1 = Math.max(...all.map((p) => p.t));
  const x = (t) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const path = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.y).toFixed(1)}`).join(' ');
  const dots = (pts, color, src) =>
    pts.map((p) => `<circle cx="${x(p.t).toFixed(1)}" cy="${y(p.y).toFixed(1)}" r="3" fill="var(${color})"><title>${esc(src)} · ${esc(when(new Date(p.t).toISOString()))}: ₹${p.y}</title></circle>`).join('');
  const ticks = [min, (min + max) / 2, max].map((v) => `<line class="axis" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">₹${inr(v, 1)}</text>`).join('');
  const zero = min < 0 ? `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="var(--bad)" stroke-dasharray="3 3"/>` : '';
  const listingMark = ipo.listing && Date.parse(ipo.listing) >= t0 && Date.parse(ipo.listing) <= t1
    ? `<line x1="${x(Date.parse(ipo.listing))}" x2="${x(Date.parse(ipo.listing))}" y1="${T}" y2="${H - B}" stroke="var(--muted)" stroke-dasharray="2 3"/><text x="${x(Date.parse(ipo.listing)) - 4}" y="${T + 10}" text-anchor="end">listing</text>`
    : '';
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="GMP history for ${esc(ipo.name)}">
      ${ticks}${zero}${listingMark}
      ${s2.length ? `<path d="${path(s2)}" fill="none" stroke="var(--series-2)" stroke-width="1.5" stroke-dasharray="4 3"/>${dots(s2, '--series-2', 'ipowatch')}` : ''}
      ${s1.length ? `<path d="${path(s1)}" fill="none" stroke="var(--accent)" stroke-width="2"/>${dots(s1, '--accent', 'investorgain')}` : ''}
      <text x="${L}" y="${H - 8}">${esc(when(new Date(t0).toISOString()))}</text>
      <text x="${W - R}" y="${H - 8}" text-anchor="end">${esc(when(new Date(t1).toISOString()))}</text>
    </svg>
    <div class="legend">${s1.length ? '<span><i style="background:var(--accent)"></i>investorgain (this tracker’s snapshots)</span>' : ''}${s2.length ? '<span><i style="background:var(--series-2)"></i>ipowatch (day-by-day, from its GMP page)</span>' : ''}</div></div>`;
}

/** Both histories in one table, newest first. */
function historyTable(own, iw, price) {
  const rows = [
    ...own.filter((h) => h.gmp != null).map((h) => ({ t: h.t, gmp: h.gmp, src: 'investorgain', sub: h.sub })),
    ...iw.map((h) => ({ t: h.t, gmp: h.gmp, src: 'ipowatch', sub: null })),
  ].sort((a, b) => b.t.localeCompare(a.t));
  if (!rows.length) return '';
  const body = rows
    .slice(0, 80)
    .map((h) => `<tr><td>${esc(when(h.t))}</td><td>${h.src}</td><td class="num">₹${inr(h.gmp, 2)}</td><td class="num">${price ? signed(round2((h.gmp / price) * 100), '%') : '–'}</td><td class="num">${h.sub == null ? '–' : `${inr(h.sub, 2)}x`}</td></tr>`)
    .join('');
  return `<div class="scroll"><table class="mini"><thead><tr><th>Time</th><th>Source</th><th class="num">GMP</th><th class="num">GMP %</th><th class="num">Subscribed</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

function subscriptionCard(cg) {
  const sub = cg?.subscription;
  if (!sub) return '<section class="card"><h3>Subscription by category</h3><p class="small">Not available for this IPO.</p></section>';
  const rows = [
    ['QIB (institutions)', sub.qib],
    ['NII (HNI)', sub.nii],
    ['↳ big NII (over ₹10L)', sub.bnii],
    ['↳ small NII (under ₹10L)', sub.snii],
    ['Retail', sub.retail],
    ['Employees', sub.employee],
    ['Total', sub.total],
  ].filter(([, v]) => v != null);
  // Log scale: 1x and 300x both stay readable.
  const width = (v) => Math.max(2, Math.min(100, (Math.log10(v + 1) / Math.log10(301)) * 100));
  return `<section class="card"><h3>Subscription by category</h3>
    ${rows.map(([k, v]) => `<div class="subbar"><span>${esc(k)}</span><span class="track"><span style="width:${width(v).toFixed(1)}%"></span></span><span class="val">${inr(v, 2)}x</span></div>`).join('')}
    <p class="small">Source: chittorgarh. QIB demand is the strongest signal. Retail decides your allotment odds. Bars use a log scale.</p></section>`;
}

function listingDayCard(cg, ipo) {
  const ld = cg?.listingDay;
  if (!ld || ipo.status !== 'listed') return '';
  const ex = Object.keys(ld);
  const row = (label, key) =>
    `<tr><td>${label}</td>${ex.map((e) => {
      const v = ld[e][key];
      const pct = v != null && ipo.priceHigh ? round2(((v - ipo.priceHigh) / ipo.priceHigh) * 100) : null;
      return `<td class="num">${inr(v, 2)}${key === 'issue' || pct == null ? '' : ` <span class="small ${cls(pct)}">${signed(pct, '%')}</span>`}</td>`;
    }).join('')}</tr>`;
  return `<section class="card"><h3>Listing day</h3>
    <table class="mini"><thead><tr><th>₹</th>${ex.map((e) => `<th class="num">${esc(e.toUpperCase())}</th>`).join('')}</tr></thead>
    <tbody>${row('Issue price', 'issue')}${row('Open (listing price)', 'open')}${row('High', 'high')}${row('Low', 'low')}${row('Close', 'close')}</tbody></table>
    <p class="small">Selling at the open gave the listing gain. Holding to the close gave ${signed(ipo.listingCloseGainPct, '%')}.</p></section>`;
}

function finTable(fin) {
  if (!fin) return '<p class="small">Not available.</p>';
  const head = fin.periods.map((p) => `<th class="num">${esc(p)}</th>`).join('');
  const body = Object.entries(fin.rows)
    .map(([k, vals]) => `<tr><td>${esc(k)}</td>${vals.map((v) => `<td class="num ${v < 0 ? 'neg' : ''}">${inr(v, 2)}</td>`).join('')}</tr>`)
    .join('');
  return `<div class="scroll"><table class="mini"><thead><tr><th>₹ Cr</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function peersTable(peers) {
  if (!peers?.length) return '<p class="small">No listed peers given.</p>';
  return `<div class="scroll"><table class="mini"><thead><tr><th>Company</th><th class="num">P/E</th><th class="num">EPS ₹</th><th class="num">RoNW %</th><th class="num">Income ₹ Cr</th></tr></thead><tbody>${peers
    .map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${inr(p.pe, 2)}</td><td class="num">${inr(p.eps, 2)}</td><td class="num">${inr(p.ronw, 2)}</td><td class="num">${inr(p.incomeCr, 2)}</td></tr>`)
    .join('')}</tbody></table></div>`;
}

function renderDetail(p) {
  const { ipo, listingScore: ls, longTerm: lt, history, iwHistory = [], cg, details: d, detailMeta } = p;
  const s = d?.summary || {};
  const rev = cg?.reviews;
  const reviews = rev ? `Subscribe ${rev.subscribe ?? 0} · May apply ${rev.mayApply ?? 0} · Neutral ${rev.neutral ?? 0} · Avoid ${rev.avoid ?? 0}` : null;
  const gap = gmpGap(ipo);
  const listingExtra = ipo.status === 'listed'
    ? kv([
        ['Issue price (upper band)', ipo.priceHigh == null ? null : `₹${inr(ipo.priceHigh, 2)}`],
        ['Listing price', ipo.listingPrice == null ? null : `₹${inr(ipo.listingPrice, 2)}`],
        ['Last GMP', ipo.gmp == null ? null : `₹${inr(ipo.gmp, 2)} (${signed(ipo.gmpPct, '%')})`],
        ['Actual listing gain', `<b class="${cls(ipo.listingGainPct)}">${signed(ipo.listingGainPct, '%')}</b>`],
        ['GMP vs actual', gap == null ? null : `${gap >= 0 ? 'Beat' : 'Missed'} GMP by ${inr(Math.abs(gap), 2)} pts`],
        ['Broker views', reviews],
      ])
    : kv([
        ['Min. application', ls.minShares ? `${inr(ls.minShares)} shares · ₹${inr(ls.minInvest)}` : null],
        ['Profit at today’s GMP', ls.profitAtGmp == null ? null : `<b class="${cls(ls.profitAtGmp)}">₹${inr(ls.profitAtGmp)}</b> per application`],
        ['Allotment chance', ls.allotChancePct == null ? null : `~${inr(ls.allotChancePct, 1)}% <span class="small">(${ls.allotBasis === 'retail' ? '1 ÷ retail subscription' : '1 ÷ total subscription; rough'})</span>`],
        ['Broker views', reviews],
      ]);

  const reservation = (d?.reservation || [])
    .filter((r) => !/^-/.test(r.category || ''))
    .map((r) => `${esc(r.category)} ${r.pct != null ? `${inr(r.pct, 2)}%` : ''}`)
    .join(' · ');
  const kpis = Object.entries(d?.kpis || {}).filter(([k]) => k !== 'asOf');
  const link = (url, label) => (url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${label}</a>` : null);

  const stat = (l, v) => `<div class="stat"><div class="l">${l}</div><div class="v">${v}</div></div>`;
  const hero = `<div class="hero">
    ${stat(ipo.status === 'listed' ? 'Issue → Listed' : 'Price', ipo.status === 'listed' ? `₹${inr(ipo.priceHigh)} → <span class="${cls(ipo.listingGainPct)}">₹${inr(ipo.listingPrice, 2)}</span>` : `₹${inr(s.priceLow ?? ipo.priceLow)}${(s.priceHigh ?? ipo.priceHigh) !== (s.priceLow ?? ipo.priceLow) ? `–${inr(s.priceHigh ?? ipo.priceHigh)}` : ''}`)}
    ${stat('GMP', ipo.gmp == null ? '–' : `<span class="${cls(ipo.gmp)}">₹${inr(ipo.gmp, 2)} (${signed(ipo.gmpPct, '%')})</span>`)}
    ${ipo.status === 'listed' ? stat('Actual gain', `<span class="${cls(ipo.listingGainPct)}">${signed(ipo.listingGainPct, '%')}</span>`) : stat('Min. apply', ls.minInvest == null ? '–' : `₹${inr(ls.minInvest)}`)}
    ${stat('Subscribed', subOf(ipo) == null ? '–' : `${inr(subOf(ipo), 2)}x`)}
    ${stat('Bidding', `${day(ipo.open)} – ${day(ipo.close)}`)}
    ${stat('Listing', day(ipo.listing))}
  </div>`;

  const PANES = [
    ['overview', 'Overview'],
    ['gmp', 'GMP history'],
    ['subscription', 'Subscription & listing'],
    ['company', 'Company'],
  ];
  const tabs = `<div class="tabs-inner"><div class="seg" role="tablist" aria-label="Detail sections">${PANES.map(
    ([k, l]) => `<button role="tab" data-pane="${k}" aria-selected="${state.pane === k}">${l}</button>`,
  ).join('')}</div></div>`;

  const panes = {
    overview: `<div class="grid2">
        ${scoreCard('Listing gain — apply and sell on listing day?', ls, `<div style="margin-top:12px">${listingExtra}</div>`)}
        ${scoreCard('Long term — hold for 3+ years?', lt)}
      </div>`,
    gmp: `<section class="card">
        <h3>GMP history</h3>
        ${gmpChart(history, iwHistory, ipo)}
        <div style="margin:10px 0">${kv([
          ['GMP range', ipo.gmpLow == null ? null : `₹${inr(ipo.gmpLow, 2)} low – ₹${inr(ipo.gmpHigh, 2)} high`],
          ['GMP on open day', ipo.gmpAtOpen == null ? null : `₹${inr(ipo.gmpAtOpen, 2)}`],
          ['GMP on close day', ipo.gmpAtClose == null ? null : `₹${inr(ipo.gmpAtClose, 2)}`],
          ['Source last updated', esc(ipo.updated)],
        ])}</div>
        ${historyTable(history, iwHistory, ipo.priceHigh)}
      </section>`,
    subscription: `<div class="grid2">${subscriptionCard(cg)}${listingDayCard(cg, ipo) || `<section class="card"><h3>Listing day</h3><p class="small">${ipo.status === 'listed' ? 'Listing-day prices not available.' : `Lists on ${day(ipo.listing)}. Prices appear here after listing.`}</p></section>`}</div>`,
    company: `<div class="grid2">
        <section class="card">
          <h3>Issue details</h3>
          ${kv([
            ['Bidding', `${day(ipo.open)} – ${day(ipo.close)}`],
            ['Allotment', day(ipo.allotment)],
            ['Listing', `${day(ipo.listing)}${s.listingAt ? ` · ${esc(s.listingAt)}` : ''}`],
            ['Price band', ((lo, hi) => `₹${inr(lo)}${hi !== lo ? ` – ₹${inr(hi)}` : ''}`)(s.priceLow ?? ipo.priceLow, s.priceHigh ?? ipo.priceHigh)],
            ['Lot size', ipo.lot == null ? null : `${inr(ipo.lot)} shares`],
            ['Face value', s.faceValue == null ? null : `₹${inr(s.faceValue)}`],
            ['Issue size', ipo.sizeCr == null ? null : `₹${inr(ipo.sizeCr, 2)} Cr`],
            ['Fresh issue', s.freshCr == null ? null : `₹${inr(s.freshCr, 2)} Cr`],
            ['Offer for sale', s.ofsCr == null ? null : `₹${inr(s.ofsCr, 2)} Cr`],
            ['Reservation', reservation || null],
            ['Anchor book', d?.anchors ? `${d.anchors.count} investors · ₹${inr(d.anchors.totalCr, 2)} Cr` : ipo.anchor === true ? 'Done' : ipo.anchor === false ? 'Not yet' : null],
            ['Promoters', d?.shareholding?.postPromoterPct ? `${inr(d.shareholding.prePromoterPct, 2)}% before → ${inr(d.shareholding.postPromoterPct, 2)}% after` : null],
            ['NSE symbol', esc(ipo.nseSymbol)],
          ])}
        </section>
        <section class="card">
          <h3>Key ratios ${d?.kpis?.asOf ? `<span class="small">(${esc(d.kpis.asOf)})</span>` : ''}</h3>
          ${kpis.length ? kv(kpis.map(([k, v]) => [k, esc(v)])) : '<p class="small">Not available.</p>'}
        </section>
      </div>
      <section class="card"><h3>Financials</h3>${finTable(d?.financials)}</section>
      <section class="card"><h3>Listed peers</h3>${peersTable(d?.peers)}</section>`,
  };

  return `${hero}${tabs}${panes[state.pane] || panes.overview}
    <p class="small">
      Sources: ${[link(ipo.igUrl, 'investorgain'), link(detailMeta?.url || ipo.iwUrl, 'ipowatch details'), link(detailMeta?.gmpPageUrl, 'ipowatch GMP'), link(detailMeta?.cgUrl, 'chittorgarh')].filter(Boolean).join(' · ')}
      ${detailMeta?.fetchedAt ? ` · details fetched ${esc(ago(detailMeta.fetchedAt))}` : ''}${detailMeta?.error ? ` · <b class="neg">detail page: ${esc(detailMeta.error)}</b>` : ''}
    </p>`;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

$('#head').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-sort]');
  if (!b) return;
  const col = COLUMNS.find((c) => c.key === b.dataset.sort);
  const first = col.type === 'text' ? 'asc' : 'desc';
  if (state.sort?.key !== col.key) state.sort = { key: col.key, dir: first };
  else if (state.sort.dir === first) state.sort = { key: col.key, dir: first === 'asc' ? 'desc' : 'asc' };
  else state.sort = null; // third click: back to the tab's default order
  renderRows();
});
$('#rows').addEventListener('click', (e) => {
  if (e.target.closest('a')) return;
  const tr = e.target.closest('tr.row');
  if (tr) openDrawer(tr.dataset.id);
});
$('#rows').addEventListener('keydown', (e) => {
  const tr = e.target.closest('tr.row');
  if (tr && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    openDrawer(tr.dataset.id);
  }
});
$('#open-cards').addEventListener('click', (e) => {
  const c = e.target.closest('.ipo-card');
  if (c) openDrawer(c.dataset.id);
});
$('#drawer-close').addEventListener('click', closeDrawer);
$('#scrim').addEventListener('click', closeDrawer);
$('#drawer-body').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-pane]');
  if (!b) return;
  state.pane = b.dataset.pane;
  renderDrawer();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#drawer').hidden) closeDrawer();
  // Keep Tab inside the open drawer.
  if (e.key === 'Tab' && !$('#drawer').hidden) {
    const f = [...$('#drawer').querySelectorAll('button, a[href], [tabindex]:not([tabindex="-1"])')].filter((el) => el.offsetParent);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) (e.preventDefault(), f[f.length - 1].focus());
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) (e.preventDefault(), f[0].focus());
  }
});
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  state.tab = b.dataset.tab;
  if (state.sort && !cols().some((c) => c.key === state.sort.key)) state.sort = null;
  window.history.replaceState(null, '', `?tab=${state.tab}${location.hash}`);
  renderRows();
});
$('#segment').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-seg]');
  if (!b) return;
  state.segment = b.dataset.seg;
  for (const x of $('#segment').querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
  renderAll();
});
$('#month').addEventListener('change', (e) => {
  state.month = e.target.value;
  renderRows();
});
$('#search').addEventListener('input', (e) => {
  state.q = e.target.value;
  renderRows();
});
$('#refresh').addEventListener('click', async () => {
  $('#refresh').disabled = true;
  await fetch('api/refresh', { method: 'POST', headers: { 'X-Ipo-Refresh': '1' } });
  $('#status-line').textContent = 'Fetching new data… (1–3 min)';
  const poll = setInterval(async () => {
    const r = await (await fetch('api/list.json')).json();
    if (!r.running) {
      clearInterval(poll);
      await load();
    }
  }, 4000);
});

load();
setInterval(load, 10 * 60 * 1000);

// Public visitor count in the footer (GoatCounter's counter API). Only on the live site;
// stays hidden if the request fails or is blocked.
const STATS = 'https://vikas9dev-ipo-tracker.goatcounter.com';
async function showVisits() {
  if (!location.hostname.endsWith('github.io')) return;
  try {
    const res = await fetch(`${STATS}/counter/TOTAL.json`);
    if (!res.ok) return;
    const { count } = await res.json();
    if (!count) return;
    const el = $('#visits');
    el.innerHTML = '';
    el.append(`👀 ${count} visitors so far · `);
    const a = document.createElement('a');
    a.href = STATS;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = 'full stats';
    el.append(a);
    el.hidden = false;
  } catch {
    // no stats: leave the line hidden
  }
}
showVisits();
