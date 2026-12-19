// Luxor Sandbox proof run for WEPOS Photo (Merry Shipmas Power-Up).
//
// Boots a disposable Luxor Sandbox microVM and runs the REAL WEPOS draft
// logic (this folder's worker.js, byte-for-byte, base64-carried into the
// VM) inside it: the deterministic stock-list parser on a 10-line supplier
// invoice, the /health and /api/extract routes through the Worker's own
// fetch handler, and the cost / suggested-sell totals a shop owner sees
// before approving. It also tries to fetch the live demo's /health from
// inside the VM (recorded either way; sandbox egress may be restricted).
// Prints a redacted proof JSON — session id, exit code, latency, parsed
// draft totals — and writes samples/luxor-proof.json. No key is printed
// or written to disk.
//
// Honest scope: the live app stays a Cloudflare Worker. Luxor is where
// this isolated batch verification of the draft engine runs; user traffic
// does not go through the sandbox, and photo reading is still mocked in
// the live demo (see README) — nothing here claims otherwise.
//
// Run (Node 20+):
//   npm install @luxorai/sandbox
//   LUXOR_API_KEY=lx_... node luxor-proof.mjs

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const LIVE_URL = 'https://wepos-photo.rosavo.workers.dev';

// Same 10 products as the live sample invoice, as a pasted supplier list —
// the deterministic parser path that is real today (no model involved).
export const SAMPLE_TEXT = [
  'Coca-Cola lon 330ml | 5 | thùng | 185.000',
  'Mì Hảo Hảo tôm chua cay | 10 | thùng | 98.000',
  'Đường cát trắng 1kg | 20 | bao | 21.000',
  'Sữa tươi Vinamilk 180ml | 8 | thùng | 320.000',
  'Nước suối Aquafina 500ml | 15 | thùng | 72.000',
  'Bánh Chocopie hộp 12 cái | 12 | hộp | 54.000',
  'Dầu ăn Tường An 1L | 24 | chai | 46.000',
  'Gạo ST25 5kg | 6 | bao | 145.000',
  'Cà phê G7 hộp 21 gói | 10 | hộp | 58.000',
  'Khăn giấy Bless You | 30 | gói | 9.000',
].join('\n');

// Code executed INSIDE the sandbox VM. Imports the carried-in worker.mjs
// (the exact live Worker source) and exercises it; prints one JSON line.
export const RUNNER_SOURCE = `
import worker, { parseStockText } from './worker.mjs';
const SAMPLE_TEXT = ${JSON.stringify(SAMPLE_TEXT)};
const suggestSell = (cost) => (!cost ? 0 : Math.ceil(cost * 1.2 / 500) * 500);
const items = parseStockText(SAMPLE_TEXT);
const health = await (await worker.fetch(new Request('http://x/health'), {})).json();
const sampleResp = await worker.fetch(new Request('http://x/api/extract', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ sample: true }),
}), {});
const sample = await sampleResp.json();
const textResp = await worker.fetch(new Request('http://x/api/extract', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ text: SAMPLE_TEXT }),
}), {});
const text = await textResp.json();
console.log('WEPOS_LUXOR_PROOF ' + JSON.stringify({
  parsedItems: items.length,
  firstItem: items[0] || null,
  totalCostVnd: items.reduce((s, i) => s + i.qty * i.costPrice, 0),
  totalSuggestedSellVnd: items.reduce((s, i) => s + i.qty * suggestSell(i.costPrice), 0),
  health,
  extractSampleMode: sample.mode,
  extractSampleItems: (sample.items || []).length,
  extractTextMode: text.mode,
  extractTextItems: (text.items || []).length,
}));
`;

// Bash script for the VM: decode the exact worker.js + runner, run them,
// then probe the live demo health endpoint from inside the sandbox.
export function buildVmScript(workerB64, liveUrl = LIVE_URL) {
  const runnerB64 = Buffer.from(RUNNER_SOURCE, 'utf8').toString('base64');
  return [
    'set -e',
    'cd /home/tenki 2>/dev/null || cd ~',
    'rm -rf wepos-photo-proof && mkdir wepos-photo-proof && cd wepos-photo-proof',
    `printf '%s' '${workerB64}' | base64 -d > worker.mjs`,
    `printf '%s' '${runnerB64}' | base64 -d > run.mjs`,
    'wc -c worker.mjs',
    'node run.mjs',
    `curl -s --max-time 15 -w "\\nlive-health-status: %{http_code}\\n" '${liveUrl}/health' || echo "live-health: unreachable from sandbox"`,
    'hostname; uname -sr',
  ].join('\n');
}

export function parseProofLine(stdout) {
  const line = String(stdout || '').split('\n').find((l) => l.startsWith('WEPOS_LUXOR_PROOF '));
  return line ? JSON.parse(line.slice('WEPOS_LUXOR_PROOF '.length)) : null;
}

async function main() {
  const apiKey = process.env.LUXOR_API_KEY || '';
  if (!apiKey.startsWith('lx_') && !apiKey.startsWith('tk_')) {
    console.error('LUXOR_API_KEY is not set (expected a workspace key starting with lx_).');
    console.error('Create one in the Luxor dashboard (API Keys), then:');
    console.error('  LUXOR_API_KEY=lx_... node luxor-proof.mjs');
    process.exit(2);
  }
  let sdk;
  try {
    sdk = await import('@luxorai/sandbox');
  } catch {
    console.error('Missing @luxorai/sandbox. Run: npm install @luxorai/sandbox');
    process.exit(2);
  }
  const workerB64 = readFileSync(new URL('./worker.js', import.meta.url)).toString('base64');
  const started = Date.now();
  const sandbox = new sdk.LuxorSandbox({ authToken: apiKey });
  const session = await sandbox.createAndWait({ name: 'wepos-photo-proof', cpuCores: 2, memoryMb: 4096 });
  try {
    const result = await session.exec('bash', { args: ['-lc', buildVmScript(workerB64)], timeoutMs: 180000 });
    const stdout = sdk.stdoutText(result);
    const proof = {
      source: 'luxor',
      product: 'wepos-photo',
      ranAt: new Date().toISOString(),
      sessionId: session.id || null,
      exitCode: result.exitCode,
      latencyMs: Date.now() - started,
      liveUrl: LIVE_URL,
      result: parseProofLine(stdout),
      vmOutputTail: stdout.trim().split('\n').slice(-5),
    };
    console.log(JSON.stringify(proof, null, 2));
    if (result.exitCode !== 0 || !proof.result) {
      console.error('Proof run did not complete cleanly; see output above.');
      process.exitCode = 1;
    } else {
      mkdirSync(new URL('./samples/', import.meta.url), { recursive: true });
      writeFileSync(new URL('./samples/luxor-proof.json', import.meta.url), JSON.stringify(proof, null, 2) + '\n');
    }
  } finally {
    try { if (typeof session.close === 'function') await session.close(); } catch {}
    try { if (typeof session.terminate === 'function') await session.terminate(); } catch {}
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
