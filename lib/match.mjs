// Match one IPO across sources. Each site spells names its own way:
// "Mehta Hitech" vs "Mehta Hitech Industries Limited", "Gujarat Victory Forging"
// vs "Gujarat Victory Forgings", "Tmc Transformers (India)" vs "Tmc Transformers".

// Words that tell nothing about which company it is.
const STOP = new Set([
  'limited', 'ltd', 'india', 'indian', 'the', 'and', 'of', 'co', 'company', 'pvt', 'private',
  'industries', 'industry', 'ipo', 'technologies', 'technology', 'tech', 'enterprises',
]);

/**
 * Names that no rule can link: the brand differs from the legal name.
 * Key = investorgain id (its URL slug), value = ipowatch detail slug.
 * Add a line here when a detail page is reported "not found" for a known brand.
 */
export const IPOWATCH_ALIASES = {
  oyo: 'oravel-stays',
};

export function tokens(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 ? w.replace(/s$/, '') : w))
    .filter((w) => !STOP.has(w));
}

/** 0..1. Single-word names must match exactly; longer ones need most words in common. */
export function similarity(a, b) {
  const A = new Set(tokens(a));
  const B = new Set(tokens(b));
  if (!A.size || !B.size) return 0;
  const common = [...A].filter((w) => B.has(w)).length;
  const small = Math.min(A.size, B.size);
  if (small === 1) return A.size === B.size && common === 1 ? 1 : 0;
  if ([...A][0] !== [...B][0]) return 0; // first word must agree
  return common / small;
}

/** Best candidate with similarity >= min, or null. */
export function bestMatch(name, candidates, getName = (c) => c.name, min = 0.75) {
  let best = null;
  let bestScore = 0;
  for (const c of candidates) {
    const s = similarity(name, getName(c));
    if (s > bestScore) {
      best = c;
      bestScore = s;
    }
  }
  return bestScore >= min ? best : null;
}
