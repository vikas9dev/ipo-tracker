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
