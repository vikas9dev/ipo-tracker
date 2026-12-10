// Run one fetch by hand (the server also runs it on a timer):  node scripts/fetch.mjs
import { runFetch } from '../lib/fetcher.mjs';

const r = await runFetch({ log: console.log });
console.log(JSON.stringify(r, null, 2));
process.exit(r.ok ? 0 : 1);
