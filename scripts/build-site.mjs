// Build the static site for GitHub Pages:  node scripts/build-site.mjs [outDir]
//
// Copies public/ and writes the API as plain files:
//   <out>/api/list.json        the table
//   <out>/api/ipo/<id>.json    one drawer each
// Reads data from IPO_DATA_DIR (default ../data). Default outDir: ./site

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ID_RE, detailPayload, listPayload, load } from '../lib/api.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'site'));
const REFRESH_HOURS = Number(process.env.REFRESH_HOURS) || 3;

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'public'), OUT, { recursive: true });
fs.mkdirSync(path.join(OUT, 'api', 'ipo'), { recursive: true });
// No Jekyll: serve the files as they are.
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

const data = load();
const write = (rel, obj) => fs.writeFileSync(path.join(OUT, rel), JSON.stringify(obj));

write('api/list.json', listPayload(data, { mode: 'static', refreshHours: REFRESH_HOURS }));
let n = 0;
for (const ipo of data.list.ipos) {
  if (!ID_RE.test(ipo.id)) {
    console.warn(`[build] skipped id ${JSON.stringify(ipo.id)}: not a safe file name`);
    continue;
  }
  write(`api/ipo/${ipo.id}.json`, detailPayload(data, ipo.id));
  n++;
}
console.log(`[build] ${OUT}: list + ${n} IPO files`);
