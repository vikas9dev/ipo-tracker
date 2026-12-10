// The two JSON payloads the page reads. The local server sends them live; the static
// build (scripts/build-site.mjs) writes them as files for GitHub Pages.

import { listingScore, longTermScore } from './score.mjs';
import { FILES, readJson } from './store.mjs';

/** IPO ids become file names in the static build, so only these characters are allowed. */
export const ID_RE = /^[a-z0-9-]+$/;

export function load(dir) {
  return {
    list: readJson(FILES.ipos, { fetchedAt: null, ipos: [] }, dir),
    history: readJson(FILES.history, {}, dir),
    details: readJson(FILES.details, {}, dir),
    meta: readJson(FILES.meta, {}, dir),
  };
}

function scored(ipo, history, cache) {
  const det = cache?.data || null;
  const iwHistory = cache?.gmpPage?.points || [];
  const ls = listingScore(ipo, { history, iwHistory, details: det });
  const lt = longTermScore(ipo, det);
  return { ls, lt, det };
}

/**
 * @param {object} data  from load()
 * @param {object} opts  mode: 'server' (has a Refresh button) or 'static'; running; refreshHours
 */
export function listPayload(data, { mode = 'server', running = false, refreshHours = 3 } = {}) {
  const { list, history, details, meta } = data;
  const ipos = list.ipos.map((ipo) => {
    const { ls, lt } = scored(ipo, history[ipo.id], details[ipo.id]);
    return {
      ...ipo,
      listingScore: { score: ls.score, verdict: ls.verdict },
      longTerm: { score: lt.score, verdict: lt.verdict },
      minInvest: ls.minInvest ?? null,
      profitAtGmp: ls.profitAtGmp ?? null,
      allotChancePct: ls.allotChancePct ?? null,
      allotBasis: ls.allotBasis ?? null,
      // Own snapshots once there are a few; before that, the source's day-by-day history.
      spark: ((history[ipo.id] || []).length >= 3 ? history[ipo.id] : details[ipo.id]?.gmpPage?.points || []).slice(-20).map((h) => h.gmp),
    };
  });
  return { fetchedAt: list.fetchedAt, meta, mode, running, refreshHours, ipos };
}

export function detailPayload(data, id) {
  const { list, history, details } = data;
  const ipo = list.ipos.find((x) => x.id === id);
  if (!ipo) return null;
  const { ls, lt, det } = scored(ipo, history[id], details[id]);
  return {
    ipo,
    listingScore: ls,
    longTerm: lt,
    history: history[id] || [],
    iwHistory: details[id]?.gmpPage?.points || [],
    cg: details[id]?.cg?.data || null,
    details: det,
    detailMeta: details[id]
      ? {
          fetchedAt: details[id].fetchedAt,
          error: details[id].error || null,
          url: details[id].url || null,
          gmpPageUrl: details[id].gmpPage?.url || null,
          cgUrl: details[id].cg?.url || ipo.cgUrl || null,
        }
      : null,
  };
}
