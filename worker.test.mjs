// Offline unit tests: node worker.test.mjs
import worker, { parseStockText, normalizeItems, buildGeminiRequest } from "./worker.js";

let fails = 0;
const check = (name, ok, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, extra); if (!ok) fails++; };

// text parser: pipe format
let items = parseStockText("Mì Hảo Hảo | 10 | thùng | 98.000\nĐường cát 1kg | 20 | bao | 21.000");
check("pipe format 2 items", items.length === 2 && items[0].qty === 10 && items[0].costPrice === 98000 && items[1].unit === "bao", JSON.stringify(items));
// text parser: trailing qty+unit+price
items = parseStockText("Coca-Cola lon 330ml 5 thùng 185.000đ");
check("trailing format", items.length === 1 && items[0].name.includes("Coca-Cola") && items[0].qty === 5 && items[0].costPrice === 185000, JSON.stringify(items));
// text parser: x qty
items = parseStockText("Khăn giấy Bless You x30 9000");
check("x-qty format", items.length === 1 && items[0].qty === 30 && items[0].costPrice === 9000, JSON.stringify(items));
// empty/garbage
check("empty text -> []", parseStockText("").length === 0 && parseStockText("\n\n").length === 0);

// normalize drops nameless, coerces numbers
items = normalizeItems([{ name: " A ", qty: "3", costPrice: 1000.6 }, { name: "" }, null]);
check("normalize", items.length === 1 && items[0].name === "A" && items[0].qty === 3 && items[0].costPrice === 1001);

// gemini request shape (no network, no key)
const req = buildGeminiRequest("gemini-2.0-flash", "QUJD", "image/png");
check("gemini url", req.url.includes("gemini-2.0-flash:generateContent"));
check("gemini image part", req.body.contents[0].parts[1].inline_data.data === "QUJD");
check("gemini json schema", req.body.generationConfig.responseMimeType === "application/json");

// routes via fetch handler, mock mode (no key)
let resp = await worker.fetch(new Request("http://x/health"), {});
let body = await resp.json();
check("health mock", resp.status === 200 && body.ok && body.vision === "mock");

resp = await worker.fetch(new Request("http://x/api/extract", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ imageBase64: "QUJD", mimeType: "image/png" }),
}), {});
body = await resp.json();
check("extract mock labelled", body.mode === "mock" && body.items.length === 10 && /MẪU/.test(body.note));

resp = await worker.fetch(new Request("http://x/api/extract", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ text: "Gạo ST25 5kg | 6 | bao | 145.000" }),
}), {});
body = await resp.json();
check("extract text real parse", body.mode === "text" && body.items[0].costPrice === 145000);

// v2: one-tap sample invoice (feedback @victoria-2 14/12)
resp = await worker.fetch(new Request("http://x/api/extract", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ sample: true }),
}), {});
body = await resp.json();
check("extract sample labelled", body.mode === "sample" && body.items.length === 10 && /mẫu/.test(body.note) && body.items[0].name.includes("Coca-Cola"));

resp = await worker.fetch(new Request("http://x/"), {});
const html = await resp.text();
check("landing 200 html", resp.status === 200 && html.includes("Thêm hàng bằng ảnh"));
check("v2 sample button", html.includes('id="sampleBtn"') && html.includes("Thử hóa đơn mẫu"));
check("v2 storage note", html.includes("lưu ngay trên thiết bị này") && html.includes("không đồng bộ"));
check("v2 export/import", html.includes('id="exportJsonBtn"') && html.includes('id="exportCsvBtn"') && html.includes('id="importBtn"'));

// v3 (18/12, live): upfront mock honesty + sample-first + guards
check("v3 upfront mock banner", html.includes('id="mockBanner" style="display:block"') && html.includes("Đọc ảnh đang là MẪU (mock)") && html.includes("Photo reading is"));
check("v3 no false OCR claim", !html.includes("OCR chạy khi upload"));
check("v3 sample first + primary", html.indexOf('id="sampleBtn"') < html.indexOf('id="pickBtn"') && html.includes('class="primary" id="sampleBtn"'));
check("v3 health-gated banner", html.includes("h.vision==='gemini'"));

resp = await worker.fetch(new Request("http://x/api/extract", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ imageBase64: "A".repeat(8_000_001), mimeType: "image/png" }),
}), {});
check("v3 oversized image 413", resp.status === 413);

resp = await worker.fetch(new Request("http://x/api/extract", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ imageBase64: "QUJD", mimeType: "application/pdf" }),
}), {});
check("v3 non-image mime 415", resp.status === 415);

resp = await worker.fetch(new Request("http://x/nope"), {});
check("404", resp.status === 404);

console.log(fails ? `\n${fails} FAIL` : "\nALL PASS");
process.exit(fails ? 1 : 0);
