// Offline tests for the Luxor proof harness: node luxor.test.mjs
// (No network, no key — the real sandbox run is luxor-proof.mjs.)
import { readFileSync } from 'node:fs';
import { parseStockText } from './worker.js';
import { SAMPLE_TEXT, buildVmScript, parseProofLine, LIVE_URL } from './luxor-proof.mjs';

let fails = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'PASS' : 'FAIL', name, extra); if (!ok) fails++; };

// The invoice text the VM will parse really is the 10-product sample.
const items = parseStockText(SAMPLE_TEXT);
check('sample text parses to 10 items', items.length === 10, JSON.stringify(items[0]));
check('sample total cost 9,437,000 VND',
  items.reduce((s, i) => s + i.qty * i.costPrice, 0) === 9437000);

// VM script carries the exact worker source and runs it; no key inside.
const workerB64 = readFileSync(new URL('./worker.js', import.meta.url)).toString('base64');
const script = buildVmScript(workerB64);
check('vm script decodes worker + runner and runs node',
  script.includes('base64 -d > worker.mjs') && script.includes('node run.mjs'));
check('vm script probes live health', script.includes(LIVE_URL + '/health'));
check('vm script contains no api key', !/lx_[A-Za-z0-9]|tk_[A-Za-z0-9]/.test(script));

// Proof line round-trips out of VM stdout.
const fake = 'noise\nWEPOS_LUXOR_PROOF {"parsedItems":10}\nwepos-photo-proof\n';
check('parseProofLine extracts result', parseProofLine(fake)?.parsedItems === 10);
check('parseProofLine null on missing line', parseProofLine('nothing') === null);

console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
process.exit(fails ? 1 : 0);
