// Some list pages are built in the browser by JavaScript, so plain fetch() gets an empty
// table. For those we ask headless Chrome to load the page and print the finished HTML.
// Chrome is optional: without it the archive step is skipped and the page says so.

import { execFile } from 'node:child_process';
import fs from 'node:fs';

const CANDIDATES = [
  process.env.CHROME_BIN,
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

function run(bin, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

let found;
async function chromeBin() {
  if (found !== undefined) return found;
  found = null;
  for (const bin of CANDIDATES) {
    const absolute = bin.startsWith('/') || /^[A-Z]:\\/i.test(bin);
    if (absolute && !fs.existsSync(bin)) continue;
    try {
      await run(bin, ['--version'], 10000);
      found = bin;
      break;
    } catch {
      // not installed under this name
    }
  }
  return found;
}

/** The page's HTML after its scripts have run. */
export async function renderDom(url, { waitMs = 8000, timeout = 90000 } = {}) {
  const bin = await chromeBin();
  if (!bin) throw new Error('Google Chrome not found (set CHROME_BIN). Archive of past IPOs is skipped.');
  const html = await run(
    bin,
    ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--disable-extensions', `--virtual-time-budget=${waitMs}`, '--dump-dom', url],
    timeout,
  );
  if (!html || html.length < 1000) throw new Error('Chrome returned an empty page');
  return html;
}
