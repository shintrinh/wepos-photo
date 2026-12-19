# WEPOS Photo — add products from a photo

A Vietnamese grocery shop restocking from a supplier invoice (~10 lines)
types 5 fields per product by hand. WEPOS Photo turns that into:
photograph the invoice → editable draft (selling price suggested at
cost +20%, rounded to 500đ) → approve → saved stock with totals.

**Live demo, no login:** https://wepos-photo.rosavo.workers.dev

Built for Merry Shipmas (Open build + Shelled + Luxor). Single-file
Cloudflare Worker (`worker.js`), zero dependencies.

## Honest status — photo reading is mocked right now

The live demo has **no vision key configured**, so photo reading is
**mocked**: uploading any photo returns a clearly labelled 10-item
sample draft matching `sample-invoice.png`, never a read of your photo.
This is stated before any tap (yellow banner, EN+VI), in the API
(`mode:"mock"`), and at `/health` (`{"ok":true,"app":"wepos-photo","vision":"mock"}`).

Real today, no model involved:

- **One-tap sample invoice** — the labelled sample draft through the
  full review/save flow.
- **Paste-a-list parser** — paste `Name | qty | unit | price` lines and
  a deterministic parser builds a real draft.
- **Review/save** — edit prices per row, approve, saved stock with
  total cost / expected selling value; JSON backup, CSV export, JSON
  restore. Stock lives only in the browser's localStorage on that
  device (stated in the UI) — it is a demo store, not production
  inventory.
- The old manual-entry flow stays in the app for comparison.

The Gemini vision path (JSON-schema extraction) is written and
unit-tested but **not yet tested live**: it needs a `GEMINI_API_KEY`
secret on the Worker, then a real-invoice check (Vietnamese diacritics
+ prices) before photo reading can be claimed. No real shop user yet.

## Measured before/after

Playwright, 390×844 phone viewport, same 10-product sample invoice
(`smoke-measure.js`): **62 → 6 taps, 50 → 3 fields typed,
363 → 18 characters.** Human time (~2.5–3 min → ~1 min) is a stated
model, not a measured user result. The mock draft is 100% correct, so
real OCR correction taps are not yet measured. The app times each run
(first tap → save) so real-user numbers will come from the app.

## Shelled

Built and run with Shelled agents in a separate project,
**WEPOS Photo To Products Merry** (`shelled://d0b4a77b`, 14 Dec 2026):
the preview produced a VND product draft with SKU, approve/reject flow
and JSON/CSV export, on the Free plan with no card. Shelled is the
build tool here, not a runtime dependency — the live app is a
Cloudflare Worker.

## Luxor Sandbox proof (real run, 18 Dec 2026)

`luxor-proof.mjs` boots a disposable Luxor Sandbox microVM via the
official `@luxorai/sandbox` SDK and runs the exact live `worker.js`
(byte-for-byte) inside it: the deterministic 10-line invoice parser,
the Worker's own `/health` and `/api/extract` routes (sample + text
modes), and the cost / suggested-sell totals (same `suggestSell`
formula as the live UI).

Proof run: session `01a28972-af3e-7808-9ec5-081003048c8b`, exit code
0, 2,161 ms, 10 items parsed, total cost 9,437,000 VND, total
suggested selling value 11,355,500 VND. Redacted proof (no key):
`samples/luxor-proof.json`.

Honest scope: the live app remains a Cloudflare Worker — Luxor runs
this isolated batch verification of the draft engine; user traffic
does not go through the sandbox. Fetching the live `/health` from
inside the VM was blocked by the sandbox's restricted network
(recorded in the proof; live health verified separately, HTTP 200).

## Run / test

```sh
node worker.test.mjs    # 23/23 unit tests, offline
node luxor.test.mjs     # 7/7 Luxor harness tests, offline, no key
node dev-server.mjs     # local demo at http://localhost:3211
```

Mobile smoke (390×844, needs `playwright-core` + Chromium; set
`PLAYWRIGHT_CORE` / `CHROMIUM_PATH` if they are not on the default
path), with the dev server running:

```sh
node smoke-v2.js        # 14/14: banner, sample draft, save, backup/restore
node smoke-measure.js   # before/after tap/character measurement
```

Re-run the Luxor proof (needs your own Luxor workspace key):

```sh
npm install @luxorai/sandbox
LUXOR_API_KEY=lx_... node luxor-proof.mjs
```

Deploy: `worker.js` is a standard Cloudflare Worker (`metadata.json`
carries the deploy metadata; bindings empty). To enable real photo
reading, add a `GEMINI_API_KEY` secret to the Worker — never commit a
key. Optional plain var `GEMINI_MODEL` overrides the default model.

## Files

- `worker.js` — the whole app (HTML + API), zero dependencies.
- `worker.test.mjs`, `luxor.test.mjs` — offline tests.
- `luxor-proof.mjs`, `samples/luxor-proof.json` — Luxor proof runner + result.
- `dev-server.mjs` — local server wrapping the Worker fetch handler.
- `smoke-v2.js`, `smoke-measure.js` — mobile smoke + measurement.
- `sample-invoice.html` / `.png` — self-made sample invoice (fictional
  supplier/customer, labelled as a sample; not a real invoice).
- `shot-v3-local-home.png`, `shot-v3-local-sample-draft.png` — mobile
  screenshots of the live UI (mock banner + sample draft).

## Ship log

- **v1 (14 Dec):** live no-login demo — photo → editable draft →
  approve/save, paste-a-list parser, manual flow for comparison;
  measured 62→6 taps; photo reading labelled mock. 13/13 unit.
- **v2 (14 Dec):** reviewer feedback shipped same day — one-tap sample
  invoice, device-storage note, JSON backup / CSV / restore.
  17/17 unit + 12/12 mobile smoke.
- **v3 (18 Dec, live):** honesty first — mock banner before any tap
  (EN+VI), sample button first, misleading OCR wording removed,
  oversized-image guard. 23/23 unit + 14/14 mobile smoke.
