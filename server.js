// WarungBatik — toko online batik, kebaya & lurik dengan "Coba Pakai" (virtual try-on)
// Node.js, zero dependencies. Dibangun untuk HackTheFashion Global'26.
// Alur belanja: katalog -> keranjang (client-side) -> checkout simulasi (server
// menghitung total dari harga katalognya sendiri, tidak percaya harga dari client).
// Alur try-on: browser upload foto (sudah di-downscale, tanpa metadata) ->
// server upload ke Clothsy -> POST /tryons -> poll -> simpan hasil lokal.
// API key Clothsy TIDAK PERNAH keluar dari server ini.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const PRODUCTS_DIR = path.join(PUBLIC_DIR, 'products');
const RESULTS_DIR = path.join(__dirname, 'results');
const ORDERS_DIR = path.join(__dirname, 'orders');
const CLOTHSY_BASE = 'https://api.clothsyai.fabricvton.com/api/v1';
const MAX_PHOTO_BYTES = 4 * 1024 * 1024; // batas Clothsy per gambar
const POLL_INTERVAL_MS = 3000;
const POLL_TIMEOUT_MS = 120000;
const FREE_SHIPPING_MIN = 300000; // gratis ongkir di atas Rp300.000
const SHIPPING_FEE = 15000;

fs.mkdirSync(RESULTS_DIR, { recursive: true });
fs.mkdirSync(ORDERS_DIR, { recursive: true });

// ---------------------------------------------------------------- API key
function loadApiKey() {
  if (process.env.CLOTHSY_API_KEY) return process.env.CLOTHSY_API_KEY.trim();
  const candidates = [
    path.join(__dirname, '..', '..', 'research_notes', 'hackthefashion-2026', '.credentials', 'clothsy.json'),
    path.join(process.env.HOME || '', 'workspace', 'research_notes', 'hackthefashion-2026', '.credentials', 'clothsy.json'),
  ];
  for (const p of candidates) {
    try {
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (data.api_key) return String(data.api_key).trim();
    } catch { /* coba berikutnya */ }
  }
  return '';
}
const API_KEY = loadApiKey();
if (!API_KEY) {
  console.error('ERROR: Clothsy API key tidak ditemukan. Set CLOTHSY_API_KEY atau letakkan file kredensial di ../research_notes/hackthefashion-2026/.credentials/clothsy.json');
  process.exit(1);
}

// ---------------------------------------------------------------- katalog
// Harga dalam IDR. Server adalah sumber kebenaran harga — checkout menghitung
// ulang total dari katalog ini, bukan dari angka yang dikirim browser.
const PRODUCTS = [
  { id: 'batik-parang', name: 'Kemeja Batik Parang', desc: 'Batik parang cokelat & krem, lengan panjang, katun primisima. Pria.', category: 'Pria', file: 'batik-parang.jpg', title: 'Batik parang shirt', price: 289000, stock: 12, badge: 'Terlaris' },
  { id: 'kebaya-putih', name: 'Kebaya Putih Bordir', desc: 'Kebaya brokat putih bordir bunga, kancing mutiara. Wanita.', category: 'Wanita', file: 'kebaya-putih.jpg', title: 'White lace kebaya blouse', price: 459000, stock: 8, badge: 'Premium' },
  { id: 'dress-mega-mendung', name: 'Dress Mega Mendung', desc: 'Dress midi batik mega mendung biru, lengan pendek. Wanita.', category: 'Wanita', file: 'dress-mega-mendung.jpg', title: 'Blue mega mendung batik dress', price: 389000, stock: 10, badge: '' },
  { id: 'lurik-indigo', name: 'Kemeja Lurik Indigo', desc: 'Kemeja lurik tenun indigo garis halus, lengan pendek. Pria.', category: 'Pria', file: 'lurik-indigo.jpg', title: 'Indigo lurik striped shirt', price: 189000, stock: 15, badge: 'Harga Hemat' },
];
const PRODUCT_BY_ID = Object.fromEntries(PRODUCTS.map((p) => [p.id, p]));

function publicProduct(p) {
  const { title, ...pub } = p; // title hanya untuk prompt try-on, bukan untuk etalase
  return { ...pub, image: `/products/${p.file}` };
}

// ---------------------------------------------------------------- pesanan
const orders = new Map(); // orderNumber -> order (juga dicatat ke orders/orders.jsonl)

function makeOrderNumber() {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `WB-${ymd}-${String(Math.floor(1000 + Math.random() * 9000))}`;
}

function validateItems(items) {
  if (!Array.isArray(items) || items.length === 0) return { error: 'keranjang kosong' };
  if (items.length > 20) return { error: 'terlalu banyak item' };
  const lines = [];
  let subtotal = 0;
  for (const it of items) {
    const p = PRODUCT_BY_ID[it && it.id];
    const qty = Number(it && it.qty);
    if (!p) return { error: `produk tidak dikenal: ${it && it.id}` };
    if (!Number.isInteger(qty) || qty < 1 || qty > 5) return { error: `jumlah tidak valid untuk ${p.name}` };
    if (qty > p.stock) return { error: `stok ${p.name} tinggal ${p.stock}` };
    lines.push({ id: p.id, name: p.name, price: p.price, qty, lineTotal: p.price * qty });
    subtotal += p.price * qty;
  }
  const shipping = subtotal >= FREE_SHIPPING_MIN ? 0 : SHIPPING_FEE;
  return { lines, subtotal, shipping, total: subtotal + shipping };
}

// ---------------------------------------------------------------- Clothsy
async function clothsyUpload(buffer, filename, contentType) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: contentType }), filename);
  const res = await fetch(`${CLOTHSY_BASE}/images`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}` },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`upload gagal (${res.status} ${data.code || 'unknown'})`);
  return data.id;
}

async function clothsyCreateTryon(personImageId, garmentImageId, title) {
  const res = await fetch(`${CLOTHSY_BASE}/tryons`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      'Idempotency-Key': crypto.randomUUID(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ personImageId, garmentImageId, title, consent: true }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`try-on gagal (${res.status} ${data.code || 'unknown'})`);
  return data; // { id, status: 'pending', pollUrl }
}

async function clothsyPoll(tryonId) {
  const started = Date.now();
  while (Date.now() - started < POLL_TIMEOUT_MS) {
    const res = await fetch(`${CLOTHSY_BASE}/tryons/${tryonId}`, {
      headers: { Authorization: `Bearer ${API_KEY}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`poll gagal (${res.status} ${data.code || 'unknown'})`);
    if (data.status === 'success') return data;
    if (data.status === 'failed') throw new Error('try-on gagal di sisi Clothsy (kredit dikembalikan otomatis)');
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  throw new Error('try-on timeout setelah 120 detik');
}

// ---------------------------------------------------------------- multipart
function parseMultipart(body, boundary) {
  const parts = [];
  const sep = Buffer.from(`--${boundary}`);
  let start = body.indexOf(sep);
  while (start !== -1) {
    const next = body.indexOf(sep, start + sep.length);
    if (next === -1) break;
    const chunk = body.subarray(start + sep.length, next);
    const headerEnd = chunk.indexOf('\r\n\r\n');
    if (headerEnd !== -1) {
      const headers = chunk.subarray(0, headerEnd).toString('utf8');
      let data = chunk.subarray(headerEnd + 4);
      if (data.length >= 2 && data[data.length - 2] === 13 && data[data.length - 1] === 10) {
        data = data.subarray(0, data.length - 2);
      }
      const nameMatch = headers.match(/name="([^"]+)"/);
      const fileMatch = headers.match(/filename="([^"]*)"/);
      const typeMatch = headers.match(/Content-Type:\s*([^\r\n]+)/i);
      parts.push({
        name: nameMatch ? nameMatch[1] : '',
        filename: fileMatch ? fileMatch[1] : '',
        contentType: typeMatch ? typeMatch[1].trim() : '',
        data,
      });
    }
    start = next;
  }
  return parts;
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) { reject(new Error('request terlalu besar')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------- helpers
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function sendFile(res, filePath, contentType) {
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': data.length });
    res.end(data);
  });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

function safeJoin(dir, name) {
  const p = path.join(dir, name);
  return p.startsWith(dir) ? p : null;
}

let lastTryonAt = 0;

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = url.pathname;

    if (req.method === 'GET' && pathname === '/') return sendFile(res, path.join(PUBLIC_DIR, 'index.html'), MIME['.html']);
    if (req.method === 'GET' && pathname === '/style.css') return sendFile(res, path.join(PUBLIC_DIR, 'style.css'), MIME['.css']);
    if (req.method === 'GET' && pathname === '/app.js') return sendFile(res, path.join(PUBLIC_DIR, 'app.js'), MIME['.js']);
    if (req.method === 'GET' && pathname === '/api/products') return sendJson(res, 200, { products: PRODUCTS.map(publicProduct), freeShippingMin: FREE_SHIPPING_MIN, shippingFee: SHIPPING_FEE });
    if (req.method === 'GET' && pathname === '/api/health') return sendJson(res, 200, { ok: true, products: PRODUCTS.length });
    if (req.method === 'GET' && pathname.startsWith('/products/')) {
      const f = safeJoin(PRODUCTS_DIR, decodeURIComponent(pathname.slice('/products/'.length)));
      if (!f) { res.writeHead(400); return res.end('bad path'); }
      return sendFile(res, f, MIME[path.extname(f)] || 'application/octet-stream');
    }
    if (req.method === 'GET' && pathname.startsWith('/results/')) {
      const f = safeJoin(RESULTS_DIR, decodeURIComponent(pathname.slice('/results/'.length)));
      if (!f) { res.writeHead(400); return res.end('bad path'); }
      return sendFile(res, f, MIME[path.extname(f)] || 'application/octet-stream');
    }
    if (req.method === 'GET' && pathname.startsWith('/api/orders/')) {
      const n = decodeURIComponent(pathname.slice('/api/orders/'.length));
      const order = orders.get(n);
      if (!order) return sendJson(res, 404, { ok: false, error: 'pesanan tidak ditemukan' });
      return sendJson(res, 200, { ok: true, order });
    }

    // --- checkout simulasi: tanpa pembayaran, tanpa kartu ---
    if (req.method === 'POST' && pathname === '/api/orders') {
      const body = await readBody(req, 64 * 1024);
      let payload;
      try { payload = JSON.parse(body.toString('utf8')); } catch { return sendJson(res, 400, { ok: false, error: 'body JSON tidak valid' }); }
      const name = String(payload.name || '').trim();
      const address = String(payload.address || '').trim();
      const phone = String(payload.phone || '').trim();
      if (name.length < 3) return sendJson(res, 400, { ok: false, error: 'nama wajib diisi (min. 3 karakter)' });
      if (address.length < 10) return sendJson(res, 400, { ok: false, error: 'alamat wajib diisi (min. 10 karakter)' });
      if (phone && !/^[0-9+\s-]{9,15}$/.test(phone)) return sendJson(res, 400, { ok: false, error: 'nomor HP/WhatsApp tidak valid' });
      const calc = validateItems(payload.items);
      if (calc.error) return sendJson(res, 400, { ok: false, error: calc.error });

      const orderNumber = makeOrderNumber();
      const order = {
        orderNumber, status: 'simulasi — menunggu konfirmasi penjual',
        customer: { name, address, phone: phone || null },
        items: calc.lines, subtotal: calc.subtotal, shipping: calc.shipping,
        total: calc.total, payment: 'SIMULASI — tanpa pembayaran',
        createdAt: new Date().toISOString(),
      };
      orders.set(orderNumber, order);
      fs.appendFileSync(path.join(ORDERS_DIR, 'orders.jsonl'), JSON.stringify(order) + '\n');
      return sendJson(res, 201, { ok: true, order });
    }

    // --- try-on untuk satu produk toko ---
    if (req.method === 'POST' && pathname === '/api/tryon') {
      const ct = req.headers['content-type'] || '';
      const m = ct.match(/multipart\/form-data;\s*boundary=(.+)/);
      if (!m) return sendJson(res, 400, { ok: false, error: 'expected multipart form data' });
      const body = await readBody(req, 6 * 1024 * 1024);
      const parts = parseMultipart(body, m[1].replace(/"/g, ''));
      const fields = {};
      let photo = null;
      for (const p of parts) {
        if (p.filename) photo = p;
        else fields[p.name] = p.data.toString('utf8');
      }
      if (fields.consent !== 'true' && fields.consent !== 'on') {
        return sendJson(res, 400, { ok: false, error: 'consent wajib: orang di foto harus dewasa dan menyetujui try-on' });
      }
      const product = PRODUCT_BY_ID[fields.product];
      if (!product) return sendJson(res, 400, { ok: false, error: 'produk tidak dikenal' });
      if (!photo || photo.data.length === 0) return sendJson(res, 400, { ok: false, error: 'foto belum diunggah' });
      if (photo.data.length > MAX_PHOTO_BYTES) return sendJson(res, 413, { ok: false, error: 'foto lebih dari 4 MB' });
      const isJpeg = photo.data[0] === 0xff && photo.data[1] === 0xd8;
      const isPng = photo.data[0] === 0x89 && photo.data[1] === 0x50;
      if (!isJpeg && !isPng) return sendJson(res, 400, { ok: false, error: 'foto harus JPEG atau PNG' });
      const contentType = isJpeg ? 'image/jpeg' : 'image/png';

      // Clothsy: maks 12 try-on/menit per akun — beri jeda kecil.
      const now = Date.now();
      const wait = 5000 - (now - lastTryonAt);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));

      const t0 = Date.now();
      const personId = await clothsyUpload(photo.data, 'person.jpg', contentType);
      const garmentBuf = fs.readFileSync(path.join(PRODUCTS_DIR, product.file));
      const garmentId = await clothsyUpload(garmentBuf, product.file, 'image/jpeg');
      const created = await clothsyCreateTryon(personId, garmentId, product.title);
      lastTryonAt = Date.now();
      const done = await clothsyPoll(created.id);

      // Unduh hasil agar tetap tersedia setelah link Clothsy (24 jam) kedaluwarsa.
      const imgRes = await fetch(done.resultUrl);
      if (!imgRes.ok) throw new Error('gagal mengunduh hasil try-on');
      const imgBuf = Buffer.from(await imgRes.arrayBuffer());
      const fileName = `${created.id}.jpg`;
      fs.writeFileSync(path.join(RESULTS_DIR, fileName), imgBuf);

      return sendJson(res, 200, {
        ok: true,
        tryonId: created.id,
        resultUrl: `/results/${fileName}`,
        product: product.id,
        elapsedMs: Date.now() - t0,
        creditsUsed: 1,
      });
    }

    res.writeHead(404);
    res.end('not found');
  } catch (err) {
    console.error('error:', err.message);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: err.message || 'server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`WarungBatik running at http://${HOST}:${PORT}`);
  console.log(`Products: ${PRODUCTS.length} — API key loaded: ${API_KEY ? 'yes' : 'no'}`);
});
