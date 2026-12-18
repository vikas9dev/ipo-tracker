// One fetch run: read the public pages, merge them, save a GMP snapshot.
//
//   investorgain live GMP table   → the master list of current IPOs (required)
//   ipowatch GMP list             → a second GMP number to cross-check
//   ipowatch upcoming lists       → links to detail pages
//   NSE current issues (JSON)     → official total subscription for open issues
//   chittorgarh IPO lists         → archive: every IPO since the 1st of last month
//                                   (rendered by headless Chrome, once a day)
//   per IPO, cached (see due()):
//     ipowatch detail page        → financials, KPIs, peers, anchors
//     ipowatch GMP page           → the source's own day-by-day GMP history
//     chittorgarh IPO page        → lot, subscription by category, listing-day prices, broker reviews
//
// Only the pages a normal browser opens. A generic browser User-Agent, one request at a
// time, a pause between pages, and at most MAX_PAGES per-IPO pages per run.

import { renderDom } from './chrome.mjs';
import { bestMatch, IPOWATCH_ALIASES } from './match.mjs';
import {
  collectIpowatchLinks,
  parseChittorgarhIpo,
  parseChittorgarhList,
  parseInvestorgain,
  parseIpowatchDetail,
  parseIpowatchGmp,
  parseIpowatchGmpHistory,
  parseNseCurrent,
} from './parse.mjs';
import { FILES, readJson, writeJson } from './store.mjs';

export const SOURCES = {
  investorgain: 'https://www.investorgain.com/report/ipo-gmp-live/331/',
  ipowatchGmp: 'https://ipowatch.in/ipo-grey-market-premium-latest-ipo-gmp/',
  ipowatchMain: 'https://ipowatch.in/upcoming-ipo-calendar-ipo-list/',
  ipowatchSme: 'https://ipowatch.in/upcoming-sme-ipo-calendar-list/',
  nse: 'https://www.nseindia.com/api/ipo-current-issue',
  cgMain: 'https://www.chittorgarh.com/report/mainboard-ipo-list-in-india-bse-nse/83/',
  cgSme: 'https://www.chittorgarh.com/report/sme-ipo-list-in-india-bse-sme-nse-emerge/84/',
};
const detailUrl = (slug) => `https://ipowatch.in/${slug}-ipo-details/`;
const gmpPageUrl = (slug) => `https://ipowatch.in/${slug}-ipo-gmp/`;

/** Slugs to try when the first guess is a 404: "sobo-films-holdings" → "sobo-films", "x" → "x-industries". */
export function slugVariants(slug) {
  const out = [slug];
  const short = slug.replace(/-(holdings|industries|india|limited|ltd|enterprises|technologies|tech)$/, '');
  if (short !== slug) out.push(short);
  if (!/-industries$/.test(slug)) out.push(`${short}-industries`);
  return [...new Set(out)];
}

/** "Foodlink F&B Holdings" → "foodlink-fb-holdings" (ipowatch's URL style). */
export function slugify(name) {
  return String(name)
    .toLowerCase()
    .replace(/&/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** First day of last month, as "YYYY-MM-DD" (IST). The archive starts here. */
export function archiveFrom(now = new Date()) {
  const ist = new Date(now.getTime() + 330 * 60000);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth(); // 0-based; last month = m - 1
  const d = new Date(Date.UTC(y, m - 1, 1));
  return d.toISOString().slice(0, 10);
}

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const MAX_PAGES = 45;
const PAGE_GAP_MS = 1200;
const HOUR = 36e5;
const DAY = 24 * HOUR;
const ARCHIVE_TTL = 20 * HOUR;
// How long a cached per-IPO page stays fresh, by IPO status. Listed IPOs: see due().
const TTL = { open: 6 * HOUR, closed: DAY, allotted: DAY, upcoming: DAY, unknown: DAY };
const SNAPSHOT_MIN_GAP = 50 * 60 * 1000;
const KEEP_LISTED_DAYS = 180;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round2 = (n) => Math.round(n * 100) / 100;

async function get(url, { json = false, tries = 2 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: json ? 'application/json' : 'text/html', 'Accept-Language': 'en-IN,en;q=0.9' },
        signal: AbortSignal.timeout(25000),
      });
      if (res.status === 404) {
        const e = new Error('404 not found');
        e.notFound = true;
        throw e;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return json ? await res.json() : await res.text();
    } catch (e) {
      last = e;
      if (e.notFound) break;
      await sleep(1500);
    }
  }
  throw last;
}

/** Try each slug variant until one is not a 404. */
async function getWithVariants(slug, urlOf) {
  let lastErr;
  for (const s of slugVariants(slug)) {
    try {
      return { slug: s, url: urlOf(s), html: await get(urlOf(s)) };
    } catch (e) {
      lastErr = e;
      if (!e.notFound) break;
      await sleep(PAGE_GAP_MS);
    }
  }
  throw lastErr;
}

/**
 * Is this cached page due for a fetch?
 * Listed IPOs: fetched until one good copy is taken after listing ("final"), then never.
 * Errors: retried after a day.
 */
export function due(entry, ipo, now) {
  if (!entry) return true;
  const age = now - Date.parse(entry.fetchedAt);
  if (entry.error) return age > DAY;
  if (ipo.status === 'listed') return !entry.final && age > HOUR;
  return age > (TTL[ipo.status] ?? DAY);
}

const istToday = (now) => new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);

function statusFromDates(r, now) {
  const today = istToday(now);
  if (r.listing && r.listing <= today) return 'listed';
  if (r.close && r.close < today) return 'closed';
  if (r.open && r.open <= today) return 'open';
  return 'upcoming';
}

export async function runFetch({ log = () => {}, dir, now = new Date() } = {}) {
  const nowIso = now.toISOString();
  const errors = {};
  const attempt = async (key, fn) => {
    try {
      return await fn();
    } catch (e) {
      errors[key] = e.message;
      log(`[ipo] ${key} failed: ${e.message}`);
      return null;
    }
  };

  const ig = await attempt('investorgain', async () => {
    const rows = parseInvestorgain(await get(SOURCES.investorgain), now);
    if (!rows.length) throw new Error('page loaded but no IPO rows were found (layout change?)');
    return rows;
  });
  const meta = readJson(FILES.meta, {}, dir);
  if (!ig) {
    writeJson(FILES.meta, { ...meta, lastRun: nowIso, ok: false, errors }, dir);
    return { ok: false, errors };
  }

  const iw = (await attempt('ipowatch-gmp', async () => parseIpowatchGmp(await get(SOURCES.ipowatchGmp)))) || [];
  const links = [];
  for (const k of ['ipowatchMain', 'ipowatchSme']) {
    const html = await attempt(`ipowatch-${k === 'ipowatchSme' ? 'sme' : 'main'}-list`, () => get(SOURCES[k]));
    if (html) links.push(...collectIpowatchLinks(html));
  }
  const nse = (await attempt('nse', async () => parseNseCurrent(await get(SOURCES.nse, { json: true })))) || [];

  // --- archive (chittorgarh lists, once a day) ---------------------------------
  let archive = readJson(FILES.archive, { fetchedAt: null, rows: [] }, dir);
  if (!archive.fetchedAt || now - Date.parse(archive.fetchedAt) > ARCHIVE_TTL) {
    const rows = [];
    for (const [key, segment] of [['cgMain', 'mainboard'], ['cgSme', 'sme']]) {
      const html = await attempt(`chittorgarh-${segment}-list`, () => renderDom(SOURCES[key]));
      if (html) {
        const r = parseChittorgarhList(html, segment);
        if (!r.length) errors[`chittorgarh-${segment}-list`] = 'page loaded but no rows were found (layout change?)';
        rows.push(...r);
      }
    }
    // Keep the old list if both failed, so the archive does not vanish for a day.
    if (rows.length) archive = { fetchedAt: nowIso, rows };
  }

  const prev = readJson(FILES.ipos, { ipos: [] }, dir);
  const history = readJson(FILES.history, {}, dir);
  const details = readJson(FILES.details, {}, dir);

  // --- merge ---------------------------------------------------------------
  const cgUsed = new Set();
  const cgFor = (r) => {
    const rows = archive.rows;
    const hit =
      rows.find((c) => c.cgSlug === r.id) ||
      rows.find((c) => c.open && c.open === r.open && c.close === r.close && c.priceHigh === r.priceHigh) ||
      bestMatch(r.name, rows);
    if (hit) cgUsed.add(hit.cgUrl);
    return hit;
  };

  const ipos = ig.map((r) => {
    const w = bestMatch(r.name, iw);
    const n = r.status === 'listed' ? null : bestMatch(r.name, nse);
    const link = bestMatch(r.name, links);
    const slug = IPOWATCH_ALIASES[r.id] || w?.slug || link?.slug || details[r.id]?.slug || r.id;
    const cg = cgFor(r);
    // investorgain gives no GMP (or no issue price to turn its GMP % into ₹): use ipowatch's.
    const fromIw = r.gmp == null && w?.gmp != null && r.status !== 'listed';
    return {
      ...r,
      ...(fromIw
        ? { gmp: w.gmp, gmpPct: w.gmpPct ?? (r.priceHigh ? round2((w.gmp / r.priceHigh) * 100) : null), gmpFrom: 'ipowatch' }
        : {}),
      source: 'investorgain',
      iwGmp: w?.gmp ?? null,
      iwGmpPct: w?.gmpPct ?? null,
      iwUrl: detailUrl(slug),
      iwSlug: slug,
      cgUrl: cg?.cgUrl ?? null,
      nseSymbol: n?.symbol ?? null,
      subNse: n && n.open === r.open ? n.sub : null,
    };
  });

  // Archive rows the live list does not have (older IPOs, from the 1st of last month).
  const from = archiveFrom(now);
  const ids = new Set(ipos.map((x) => x.id));
  for (const c of archive.rows) {
    if (cgUsed.has(c.cgUrl) || !c.open || c.open < from || ids.has(c.cgSlug)) continue;
    const slug = IPOWATCH_ALIASES[c.cgSlug] || bestMatch(c.name, links)?.slug || slugify(c.name);
    ipos.push({
      id: c.cgSlug,
      name: c.name,
      source: 'chittorgarh',
      segment: c.segment,
      exchange: c.segment === 'sme' ? (/NSE/i.test(c.listingAt || '') ? 'NSE SME' : 'BSE SME') : 'BSE & NSE',
      status: statusFromDates(c, now),
      closingToday: false,
      priceLow: c.priceLow,
      priceHigh: c.priceHigh,
      sizeCr: c.sizeCr,
      lot: null,
      open: c.open,
      close: c.close,
      allotment: null,
      listing: c.listing,
      gmp: null,
      gmpPct: null,
      gmpLow: null,
      gmpHigh: null,
      sub: null,
      iwGmp: null,
      iwUrl: detailUrl(slug),
      iwSlug: slug,
      cgUrl: c.cgUrl,
      igUrl: null,
      listingPrice: null,
      listingGainPct: null,
    });
    ids.add(c.cgSlug);
  }

  // Keep recently listed IPOs that dropped off both lists (for the "GMP vs actual" view).
  const cutoff = now.getTime() - KEEP_LISTED_DAYS * 864e5;
  for (const old of prev.ipos || []) {
    if (ids.has(old.id)) continue;
    if (old.status === 'listed' && old.listing && Date.parse(old.listing) >= cutoff) ipos.push(old);
  }

  // --- per-IPO pages -----------------------------------------------------------
  const order = { open: 0, upcoming: 1, closed: 2, allotted: 3, listed: 4 };
  const tasks = [];
  for (const x of ipos) {
    const d = (details[x.id] ||= {});
    if (d.slug && d.slug !== x.iwSlug) {
      // The IPO now resolves to a different ipowatch page: drop what came from the old one.
      delete d.data;
      delete d.fetchedAt;
      delete d.gmpPage;
    }
    // A GMP page saved as final but empty (e.g. read with the wrong parser after a layout
    // change) is tried again for two weeks after listing.
    const gp = d.gmpPage;
    if (gp?.final && !gp.points?.length && x.listing && now - Date.parse(x.listing) < 14 * DAY) gp.final = false;
    if (due(d.fetchedAt ? d : null, x, now)) tasks.push({ x, kind: 'detail' });
    if (due(d.gmpPage, x, now)) tasks.push({ x, kind: 'gmpPage' });
    if (x.cgUrl && due(d.cg, x, now)) tasks.push({ x, kind: 'cg' });
  }
  tasks.sort((a, b) => (order[a.x.status] ?? 9) - (order[b.x.status] ?? 9));

  const counts = { ok: 0, failed: 0 };
  const failedIpos = new Set();
  for (const { x, kind } of tasks.slice(0, MAX_PAGES)) {
    const d = details[x.id];
    const final = x.status === 'listed';
    try {
      if (kind === 'detail') {
        const r = await getWithVariants(x.iwSlug, detailUrl);
        Object.assign(d, { fetchedAt: nowIso, slug: x.iwSlug, url: r.url, pageSlug: r.slug, data: parseIpowatchDetail(r.html, now), final, error: undefined });
      } else if (kind === 'gmpPage') {
        const r = await getWithVariants(d.pageSlug || x.iwSlug, gmpPageUrl);
        const points = parseIpowatchGmpHistory(r.html);
        d.gmpPage = { fetchedAt: nowIso, url: r.url, points, final: final && points.length > 0 };
      } else {
        const data = parseChittorgarhIpo(await get(x.cgUrl));
        // A listed IPO's page is final only once it shows the listing-day prices.
        d.cg = { fetchedAt: nowIso, url: x.cgUrl, data, final: final && !!data.listingDay };
      }
      counts.ok++;
    } catch (e) {
      const entry = { fetchedAt: nowIso, error: e.message };
      if (kind === 'detail') Object.assign(d, { ...entry, slug: x.iwSlug });
      else d[kind] = { ...(d[kind] || {}), ...entry };
      counts.failed++;
      // Listed IPOs and missing GMP pages are common and not worth a warning.
      if (x.status !== 'listed' && kind !== 'gmpPage') failedIpos.add(x.name);
    }
    await sleep(PAGE_GAP_MS);
  }
  if (failedIpos.size) errors['per-IPO pages'] = `could not load pages for: ${[...failedIpos].join(', ')}`;

  // --- fill gaps from the cached pages ---------------------------------------------
  for (const x of ipos) enrich(x, details[x.id], now);

  // --- GMP check: a layout change shows up as GMP missing everywhere, not as a failed fetch
  const current = ipos.filter((x) => x.source === 'investorgain' && x.status !== 'listed');
  const gmpProblem = gmpCheck(current, iw);
  Object.assign(errors, gmpProblem.errors);

  // --- GMP snapshot (our own history; the ipowatch page adds the past) ------------
  let snaps = 0;
  for (const x of ipos) {
    if (x.status === 'listed' || x.source !== 'investorgain') continue;
    // The snapshot history is investorgain's own series; a GMP filled in from ipowatch is not.
    const gmp = x.gmpFrom ? null : x.gmp;
    if (gmp == null && x.sub == null) continue;
    const h = (history[x.id] ||= []);
    const last = h[h.length - 1];
    if (last && now - Date.parse(last.t) < SNAPSHOT_MIN_GAP) continue;
    h.push({ t: nowIso, gmp, gmpPct: gmp == null ? null : x.gmpPct, sub: x.subNse ?? x.sub, iwGmp: x.iwGmp });
    snaps++;
  }

  writeJson(FILES.ipos, { fetchedAt: nowIso, archiveFrom: from, ipos }, dir);
  writeJson(FILES.history, history, dir);
  writeJson(FILES.details, details, dir);
  writeJson(FILES.archive, archive, dir);
  const ok = !gmpProblem.none;
  const result = {
    lastRun: nowIso,
    lastOk: ok ? nowIso : meta.lastOk ?? null,
    ok,
    errors,
    archiveAt: archive.fetchedAt,
    counts: { ipos: ipos.length, snapshots: snaps, pagesFetched: counts.ok, pagesFailed: counts.failed, pagesPending: Math.max(0, tasks.length - MAX_PAGES) },
  };
  writeJson(FILES.meta, result, dir);
  log(`[ipo] ${ipos.length} IPOs, ${snaps} snapshots, ${counts.ok} pages (${counts.failed} failed, ${result.counts.pagesPending} left for the next run)`);
  return result;
}

/**
 * Did the sources give any GMP? With current IPOs on the list, some always have a quote,
 * so none at all means a page changed. `none`: no current IPO has a GMP from any source.
 */
export function gmpCheck(current, iw) {
  const errors = {};
  if (!current.length) return { errors, none: false };
  const msg = 'no GMP found for any current IPO (page layout changed?)';
  if (!current.some((x) => x.gmp != null && !x.gmpFrom)) errors['investorgain-gmp'] = msg;
  if (iw.length && !iw.some((w) => w.gmp != null)) errors['ipowatch-gmp'] = msg;
  return { errors, none: !current.some((x) => x.gmp != null) };
}

/** Fill what the main list lacks (lot, subscription, listing price, last GMP) from cached pages. */
export function enrich(x, d, now = new Date()) {
  if (!d) return x;
  const cg = d.cg?.data;
  if (cg) {
    if (x.lot == null && cg.lot) x.lot = cg.lot;
    if (cg.subscription) {
      x.subCat = cg.subscription;
      if (x.sub == null && cg.subscription.total != null) x.sub = cg.subscription.total;
    }
    if (cg.reviews) x.brokerReviews = cg.reviews;
    const day = cg.listingDay ? cg.listingDay.nse?.open != null ? cg.listingDay.nse : cg.listingDay.bse : null;
    if (day && x.status === 'listed') {
      if (x.listingPrice == null && day.open != null) x.listingPrice = day.open;
      if (day.close != null) x.listingClose = day.close;
      if (x.priceHigh) {
        if (x.listingGainPct == null && x.listingPrice != null) x.listingGainPct = round2(((x.listingPrice - x.priceHigh) / x.priceHigh) * 100);
        if (x.listingClose != null) x.listingCloseGainPct = round2(((x.listingClose - x.priceHigh) / x.priceHigh) * 100);
      }
    }
  }
  const pts = d.gmpPage?.points || [];
  if (pts.length) {
    x.gmpHistoryPoints = pts.length;
    if (x.gmp == null) {
      // Last GMP quoted before listing (the list does not give it for archive rows).
      const end = x.listing ? `${x.listing}T18:30:00.000Z` : now.toISOString();
      const before = pts.filter((p) => p.t <= end);
      const last = before[before.length - 1];
      if (last) {
        x.gmp = last.gmp;
        x.gmpPct = x.priceHigh ? round2((last.gmp / x.priceHigh) * 100) : null;
        x.gmpLow = Math.min(...before.map((p) => p.gmp));
        x.gmpHigh = Math.max(...before.map((p) => p.gmp));
        x.gmpFrom = 'ipowatch';
      }
    }
  }
  return x;
}
