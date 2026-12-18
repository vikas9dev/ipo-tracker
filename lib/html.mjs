// Tiny HTML helpers. The pages we read are simple server-rendered tables,
// so regex is enough and keeps the app free of dependencies.

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", ndash: '-', mdash: '-', hellip: '...' };

export function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m)
    .replace(/\u00a0/g, " ");
}

/** Strip tags, decode entities, collapse whitespace. */
export function text(html) {
  return decodeEntities(
    String(html ?? '')
      .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/** All <table> blocks → rows → cells ({ html, text }). */
export function tables(html) {
  return (String(html).match(/<table[\s\S]*?<\/table>/gi) || []).map((t) =>
    (t.match(/<tr[\s\S]*?<\/tr>/gi) || [])
      .map((r) => [...r.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) => ({ html: c[1], text: text(c[1]) })))
      .filter((cells) => cells.length > 0),
  );
}

/** First number in a string ("₹1,474.86 Cr" → 1474.86). Signs kept. */
export function num(s) {
  const m = /[-+]?\d[\d,]*(?:\.\d+)?/.exec(String(s ?? ''));
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** All numbers in a string. */
export function nums(s) {
  return [...String(s ?? '').matchAll(/[-+]?\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, ''))).filter(Number.isFinite);
}

/** Cloudflare "email protection" obfuscation (used for text like "L@945.00"). */
export function decodeCfEmail(hex) {
  if (!hex || hex.length < 4) return '';
  const key = parseInt(hex.slice(0, 2), 16);
  let out = '';
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return out;
}

// Next.js (App Router) pages send their data as self.__next_f.push([1, "…"]) script calls.
// Some numbers (GMP) are only there, not in the visible table.

/** The page's embedded Next.js data, decoded into one string ('' if there is none). */
export function nextFlight(html) {
  let out = '';
  for (const m of String(html).matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try {
      out += JSON.parse(m[1]);
    } catch {
      // a chunk we cannot decode: skip it
    }
  }
  return out;
}

/** The JSON array that follows `"key":` in `s`, parsed (null if absent or broken). */
export function jsonArrayAfter(s, key) {
  const start = s.indexOf(`"${key}":[`);
  if (start < 0) return null;
  const from = start + key.length + 3;
  let depth = 0;
  let inStr = false;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(s.slice(from, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Every flat JSON object (no nested {} or []) in `s` that has the field `key`. */
export function flatObjectsWith(s, key) {
  const out = [];
  for (const m of s.matchAll(/\{[^{}[\]]*\}/g)) {
    if (!m[0].includes(`"${key}":`)) continue;
    try {
      out.push(JSON.parse(m[0]));
    } catch {
      // not JSON after all
    }
  }
  return out;
}
