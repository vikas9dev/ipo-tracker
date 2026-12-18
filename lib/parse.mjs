// Parsers for the three public sources. Each returns plain objects and never throws
// on a missing field — a missing value is null, so a layout change shows up as gaps
// (and as a failing test against the fixtures), not as a crash.

import { decodeCfEmail, decodeEntities, flatObjectsWith, jsonArrayAfter, nextFlight, num, nums, tables, text } from './html.mjs';

const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const pad = (n) => String(n).padStart(2, '0');

/**
 * "15-Dec", "15 Dec 2026", "08-Dec-2026" → "2026-12-15".
 * With no year, picks the year that puts the date within ±6 months of `now`.
 */
export function parseDate(s, now = new Date()) {
  const m = /(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*\.?(?:[-\s,]+(\d{4}))?/.exec(String(s ?? ''));
  if (!m) return null;
  const d = Number(m[1]);
  const mo = MON[m[2].toLowerCase()];
  if (mo == null) return null;
  let y = m[3] ? Number(m[3]) : null;
  if (y == null) {
    y = now.getUTCFullYear();
    const diff = Date.UTC(y, mo, d) - now.getTime();
    if (diff > 182 * 864e5) y -= 1;
    else if (diff < -182 * 864e5) y += 1;
  }
  return `${y}-${pad(mo + 1)}-${pad(d)}`;
}

// ---------------------------------------------------------------------------
// investorgain.com — live GMP report (main list)
// ---------------------------------------------------------------------------

const STATUS_BADGE = { U: 'upcoming', O: 'open', CT: 'open', C: 'closed', ALLOTTED: 'allotted' };

/**
 * ₹ GMP from investorgain's GMP % and the issue price. The % is rounded to 2 decimals,
 * so snap to the nearest ₹0.50 (GMP is quoted in those steps) when that is within 5 paise.
 */
export function gmpFromPct(pct, price) {
  if (pct == null || !price) return null;
  const v = (pct * price) / 100;
  const half = Math.round(v * 2) / 2;
  return Math.abs(v - half) < 0.05 ? half : Math.round(v * 10) / 10;
}

/**
 * Since 17 Dec 2026 the table has no GMP column; the page's embedded data still has, per IPO,
 * "~gmp_percent_calc" (today's GMP %) and "~max_gmp1" (highest ₹ GMP so far). By investorgain id.
 */
function investorgainEmbeddedGmp(html) {
  const byId = new Map();
  for (const o of flatObjectsWith(nextFlight(html), '~gmp_percent_calc')) {
    const id = Number(o['~id']);
    if (!id) continue;
    const pct = num(o['~gmp_percent_calc']);
    const max = num(o['~max_gmp1']);
    // Both zero: no GMP quoted yet (the old table showed "₹--").
    const quoted = (pct != null && pct !== 0) || (max != null && max !== 0);
    byId.set(id, { pct: quoted ? pct : null, max: quoted && max ? max : null });
  }
  return byId;
}

export function parseInvestorgain(html, now = new Date()) {
  const out = [];
  const embedded = investorgainEmbeddedGmp(html);
  for (const row of String(html).match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || []) {
    if (!row.includes('data-label="Name"')) continue;
    const cells = {};
    for (const m of row.matchAll(/<td[^>]*data-label="([^"]*)"[^>]*>([\s\S]*?)<\/td>/gi)) {
      const label = decodeEntities(decodeEntities(m[1]));
      const key = /rating/i.test(label) ? 'rating' : label.replace(/\s*\(.*\)/, '').trim();
      cells[key] = m[2];
    }
    const nameHtml = cells.Name || '';
    const link = /href="(\/gmp\/([a-z0-9-]+?)(?:-ipo)?\/(\d+)\/)"[^>]*?(?:title="([^"]*)")?/i.exec(nameHtml);
    if (!link) continue;
    const name = decodeEntities(link[4] || text(/<a[^>]*>([\s\S]*?)<\/a>/i.exec(nameHtml)?.[1]));
    const badges = [...nameHtml.matchAll(/<span class="badge[^"]*"[^>]*>([^<]*)<\/span>/gi)].map((b) => b[1].trim());
    const typeBadge = badges.find((b) => /IPO|SME/i.test(b)) || 'IPO';
    const isSme = /SME/i.test(typeBadge);

    // Listed rows carry "L@<price> (<gain>%)" — the price is Cloudflare-obfuscated.
    const listedSpan = /<span class='text-(?:success|danger)[^']*'>([\s\S]*?)<\/span>/i.exec(nameHtml);
    let listingPrice = null;
    let listingGainPct = null;
    if (listedSpan) {
      const cf = /data-cfemail="([0-9a-f]+)"/i.exec(listedSpan[1]);
      if (cf) listingPrice = num(decodeCfEmail(cf[1]).replace(/^L@/, ''));
      else listingPrice = num(/L@\s*([\d.]+)/.exec(text(listedSpan[1]))?.[1]);
      const pct = /\(([-+]?[\d.]+)%\)/.exec(text(listedSpan[1]));
      listingGainPct = pct ? Number(pct[1]) : null;
    }

    let status = 'unknown';
    let closingToday = false;
    if (listedSpan) status = 'listed';
    else {
      for (const b of badges) {
        const s = STATUS_BADGE[b.toUpperCase()];
        if (b.toUpperCase() === 'CT') closingToday = true;
        if (s && status !== 'allotted') status = s;
      }
    }

    const gmpText = text(cells.GMP);
    const gmpM = /₹\s*([-+]?[\d.]+|--)\s*\(([-+]?[\d.]+|-)%\)/.exec(gmpText);
    const range = /([-+]?[\d.]+)\s*↓\s*\/\s*([-+]?[\d.]+)\s*↑/.exec(gmpText);
    let gmp = gmpM && gmpM[1] !== '--' ? Number(gmpM[1]) : null;
    let gmpPct = gmp != null && gmpM && gmpM[2] !== '-' ? Number(gmpM[2]) : null;
    // "₹-- 0 ↓ / 0 ↑" means no GMP has been quoted yet, not a range of zero.
    const gmpLow = range && !(gmp == null && Number(range[2]) === 0) ? Number(range[1]) : null;
    let gmpHigh = range && !(gmp == null && Number(range[2]) === 0) ? Number(range[2]) : null;
    const dateCell = (k) => {
      const t = text(cells[k]);
      const g = /GMP:\s*([-+]?[\d.]+)/.exec(t);
      return { date: parseDate(t, now), gmp: g ? Number(g[1]) : null };
    };
    const open = dateCell('Open');
    const close = dateCell('Close');
    const boa = dateCell('BoA Dt');
    const listing = dateCell('Listing');

    const priceNums = nums(text(cells.Price));
    const priceHigh = priceNums.length ? Math.max(...priceNums) : null;
    const e = cells.GMP === undefined ? embedded.get(Number(link[3])) : null;
    if (e && e.pct != null) {
      gmpPct = e.pct;
      gmp = gmpFromPct(e.pct, priceHigh);
      gmpHigh = e.max;
    }
    const subM = /([\d.]+)\s*x/i.exec(text(cells.Sub));

    out.push({
      id: link[2],
      igId: Number(link[3]),
      igUrl: `https://www.investorgain.com${link[1]}`,
      name,
      segment: isSme ? 'sme' : 'mainboard',
      exchange: isSme ? (/BSE/i.test(typeBadge) ? 'BSE SME' : 'NSE SME') : 'BSE & NSE',
      status,
      closingToday,
      priceHigh,
      priceLow: priceNums.length ? Math.min(...priceNums) : null,
      sizeCr: num(text(cells['IPO Size'])),
      lot: num(text(cells.Lot)),
      open: open.date,
      close: close.date,
      allotment: boa.date,
      listing: listing.date,
      gmp,
      gmpPct,
      gmpLow,
      gmpHigh,
      gmpAtOpen: open.gmp,
      gmpAtClose: close.gmp,
      gmpAtListing: listing.gmp,
      rating: (decodeEntities(cells.rating || '').match(/🔥/gu) || []).length || null,
      sub: subM ? Number(subM[1]) : null,
      anchor: /✅/.test(text(cells.Anchor)) ? true : /❌/.test(text(cells.Anchor)) ? false : null,
      updated: text(cells['Updated-On']) || null,
      listingPrice,
      listingGainPct,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// ipowatch.in — GMP list (second GMP source) and detail pages (fundamentals)
// ---------------------------------------------------------------------------

export function parseIpowatchGmp(html) {
  // Since 17 Dec 2026 the visible table has no GMP; the embedded list ("initialIpos") has it.
  const embedded = jsonArrayAfter(nextFlight(html), 'initialIpos');
  if (embedded?.length) {
    return embedded
      .filter((o) => o && o.name)
      .map((o) => {
        // Not quoted yet: gmpDisplay "—" and gmpGL null (a quoted ₹0 shows as "₹0.00").
        const quoted = o.gmpGL != null && /\d/.test(o.gmpDisplay ?? '') && typeof o.gmp === 'number';
        return {
          name: String(o.name).trim(),
          slug: o.slug ? String(o.slug).replace(/-ipo-details\/?$/, '') : null,
          gmp: quoted ? o.gmp : null,
          gmpPct: quoted && typeof o.premiumPct === 'number' ? o.premiumPct : null,
          type: o.type ?? null,
          status: o.issueStatus ?? null,
          updated: null,
        };
      });
  }
  const t = tables(html)[0] || [];
  const out = [];
  for (const cells of t.slice(1)) {
    if (cells.length < 8) continue;
    const href = /href="(?:https?:\/\/ipowatch\.in)?\/([a-z0-9-]+)-ipo-details\/"/i.exec(cells[0].html);
    const g = /([+-])?\s*₹\s*([\d.]+)/.exec(cells[1].text);
    out.push({
      name: cells[0].text,
      slug: href ? href[1] : null,
      gmp: g ? Number(g[2]) * (g[1] === '-' ? -1 : 1) : null,
      gmpPct: num(cells[4].text),
      type: cells[6].text,
      status: cells[7].text,
      updated: cells[8]?.text || null,
    });
  }
  return out;
}

/** Every "<slug>-ipo-details/" link on an ipowatch page, with its link text. */
export function collectIpowatchLinks(html) {
  const seen = new Map();
  for (const m of String(html).matchAll(/<a[^>]*href="(?:https?:\/\/ipowatch\.in)?\/([a-z0-9-]+)-ipo-details\/"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = text(m[2]).replace(/\s+IPO.*$/i, '').replace(/\s+(Open|Opens|Closed?|Upcoming|Listed)$/i, '').trim();
    if (!seen.has(m[1])) seen.set(m[1], { slug: m[1], name: label || m[1].replace(/-/g, ' ') });
  }
  return [...seen.values()];
}

const crOf = (s) => {
  const m = /([\d,.]+)\s*Cr/i.exec(String(s ?? ''));
  return m ? num(m[1]) : null;
};

export function parseIpowatchDetail(html, now = new Date()) {
  const d = {
    facts: {},
    reservation: [],
    applications: [],
    financials: null,
    kpis: {},
    peers: [],
    anchors: null,
    shareholding: null,
  };
  for (const t of tables(html)) {
    const head = t[0].map((c) => c.text);
    const h0 = head[0] || '';
    if (/^Investor Category/i.test(h0)) {
      d.reservation = t.slice(1).map((c) => ({ category: c[0]?.text, shares: num(c[1]?.text), pct: num(c[2]?.text) }));
    } else if (/^Application/i.test(h0)) {
      d.applications = t.slice(1).map((c) => ({ type: c[0]?.text, lots: num(c[1]?.text), shares: num(c[2]?.text), amount: num(c[3]?.text) }));
    } else if (/^Period Ended/i.test(h0)) {
      const rows = {};
      for (const c of t.slice(1)) rows[c[0].text] = c.slice(1).map((x) => num(x.text));
      d.financials = { periods: head.slice(1), rows };
    } else if (/^KPI$/i.test(h0)) {
      d.kpis.asOf = head[1] || null;
      for (const c of t.slice(1)) if (c.length >= 2) d.kpis[c[0].text] = c[1].text;
    } else if (/^Company Name/i.test(h0)) {
      d.peers = t.slice(1).map((c) => ({
        name: c[0]?.text,
        eps: num(c[1]?.text),
        pe: num(c[2]?.text),
        nav: num(c[3]?.text),
        ronw: num(c[4]?.text),
        incomeCr: num(c[5]?.text),
      }));
    } else if (/^Investor$/i.test(h0) && head.some((h) => /Allocation/i.test(h))) {
      const rows = t.slice(1).filter((c) => c.length >= 3);
      d.anchors = {
        count: rows.length,
        totalCr: Math.round(rows.reduce((s, c) => s + (crOf(c[2].text) || 0), 0) * 100) / 100,
        top: rows.slice(0, 5).map((c) => ({ name: c[0].text, cr: crOf(c[2].text) })),
      };
    } else if (/^Particular/i.test(h0) && head.some((h) => /Post/i.test(h))) {
      const p = t.find((c) => /Promoter/i.test(c[0]?.text || ''));
      d.shareholding = p ? { prePromoterPct: num(p[1]?.text), postPromoterPct: num(p[2]?.text) } : null;
    } else if (t.every((c) => c.length === 2)) {
      for (const c of t) d.facts[c[0].text] = c[1].text;
    }
  }

  const f = d.facts;
  const band = nums(f['Price Band']);
  const dates = String(f['IPO Date'] || '').split(/\s+to\s+/i);
  const pageText = text(html);
  const sub = /Subscription\s+([\d.]+)\s*x/i.exec(pageText);
  d.summary = {
    open: parseDate(dates[0], now),
    close: parseDate(dates[1], now),
    faceValue: num(f['Face Value']),
    priceLow: band.length ? Math.min(...band) : null,
    priceHigh: band.length ? Math.max(...band) : null,
    lot: num(f['Lot Size']),
    issueSizeCr: crOf(f['Total Issue Size']),
    freshCr: crOf(f['Fresh Issue']),
    ofsCr: crOf(f['Offer for Sale']),
    retailPortionPct: num(f['Retail Portion']),
    saleType: f['Sale Type'] || null,
    issueType: f['Issue Type'] || null,
    listingDate: parseDate(f['Listing Date'], now),
    listingAt: f['Listing At'] || null,
    subscriptionX: sub ? Number(sub[1]) : null,
  };
  return d;
}

// ---------------------------------------------------------------------------
// nseindia.com — current issues (official subscription, mainboard + NSE SME)
// ---------------------------------------------------------------------------

export function parseNseCurrent(json) {
  const arr = Array.isArray(json) ? json : [];
  return arr.map((r) => ({
    name: r.companyName,
    symbol: r.symbol,
    issueType: r.issueType || null,
    open: parseDate(r.issueStartDate),
    close: parseDate(r.issueEndDate),
    sub: Number.isFinite(Number(r.noOfTime)) ? Math.round(Number(r.noOfTime) * 100) / 100 : null,
    status: r.status || null,
  }));
}

// ---------------------------------------------------------------------------
// ipowatch.in — per-IPO GMP page: the source's own day-by-day GMP history
// ---------------------------------------------------------------------------

/** "10-Dec-2026 07:37 AM" (IST) → ISO time in UTC. */
export function istToIso(s) {
  const m = /(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(String(s ?? ''));
  if (!m) return null;
  const mo = MON[m[2].toLowerCase()];
  if (mo == null) return null;
  let h = Number(m[4]);
  if (m[6]) h = (h % 12) + (/PM/i.test(m[6]) ? 12 : 0);
  return new Date(Date.UTC(Number(m[3]), mo, Number(m[1]), h, Number(m[5])) - 330 * 60000).toISOString();
}

/** "2026-12-17T08:01:00" (IST, no zone) → ISO time in UTC. */
function istIsoToUtc(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(s ?? ''));
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - 330 * 60000).toISOString();
}

/** Oldest first: [{ t, gmp }]. */
export function parseIpowatchGmpHistory(html) {
  // Since 17 Dec 2026: embedded "gmpHistory": [{ gmp, date (IST), ipoPrice, estProfit }].
  const embedded = jsonArrayAfter(nextFlight(html), 'gmpHistory');
  if (embedded) {
    return embedded
      .map((o) => ({ t: istIsoToUtc(o?.date), gmp: typeof o?.gmp === 'number' ? o.gmp : null }))
      .filter((p) => p.t && p.gmp != null)
      .sort((a, b) => a.t.localeCompare(b.t));
  }
  const t = tables(html).find((rows) => /Date\s*&\s*Time/i.test(rows[0]?.[0]?.text || ''));
  if (!t) return [];
  const out = [];
  for (const c of t.slice(1)) {
    const at = istToIso(c[0]?.text);
    const g = /([+-])?\s*₹\s*([\d.]+)/.exec(c[1]?.text || '');
    if (at && g) out.push({ t: at, gmp: Number(g[2]) * (g[1] === '-' ? -1 : 1) });
  }
  return out.sort((a, b) => a.t.localeCompare(b.t));
}

// ---------------------------------------------------------------------------
// chittorgarh.com — yearly IPO lists (archive) and IPO pages (listing day, subscription)
// ---------------------------------------------------------------------------

/** The rendered mainboard or SME list. Rows: name, page URL, dates, issue price, size. */
export function parseChittorgarhList(html, segment) {
  const t = tables(html)[0] || [];
  if (!t.length) return [];
  const head = t[0].map((c) => c.text.replace(/[▲▼]/g, '').trim());
  const col = (re) => head.findIndex((h) => re.test(h));
  const ix = {
    name: col(/^Company/i),
    open: col(/^Opening Date/i),
    close: col(/^Closing Date/i),
    listing: col(/^Listing Date/i),
    price: col(/^Issue Price/i),
    size: col(/^Issue Amount/i),
    fresh: col(/^Fresh Capital \(Rs/i),
    ofs: col(/^Offer for sale \(Rs/i),
    at: col(/^Listing at/i),
  };
  const out = [];
  for (const c of t.slice(1)) {
    const name = c[ix.name]?.text;
    const href = /href="(https:\/\/www\.chittorgarh\.com\/ipo\/([a-z0-9-]+?)(?:-ipo)?\/(\d+)\/)"/i.exec(c[ix.name]?.html || '');
    if (!name || !href) continue;
    const price = nums(c[ix.price]?.text);
    out.push({
      // Status badges (O, CT, P, LT, …) are glued to the end of the name cell.
      name: name.replace(/\s+(O|CT|C|P|LT|U|A)$/, '').replace(/\s*\(.*$/, '').replace(/\s+(Ltd|Limited)\.?$/i, '').trim(),
      fullName: name,
      cgUrl: href[1],
      cgSlug: href[2],
      segment,
      open: parseDate(c[ix.open]?.text),
      close: parseDate(c[ix.close]?.text),
      listing: parseDate(c[ix.listing]?.text),
      priceLow: price.length ? Math.min(...price) : null,
      priceHigh: price.length ? Math.max(...price) : null,
      sizeCr: num(c[ix.size]?.text),
      freshCr: num(c[ix.fresh]?.text),
      ofsCr: num(c[ix.ofs]?.text),
      listingAt: c[ix.at]?.text || null,
    });
  }
  return out;
}

/** One IPO page: lot, listing-day prices, subscription by category, broker reviews. */
export function parseChittorgarhIpo(html) {
  const d = { facts: {}, listingDay: null, subscription: null, applications: [], reviews: null };
  for (const t of tables(html)) {
    const head = t[0].map((c) => c.text);
    if (/^Price Details/i.test(head[0] || '')) {
      const day = {};
      head.slice(1).forEach((ex, i) => {
        const v = {};
        for (const c of t.slice(1)) v[c[0].text.toLowerCase().replace(/[^a-z]+/g, '')] = num(c[i + 1]?.text);
        day[ex.toLowerCase()] = { issue: v.finalissueprice ?? null, open: v.open ?? null, low: v.low ?? null, high: v.high ?? null, close: v.lasttrade ?? v.close ?? null };
      });
      d.listingDay = day;
    } else if (/^Category/i.test(head[0] || '') && /Subscription/i.test(head[1] || '')) {
      const s = {};
      for (const c of t.slice(1)) {
        const k = c[0].text.toLowerCase();
        const v = num(c[1]?.text);
        if (/^qib/.test(k)) s.qib = v;
        else if (/^bnii/.test(k)) s.bnii = v;
        else if (/^snii/.test(k)) s.snii = v;
        else if (/^nii/.test(k)) s.nii = v;
        else if (/^(retail|individual)/.test(k)) s.retail = v;
        else if (/^employee/.test(k)) s.employee = v;
        else if (/^total/.test(k)) s.total = v;
      }
      d.subscription = Object.keys(s).length ? s : null;
    } else if (/^Application/i.test(head[0] || '')) {
      d.applications = t.slice(1).map((c) => ({ type: c[0]?.text, lots: num(c[1]?.text), shares: num(c[2]?.text), amount: num(c[3]?.text) }));
    } else if (/^Review By/i.test(head[0] || '')) {
      const r = t.find((c) => /Brokers/i.test(c[0]?.text || ''));
      if (r) d.reviews = { subscribe: num(r[1]?.text), mayApply: num(r[2]?.text), neutral: num(r[3]?.text), avoid: num(r[4]?.text) };
    } else if (t.every((c) => c.length === 2)) {
      for (const c of t) d.facts[c[0].text] = c[1].text;
    }
  }
  d.lot = num(d.facts['Lot Size']);
  return d;
}
