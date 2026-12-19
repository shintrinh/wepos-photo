// WEPOS Photo — add products from a photo of a supplier invoice / stock list.
// Merry Shipmas slice (Open build). Single-file Cloudflare Worker, zero deps.
//
// Extraction modes (POST /api/extract):
//   { imageBase64, mimeType } + env.GEMINI_API_KEY  -> Gemini vision, real read
//   { imageBase64, mimeType } without key           -> MOCK sample draft,
//        clearly labelled mode:"mock" (never presented as a real read)
//   { text }                                        -> deterministic parser
//        for a pasted stock list (real, no model involved)
//   { sample: true }                                -> one-tap sample invoice
//        draft (v2, feedback @victoria-2 14/12): same draft flow as a photo,
//        clearly labelled mode:"sample"
//
// Plug in the key later (secret, never in code):
//   wrangler secret put GEMINI_API_KEY   (or dashboard > Worker > Settings)
// Optional plain var GEMINI_MODEL overrides the default model id.

const SAMPLE_ITEMS = [
  { name: "Coca-Cola lon 330ml", unit: "thùng", qty: 5, costPrice: 185000 },
  { name: "Mì Hảo Hảo tôm chua cay", unit: "thùng", qty: 10, costPrice: 98000 },
  { name: "Đường cát trắng 1kg", unit: "bao", qty: 20, costPrice: 21000 },
  { name: "Sữa tươi Vinamilk 180ml", unit: "thùng", qty: 8, costPrice: 320000 },
  { name: "Nước suối Aquafina 500ml", unit: "thùng", qty: 15, costPrice: 72000 },
  { name: "Bánh Chocopie hộp 12 cái", unit: "hộp", qty: 12, costPrice: 54000 },
  { name: "Dầu ăn Tường An 1L", unit: "chai", qty: 24, costPrice: 46000 },
  { name: "Gạo ST25 5kg", unit: "bao", qty: 6, costPrice: 145000 },
  { name: "Cà phê G7 hộp 21 gói", unit: "hộp", qty: 10, costPrice: 58000 },
  { name: "Khăn giấy Bless You", unit: "gói", qty: 30, costPrice: 9000 },
];

// ---------- deterministic text-list parser (real extraction, no model) ----------
// Accepted line shapes:
//   Tên hàng | 10 | thùng | 98.000
//   Tên hàng x10 98000
//   Tên hàng 10 thùng 98.000đ
//   Tên hàng - 5 - 185000
export function parseStockText(text) {
  const items = [];
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let name = "", qty = 1, unit = "", costPrice = 0;
    if (line.includes("|")) {
      const parts = line.split("|").map((s) => s.trim());
      name = parts[0] || "";
      for (const p of parts.slice(1)) {
        const num = toNumber(p);
        if (num !== null && num >= 1000 && !costPrice) costPrice = num;
        else if (num !== null && qty === 1) qty = num;
        else if (p && !unit) unit = p;
      }
    } else {
      // trailing price = last number >= 1000 (allow 98.000 / 98,000 / 98000đ)
      const priceMatch = line.match(/(\d{1,3}(?:[.,]\d{3})+|\d{4,})\s*(?:đ|vnd)?\s*$/i);
      let rest = line;
      if (priceMatch) {
        costPrice = toNumber(priceMatch[1]) || 0;
        rest = line.slice(0, priceMatch.index).trim().replace(/[-–:]\s*$/, "").trim();
      }
      const qtyMatch = rest.match(/(?:^|\s)(?:x\s*)?(\d+)\s*([^\d\s]+)?\s*$/i);
      if (qtyMatch && qtyMatch.index > 0) {
        qty = parseInt(qtyMatch[1], 10) || 1;
        unit = (qtyMatch[2] || "").trim();
        rest = rest.slice(0, qtyMatch.index).trim().replace(/[-–:]\s*$/, "").trim();
      }
      name = rest;
    }
    if (name) items.push({ name, unit, qty, costPrice });
  }
  return items;
}

function toNumber(s) {
  const cleaned = String(s).replace(/[^\d]/g, "");
  if (!cleaned) return null;
  const n = parseInt(cleaned, 10);
  return Number.isFinite(n) ? n : null;
}

export function normalizeItems(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((it) => ({
      name: String((it && it.name) || "").trim(),
      unit: String((it && it.unit) || "").trim(),
      qty: Math.max(0, Number(it && it.qty) || 0),
      costPrice: Math.max(0, Math.round(Number(it && it.costPrice) || 0)),
    }))
    .filter((it) => it.name);
}

// ---------- Gemini vision (only when a key is configured) ----------
export function buildGeminiRequest(model, imageBase64, mimeType) {
  return {
    url: "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) + ":generateContent",
    body: {
      contents: [{
        parts: [
          { text: "Đọc hóa đơn nhập hàng / danh sách hàng trong ảnh. Trả về JSON đúng schema: mỗi dòng hàng gồm name (tên sản phẩm), unit (đơn vị tính, để trống nếu không rõ), qty (số lượng nhập), costPrice (đơn giá nhập, số nguyên VNĐ, không dấu phân cách). Chỉ lấy dòng hàng hóa, bỏ qua tổng tiền, thuế, chiết khấu, thông tin nhà cung cấp." },
          { inline_data: { mime_type: mimeType || "image/jpeg", data: imageBase64 } },
        ],
      }],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              name: { type: "STRING" },
              unit: { type: "STRING" },
              qty: { type: "NUMBER" },
              costPrice: { type: "NUMBER" },
            },
            required: ["name", "qty", "costPrice"],
          },
        },
      },
    },
  };
}

async function extractWithGemini(env, imageBase64, mimeType) {
  const model = env.GEMINI_MODEL || "gemini-2.0-flash";
  const { url, body } = buildGeminiRequest(model, imageBase64, mimeType);
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw new Error("vision API HTTP " + resp.status);
  const data = await resp.json();
  const text = (((data.candidates || [])[0] || {}).content || {}).parts?.[0]?.text || "[]";
  return { mode: "gemini", model, items: normalizeItems(JSON.parse(text)) };
}

// ---------- HTTP ----------
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status, headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);
    if (url.pathname === "/health" || url.pathname === "/api/health") {
      return json({ ok: true, app: "wepos-photo", vision: env.GEMINI_API_KEY ? "gemini" : "mock" });
    }
    if (url.pathname === "/api/extract" && request.method === "POST") {
      let payload;
      try { payload = await request.json(); } catch { return json({ error: "bad json" }, 400); }
      if (payload.sample) {
        return json({
          mode: "sample",
          note: "Hóa đơn mẫu mô phỏng 10 món tạp hóa — dữ liệu mẫu để thử luồng, không phải OCR từ ảnh thật, không phải hàng thật của tiệm. Số lượng hiển thị là mặc định mẫu.",
          items: SAMPLE_ITEMS,
        });
      }
      if (payload.text) {
        return json({ mode: "text", items: parseStockText(payload.text) });
      }
      if (payload.imageBase64) {
        // Guard the public endpoint before any vision call: reject oversized
        // payloads (~6MB image) and non-image mime types.
        if (String(payload.imageBase64).length > 8_000_000) {
          return json({ error: "image too large (max ~6MB) — please use a smaller photo" }, 413);
        }
        if (payload.mimeType && !/^image\/(jpeg|png|webp|heic|heif)$/i.test(payload.mimeType)) {
          return json({ error: "unsupported image type: " + payload.mimeType }, 415);
        }
        if (env.GEMINI_API_KEY) {
          try { return json(await extractWithGemini(env, payload.imageBase64, payload.mimeType)); }
          catch (e) { return json({ error: String(e && e.message || e) }, 502); }
        }
        return json({
          mode: "mock",
          note: "Chưa cắm API key đọc ảnh: đây là nháp MẪU khớp hóa đơn mẫu, không phải kết quả đọc từ ảnh của bạn.",
          items: SAMPLE_ITEMS,
        });
      }
      return json({ error: "need imageBase64, text or sample" }, 400);
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(HTML, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    return json({ error: "not found" }, 404);
  },
};

const HTML = `<!DOCTYPE html>
<html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WEPOS — Thêm hàng bằng ảnh hóa đơn</title>
<style>
*{box-sizing:border-box}body{font-family:system-ui,-apple-system,sans-serif;margin:0;background:#f4f6f5;color:#14201a}
header{background:#0b7a4b;color:#fff;padding:16px}header h1{font-size:20px;margin:0}
header p{margin:4px 0 0;font-size:14px;opacity:.92}
main{max-width:560px;margin:0 auto;padding:14px}
.card{background:#fff;border-radius:14px;padding:16px;margin-bottom:14px;box-shadow:0 1px 4px rgba(0,0,0,.08)}
button{font-size:16px;border:0;border-radius:12px;padding:14px 16px;cursor:pointer;width:100%;min-height:52px}
#saveBtn{position:sticky;bottom:12px;box-shadow:0 4px 14px rgba(0,0,0,.18)}
.primary{background:#0b7a4b;color:#fff;font-weight:700}.ghost{background:#e7efea;color:#0b5c39}
.row{display:flex;gap:10px}.row>*{flex:1}
input,textarea{font-size:16px;padding:11px;border:1px solid #c9d4cd;border-radius:10px;width:100%}
label{font-size:13px;color:#4a5a51;display:block;margin:8px 0 4px}
#preview{width:100%;border-radius:12px;display:none;margin-top:10px}
.banner{display:none;background:#fff3cd;border:1px solid #e6c65c;border-radius:10px;padding:10px 12px;font-size:14px;margin-bottom:12px}
.item{border:1px solid #e1e8e3;border-radius:12px;padding:10px;margin-bottom:10px}
.item .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.item .del{background:none;color:#b3261e;width:auto;padding:4px;font-size:14px}
.muted{color:#5a6b61;font-size:13px}.big{font-size:17px;font-weight:700}
#savedList div{padding:8px 0;border-bottom:1px solid #eef2ef;font-size:15px}
footer{max-width:560px;margin:0 auto;padding:0 14px 24px;color:#5a6b61;font-size:13px}
</style></head><body>
<header><h1>WEPOS — Thêm hàng bằng ảnh</h1>
<p>Chụp hóa đơn nhập hàng → kiểm tra nháp → đặt giá bán → lưu. Không cần gõ từng món.</p></header>
<main>
<div class="banner" id="mockBanner" style="display:block">⚠ <b>Đọc ảnh đang là MẪU (mock)</b> — bản demo này chưa cắm key đọc ảnh, nên chụp/tải ảnh lên cũng chỉ nhận nháp mẫu 10 món có ghi nhãn, <b>không phải</b> kết quả đọc từ ảnh của bạn. Phần thật dùng được ngay: hóa đơn mẫu 1 chạm, dán danh sách text, sửa nháp, lưu kho, sao lưu/xuất file.<br><span lang="en">Photo reading is <b>mocked</b> in this demo (no vision key configured): uploading a photo returns the labelled sample draft, not a read of your photo. Real today: one-tap sample, paste-a-list parser, draft review, save, backup/export.</span></div>

<section class="card" id="step1">
  <div class="big">1. Thử ngay (1 chạm) hoặc chụp ảnh hóa đơn</div>
  <p class="muted">Không có hóa đơn trong tay? Bấm nút xanh để xem ngay nháp 10 món mẫu chạy qua đúng luồng sửa → duyệt → lưu.</p>
  <button class="primary" id="sampleBtn">🧾 Thử hóa đơn mẫu (1 chạm, không cần ảnh)</button>
  <div style="height:10px"></div>
  <input type="file" id="photo" accept="image/*" capture="environment" style="display:none">
  <button class="ghost" id="pickBtn">📷 Chụp / chọn ảnh hóa đơn (đang mock — trả nháp mẫu)</button>
  <p class="muted">⚠ Dữ liệu mẫu mô phỏng (simulated sample), không phải OCR đọc từ ảnh thật. Chỉ khi chủ tiệm cắm key đọc ảnh (Gemini) thì ảnh tải lên mới được đọc thật; lúc đó banner vàng ở trên sẽ tự tắt (app kiểm tra /health khi mở trang).</p>
  <img id="preview" alt="Ảnh hóa đơn đã chọn">
  <div style="height:10px"></div>
  <button class="ghost" id="extractBtn" disabled>Đọc hóa đơn → tạo nháp sản phẩm</button>
  <label>Hoặc dán danh sách hàng (mỗi dòng: Tên | số lượng | đơn vị | giá nhập)</label>
  <textarea id="pasteText" rows="4" placeholder="Mì Hảo Hảo | 10 | thùng | 98.000"></textarea>
  <div style="height:8px"></div>
  <button class="ghost" id="pasteBtn">Tạo nháp từ danh sách dán</button>
  <div style="height:8px"></div>
  <button class="ghost" id="manualBtn">Nhập tay từng món (cách cũ)</button>
</section>

<section class="card" id="draftCard" style="display:none">
  <div class="big">2. Kiểm tra nháp, đặt giá bán</div>
  <p class="muted" id="draftInfo"></p>
  <div id="draftList"></div>
  <button class="ghost" id="addRowBtn">+ Thêm dòng</button>
  <div style="height:10px"></div>
  <button class="primary" id="saveBtn">✓ Duyệt và lưu vào kho</button>
  <p class="muted" id="timerInfo"></p>
</section>

<section class="card" id="manualCard" style="display:none">
  <div class="big">Nhập tay từng món</div>
  <label>Tên sản phẩm</label><input id="mName" placeholder="Ví dụ: Mì Hảo Hảo">
  <div class="row"><div><label>Số lượng</label><input id="mQty" type="number" inputmode="numeric"></div>
  <div><label>Đơn vị</label><input id="mUnit" placeholder="thùng/gói/chai"></div></div>
  <div class="row"><div><label>Giá nhập (đ)</label><input id="mCost" type="number" inputmode="numeric"></div>
  <div><label>Giá bán (đ)</label><input id="mSell" type="number" inputmode="numeric"></div></div>
  <div style="height:10px"></div>
  <button class="ghost" id="manualAddBtn">Thêm món này</button>
  <p class="muted" id="manualInfo"></p>
  <button class="primary" id="manualSaveBtn">✓ Lưu tất cả vào kho</button>
</section>

<section class="card">
  <div class="big">Kho của tiệm (đã lưu trên máy này)</div>
  <p class="muted" id="savedInfo">Chưa có sản phẩm nào.</p>
  <div id="savedList"></div>
  <p class="muted"><b>Dữ liệu lưu ở đâu?</b> Tồn kho lưu ngay trên thiết bị này, trong trình duyệt đang mở (localStorage) — không gửi lên máy chủ, không đồng bộ sang điện thoại/máy khác. Xóa dữ liệu trình duyệt hoặc đổi máy là mất kho, nên hãy sao lưu định kỳ bằng nút dưới đây.</p>
  <div class="row">
    <button class="ghost" id="exportJsonBtn">⬇ Sao lưu kho (JSON)</button>
    <button class="ghost" id="exportCsvBtn">⬇ Xuất Excel (CSV)</button>
  </div>
  <div style="height:8px"></div>
  <input type="file" id="importFile" accept=".json,application/json" style="display:none">
  <button class="ghost" id="importBtn">⬆ Khôi phục từ file sao lưu JSON</button>
  <p class="muted" id="backupInfo"></p>
</section>
</main>
<footer>WEPOS photo slice — Merry Shipmas (Open build + Shelled). Goal: a photo of a supplier invoice becomes an editable product draft; the owner sets selling prices and approves before anything is saved. Photo reading is mocked until a vision key is configured (see the yellow banner); the sample, paste-a-list parser, review/save and backup/export flows are real. Demo store: products live only in this browser on this device (localStorage) — export a JSON backup from the store card to move or restore them.</footer>
<script>
var draft=[], manual=[], startedAt=null, imageData=null, draftSource='photo';
function $(id){return document.getElementById(id)}
function fmt(n){return Number(n||0).toLocaleString('vi-VN')+'đ'}
function startTimer(){ if(!startedAt) startedAt=Date.now(); }
function suggestSell(cost){ if(!cost) return 0; return Math.ceil(cost*1.2/500)*500; }

$('pickBtn').onclick=function(){$('photo').click()};
$('photo').onchange=function(){
  var f=this.files[0]; if(!f) return; startTimer();
  var r=new FileReader();
  r.onload=function(){
    imageData={base64:String(r.result).split(',')[1], mime:f.type||'image/jpeg'};
    $('preview').src=r.result; $('preview').style.display='block';
    $('extractBtn').disabled=false;
  };
  r.readAsDataURL(f);
};
$('extractBtn').onclick=function(){
  if(!imageData) return; startTimer();
  $('extractBtn').textContent='Đang đọc hóa đơn…';
  fetch('/api/extract',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({imageBase64:imageData.base64,mimeType:imageData.mime})})
  .then(function(r){return r.json()}).then(function(d){
    $('extractBtn').textContent='Đọc hóa đơn → tạo nháp sản phẩm';
    if(d.error){alert('Không đọc được: '+d.error);return}
    if(d.mode==='mock'){$('mockBanner').style.display='block';
      $('mockBanner').textContent='⚠ Chế độ mẫu: '+d.note;}
    showDraft(d.items||[], d.mode);
  }).catch(function(e){$('extractBtn').textContent='Đọc hóa đơn → tạo nháp sản phẩm';alert('Lỗi mạng: '+e)});
};
$('sampleBtn').onclick=function(){
  startTimer();
  $('sampleBtn').textContent='Đang tạo nháp mẫu…';
  fetch('/api/extract',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({sample:true})})
  .then(function(r){return r.json()}).then(function(d){
    $('sampleBtn').textContent='🧾 Thử hóa đơn mẫu (1 chạm, không cần ảnh)';
    if(d.error){alert('Không tạo được nháp mẫu: '+d.error);return}
    $('mockBanner').style.display='block';
    $('mockBanner').textContent='⚠ DỮ LIỆU MẪU MÔ PHỎNG (simulated sample — not a real OCR run): '+d.note;
    showDraft(d.items||[],'sample');
  }).catch(function(e){$('sampleBtn').textContent='🧾 Thử hóa đơn mẫu (1 chạm, không cần ảnh)';alert('Lỗi mạng: '+e)});
};
$('pasteBtn').onclick=function(){
  startTimer();
  fetch('/api/extract',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({text:$('pasteText').value})})
  .then(function(r){return r.json()}).then(function(d){showDraft(d.items||[],'text')});
};
function showDraft(items,mode){
  draftSource=mode;
  draft=items.map(function(it){return {name:it.name,unit:it.unit||'',qty:it.qty||1,
    costPrice:it.costPrice||0,sellPrice:suggestSell(it.costPrice||0)}});
  $('draftInfo').textContent='Nháp '+draft.length+' sản phẩm ('+(mode==='sample'?'DỮ LIỆU MẪU MÔ PHỎNG — simulated, không phải OCR thật':mode==='mock'?'dữ liệu mẫu mô phỏng':mode==='text'?'từ danh sách dán':'đọc từ ảnh thật bằng Gemini — rà lại dấu tiếng Việt và giá từng dòng')+'). Số lượng = 1 là giá trị mặc định khi hóa đơn không ghi rõ, không phải số đọc từ hóa đơn — sửa lại theo hàng thật. Giá bán gợi ý = giá nhập +20%, sửa trực tiếp nếu cần.';
  renderDraft(); $('draftCard').style.display='block';
  $('draftCard').scrollIntoView({behavior:'smooth'});
}
function renderDraft(){
  var h='';
  draft.forEach(function(it,i){
    h+='<div class="item"><input data-i="'+i+'" data-k="name" value="'+esc(it.name)+'" aria-label="Tên sản phẩm">'
      +'<div class="grid">'
      +'<div><label>Số lượng (mặc định 1 nếu hóa đơn không ghi)</label><input type="number" inputmode="numeric" data-i="'+i+'" data-k="qty" value="'+it.qty+'"></div>'
      +'<div><label>Đơn vị</label><input data-i="'+i+'" data-k="unit" value="'+esc(it.unit)+'"></div>'
      +'<div><label>Giá nhập (đ)</label><input type="number" inputmode="numeric" data-i="'+i+'" data-k="costPrice" value="'+it.costPrice+'"></div>'
      +'<div><label>Giá bán (đ)</label><input type="number" inputmode="numeric" data-i="'+i+'" data-k="sellPrice" value="'+it.sellPrice+'"></div>'
      +'</div><button class="del" data-del="'+i+'">Xóa dòng này</button></div>';
  });
  $('draftList').innerHTML=h;
  Array.prototype.forEach.call(document.querySelectorAll('#draftList input'),function(inp){
    inp.oninput=function(){var i=+inp.dataset.i,k=inp.dataset.k;
      draft[i][k]=(k==='name'||k==='unit')?inp.value:(Number(inp.value)||0);};
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-del]'),function(b){
    b.onclick=function(){draft.splice(+b.dataset.del,1);renderDraft();};
  });
}
function esc(s){return String(s||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;')}
$('addRowBtn').onclick=function(){draft.push({name:'',unit:'',qty:1,costPrice:0,sellPrice:0});renderDraft();};
$('saveBtn').onclick=function(){saveProducts(draft.filter(function(it){return it.name.trim()}),draftSource);};

$('manualBtn').onclick=function(){startTimer();$('manualCard').style.display='block';$('manualCard').scrollIntoView({behavior:'smooth'});};
$('manualAddBtn').onclick=function(){
  var name=$('mName').value.trim(); if(!name){alert('Nhập tên sản phẩm trước');return}
  manual.push({name:name,qty:Number($('mQty').value)||1,unit:$('mUnit').value.trim(),
    costPrice:Number($('mCost').value)||0,sellPrice:Number($('mSell').value)||0});
  $('mName').value=$('mQty').value=$('mUnit').value=$('mCost').value=$('mSell').value='';
  $('manualInfo').textContent='Đã thêm '+manual.length+' món (chưa lưu).';
  $('mName').focus();
};
$('manualSaveBtn').onclick=function(){
  if(!manual.length){alert('Chưa thêm món nào');return}
  saveProducts(manual,'manual'); manual=[]; $('manualInfo').textContent='';
};

function saveProducts(items,source){
  if(!items.length){alert('Không có sản phẩm để lưu');return}
  var saved=[]; try{saved=JSON.parse(localStorage.getItem('wepos_products')||'[]')}catch(e){}
  items.forEach(function(it){saved.push(Object.assign({},it,{savedAt:new Date().toISOString(),source:source}))});
  localStorage.setItem('wepos_products',JSON.stringify(saved));
  var secs=startedAt?Math.round((Date.now()-startedAt)/1000):null;
  var runs=[]; try{runs=JSON.parse(localStorage.getItem('wepos_runs')||'[]')}catch(e){}
  runs.push({source:source,count:items.length,seconds:secs,at:new Date().toISOString()});
  localStorage.setItem('wepos_runs',JSON.stringify(runs));
  $('timerInfo').textContent='Đã lưu '+items.length+' sản phẩm'+(secs!==null?' trong '+secs+' giây (từ thao tác đầu tiên tới lúc lưu).':'.');
  startedAt=null; renderSaved();
  $('savedList').scrollIntoView({behavior:'smooth'});
}
function renderSaved(){
  var saved=[]; try{saved=JSON.parse(localStorage.getItem('wepos_products')||'[]')}catch(e){}
  if(!saved.length){$('savedInfo').textContent='Chưa có sản phẩm nào.';$('savedList').innerHTML='';return}
  var cost=0,sell=0;
  $('savedList').innerHTML=saved.map(function(it){
    cost+=it.qty*it.costPrice; sell+=it.qty*it.sellPrice;
    return '<div><b>'+esc(it.name)+'</b> — '+it.qty+' '+esc(it.unit)+' · nhập '+fmt(it.costPrice)+' · bán '+fmt(it.sellPrice)+'</div>';
  }).join('');
  $('savedInfo').textContent=saved.length+' sản phẩm · tổng vốn nhập '+fmt(cost)+' · giá trị bán dự kiến '+fmt(sell);
}
function downloadFile(name,content,type){
  var a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([content],{type:type}));
  a.download=name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function(){URL.revokeObjectURL(a.href)},2000);
}
function savedProducts(){
  try{return JSON.parse(localStorage.getItem('wepos_products')||'[]')}catch(e){return[]}
}
$('exportJsonBtn').onclick=function(){
  var saved=savedProducts();
  if(!saved.length){alert('Kho trống, chưa có gì để sao lưu');return}
  downloadFile('wepos-kho-sao-luu.json',JSON.stringify({app:'wepos-photo',exportedAt:new Date().toISOString(),products:saved},null,2),'application/json');
  $('backupInfo').textContent='Đã tải file sao lưu '+saved.length+' sản phẩm. Giữ file này để khôi phục hoặc chuyển máy.';
};
$('exportCsvBtn').onclick=function(){
  var saved=savedProducts();
  if(!saved.length){alert('Kho trống, chưa có gì để xuất');return}
  function cell(v){return '"'+String(v==null?'':v).replace(/"/g,'""')+'"'}
  var rows=[['Tên sản phẩm','Số lượng','Đơn vị','Giá nhập','Giá bán','Nguồn','Ngày lưu'].join(',')];
  saved.forEach(function(it){rows.push([it.name,it.qty,it.unit,it.costPrice,it.sellPrice,it.source||'',it.savedAt||''].map(cell).join(','))});
  downloadFile('wepos-kho.csv','\\uFEFF'+rows.join('\\n'),'text/csv;charset=utf-8');
  $('backupInfo').textContent='Đã xuất CSV '+saved.length+' sản phẩm, mở bằng Excel/Google Sheets.';
};
$('importBtn').onclick=function(){$('importFile').click()};
$('importFile').onchange=function(){
  var f=this.files[0]; if(!f) return;
  var r=new FileReader();
  r.onload=function(){
    try{
      var data=JSON.parse(String(r.result));
      var items=Array.isArray(data)?data:(data.products||[]);
      items=items.filter(function(it){return it&&String(it.name||'').trim()});
      if(!items.length) throw new Error('file không có sản phẩm');
      localStorage.setItem('wepos_products',JSON.stringify(items));
      renderSaved();
      $('backupInfo').textContent='Đã khôi phục '+items.length+' sản phẩm từ file sao lưu (thay kho hiện tại trên máy này).';
    }catch(e){alert('Không đọc được file sao lưu: '+e.message)}
  };
  r.readAsText(f); this.value='';
};
renderSaved();
// Honesty banner is visible by default; only a live /health saying the
// vision key is configured may hide it. If the check fails, it stays.
fetch('/health').then(function(r){return r.json()}).then(function(h){
  if(h && h.vision==='gemini'){
    $('mockBanner').style.display='none';
    $('pickBtn').textContent='📷 Chụp / chọn ảnh hóa đơn';
  }
}).catch(function(){});
</script></body></html>`;
