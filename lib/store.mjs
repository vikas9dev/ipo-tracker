// JSON files under data/. Bytes on disk are always JSON.stringify(obj, null, 2) + '\n'
// (UTF-8, LF) so git diffs stay small. Writes go to a temp file and are renamed in,
// so a crash mid-write never leaves half a file.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATA_DIR = process.env.IPO_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');

export const FILES = {
  ipos: 'ipos.json', // latest merged list (rebuilt each run)
  history: 'gmp_history.json', // { id: [{ t, gmp, gmpPct, sub, iwGmp }] } — cannot be rebuilt, never pruned
  details: 'details.json', // per-IPO page cache: ipowatch detail (data), ipowatch GMP page (gmpPage), chittorgarh page (cg)
  meta: 'meta.json', // last run, errors per source
  archive: 'archive.json', // chittorgarh IPO lists (rendered by headless Chrome), refreshed daily
};

export function readJson(name, fallback, dir = DATA_DIR) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw new Error(`${name} is not valid JSON: ${e.message}`);
  }
}

export function writeJson(name, obj, dir = DATA_DIR) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}
