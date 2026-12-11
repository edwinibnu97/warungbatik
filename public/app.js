// WarungBatik — frontend toko. Keranjang disimpan di localStorage;
// harga & total dihitung ulang server saat checkout (client tidak dipercaya).
const $ = (s) => document.querySelector(s);
const rupiah = (n) => 'Rp' + Number(n).toLocaleString('id-ID');
const CART_KEY = 'warungbatik-cart-v1';

let PRODUCTS = [];
let SHIPPING = { freeMin: 300000, fee: 15000 };
let cart = loadCart();
let filterCat = 'Semua';
let tryonProduct = null;
let tryonBlob = null; // foto diri hasil downscale (tanpa metadata)

function loadCart() {
  try { return JSON.parse(localStorage.getItem(CART_KEY) || '[]'); } catch { return []; }
}
function saveCart() { localStorage.setItem(CART_KEY, JSON.stringify(cart)); }
function productById(id) { return PRODUCTS.find((p) => p.id === id); }

// ---------------------------------------------------------------- katalog
async function loadProducts() {
  try {
    const res = await fetch('/api/products');
    const data = await res.json();
    PRODUCTS = data.products;
    SHIPPING = { freeMin: data.freeShippingMin, fee: data.shippingFee };
    renderGrid();
  } catch (e) {
    $('#gridStatus').textContent = 'Gagal memuat katalog. Coba muat ulang halaman.';
  }
}

function renderGrid() {
  const list = PRODUCTS.filter((p) => filterCat === 'Semua' || p.category === filterCat);
  $('#gridStatus').textContent = `${list.length} produk • Harga sudah termasuk pajak • Gratis ongkir di atas ${rupiah(SHIPPING.freeMin)}`;
  $('#grid').innerHTML = list.map((p) => `
    <article class="card">
      <img src="${p.image}" alt="${p.name}" loading="lazy">
      <div class="card-body">
        <div class="card-top"><h3>${p.name}</h3>${p.badge ? `<span class="badge">${p.badge}</span>` : ''}</div>
        <p>${p.desc}</p>
        <div><span class="price">${rupiah(p.price)}</span><br><span class="stock">Stok: ${p.stock} • ${p.category}</span></div>
        <div class="card-actions">
          <button class="btn ghost" type="button" data-tryon="${p.id}">👗 Coba Pakai</button>
          <button class="btn primary" type="button" data-add="${p.id}">+ Keranjang</button>
        </div>
      </div>
    </article>`).join('');
}

$('#filters').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-cat]');
  if (!btn) return;
  filterCat = btn.dataset.cat;
  document.querySelectorAll('#filters .chip').forEach((c) => c.classList.toggle('active', c === btn));
  renderGrid();
});

$('#grid').addEventListener('click', (e) => {
  const add = e.target.closest('[data-add]');
  const tryon = e.target.closest('[data-tryon]');
  if (add) addToCart(add.dataset.add);
  if (tryon) openTryon(tryon.dataset.tryon);
});

// ---------------------------------------------------------------- keranjang
function addToCart(id, qty = 1) {
  const p = productById(id);
  if (!p) return;
  const line = cart.find((c) => c.id === id);
  const current = line ? line.qty : 0;
  if (current + qty > p.stock) { alert(`Stok ${p.name} tinggal ${p.stock}.`); return; }
  if (line) line.qty += qty; else cart.push({ id, qty });
  saveCart();
  renderCart();
}

function cartTotals() {
  let subtotal = 0, count = 0;
  for (const c of cart) {
    const p = productById(c.id);
    if (!p) continue;
    subtotal += p.price * c.qty;
    count += c.qty;
  }
  const shipping = subtotal === 0 ? 0 : (subtotal >= SHIPPING.freeMin ? 0 : SHIPPING.fee);
  return { subtotal, shipping, total: subtotal + shipping, count };
}

function renderCart() {
  const { subtotal, shipping, total, count } = cartTotals();
  $('#cartCount').textContent = count;
  const box = $('#cartItems');
  if (cart.length === 0) {
    box.innerHTML = '<p class="cart-empty">Keranjang masih kosong. Yuk, pilih batik favoritmu di katalog.</p>';
  } else {
    box.innerHTML = cart.map((c) => {
      const p = productById(c.id);
      if (!p) return '';
      return `<div class="cart-row">
        <img src="${p.image}" alt="${p.name}">
        <div class="info"><b>${p.name}</b><span>${rupiah(p.price)} × ${c.qty} = ${rupiah(p.price * c.qty)}</span><br>
          <button class="qty-btn" type="button" data-dec="${p.id}">−</button>
          <button class="qty-btn" type="button" data-inc="${p.id}">+</button>
          <button class="remove-btn" type="button" data-del="${p.id}">Hapus</button>
        </div>
      </div>`;
    }).join('');
  }
  $('#cartSummary').innerHTML = cart.length === 0 ? '' : `
    <div class="row"><span>Subtotal</span><span>${rupiah(subtotal)}</span></div>
    <div class="row"><span>Ongkir</span><span>${shipping === 0 ? 'GRATIS' : rupiah(shipping)}</span></div>
    <div class="row total"><span>Total</span><span>${rupiah(total)}</span></div>
    ${subtotal < SHIPPING.freeMin ? `<div class="row muted small"><span>Tambah ${rupiah(SHIPPING.freeMin - subtotal)} lagi untuk gratis ongkir</span></div>` : ''}`;
}

$('#cartItems').addEventListener('click', (e) => {
  const inc = e.target.closest('[data-inc]');
  const dec = e.target.closest('[data-dec]');
  const del = e.target.closest('[data-del]');
  if (inc) addToCart(inc.dataset.inc);
  if (dec) {
    const line = cart.find((c) => c.id === dec.dataset.dec);
    if (line) { line.qty -= 1; if (line.qty <= 0) cart = cart.filter((c) => c !== line); saveCart(); renderCart(); }
  }
  if (del) { cart = cart.filter((c) => c.id !== del.dataset.del); saveCart(); renderCart(); }
});

function openCart() {
  renderCart();
  $('#orderDone').hidden = true;
  $('#checkoutForm').hidden = false;
  $('#cartDrawer').classList.add('open');
  $('#cartDrawer').setAttribute('aria-hidden', 'false');
  $('#drawerScrim').hidden = false;
}
function closeCart() {
  $('#cartDrawer').classList.remove('open');
  $('#cartDrawer').setAttribute('aria-hidden', 'true');
  $('#drawerScrim').hidden = true;
}
$('#cartBtn').addEventListener('click', openCart);
$('#cartClose').addEventListener('click', closeCart);
$('#drawerScrim').addEventListener('click', closeCart);

// ---------------------------------------------------------------- checkout
$('#checkoutForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#orderMsg');
  if (cart.length === 0) { msg.textContent = 'Keranjang masih kosong.'; msg.className = 'msg err'; return; }
  const fd = new FormData(e.target);
  msg.textContent = 'Membuat pesanan…';
  msg.className = 'msg';
  try {
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: fd.get('name'), address: fd.get('address'), phone: fd.get('phone'), items: cart }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'gagal membuat pesanan');
    const o = data.order;
    cart = [];
    saveCart();
    renderCart();
    e.target.reset();
    $('#checkoutForm').hidden = true;
    const done = $('#orderDone');
    done.hidden = false;
    done.innerHTML = `<h4>✅ Pesanan berhasil dibuat!</h4>
      <p><b>Nomor pesanan: ${o.orderNumber}</b><br>
      Total: <b>${rupiah(o.total)}</b> (ongkir ${o.shipping === 0 ? 'GRATIS' : rupiah(o.shipping)})<br>
      ${o.items.map((i) => `${i.name} × ${i.qty}`).join('<br>')}<br>
      Status: ${o.status}</p>
      <p class="muted small">Ini <b>simulasi — tanpa pembayaran</b>. Tidak ada uang yang ditarik dan tidak ada barang yang dikirim. Simpan nomor pesananmu untuk demo.</p>
      <button class="btn ghost block" type="button" id="continueShopping">Lanjut Belanja</button>`;
    $('#continueShopping').addEventListener('click', closeCart);
    msg.textContent = '';
  } catch (err) {
    msg.textContent = 'Gagal: ' + err.message;
    msg.className = 'msg err';
  }
});

// ---------------------------------------------------------------- try-on
function openTryon(id) {
  tryonProduct = productById(id);
  if (!tryonProduct) return;
  tryonBlob = null;
  $('#tryonTitle').textContent = 'Coba Pakai — ' + tryonProduct.name;
  $('#tryonProductImg').src = tryonProduct.image;
  $('#tryonFile').value = '';
  $('#tryonConsent').checked = false;
  $('#tryonPreview').hidden = true;
  $('#tryonResult').hidden = true;
  $('#tryonMsg').textContent = '';
  $('#tryonGo').disabled = true;
  $('#tryonModal').hidden = false;
}
function closeTryon() { $('#tryonModal').hidden = true; }
$('#tryonClose').addEventListener('click', closeTryon);
$('#tryonModal').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeTryon(); });

function refreshTryonBtn() {
  $('#tryonGo').disabled = !(tryonBlob && $('#tryonConsent').checked);
}
$('#tryonConsent').addEventListener('change', refreshTryonBtn);

// Downscale di browser (maks 1024px, JPEG 0.85): metadata/EXIF terbuang
// karena gambar digambar ulang lewat canvas.
$('#tryonFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const msg = $('#tryonMsg');
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    tryonBlob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    const url = URL.createObjectURL(tryonBlob);
    const prev = $('#tryonPreview');
    prev.src = url;
    prev.hidden = false;
    msg.textContent = `Foto siap (${canvas.width}×${canvas.height}, sudah di-downscale, metadata dibuang).`;
    msg.className = 'msg ok';
    refreshTryonBtn();
  } catch (err) {
    msg.textContent = 'Foto tidak bisa dibaca. Coba file JPEG/PNG lain.';
    msg.className = 'msg err';
  }
});

$('#tryonGo').addEventListener('click', async () => {
  const msg = $('#tryonMsg');
  if (!tryonBlob || !tryonProduct) return;
  if (!$('#tryonConsent').checked) { msg.textContent = 'Centang persetujuan dulu.'; msg.className = 'msg err'; return; }
  const btn = $('#tryonGo');
  btn.disabled = true;
  btn.textContent = 'Memproses… (±30–60 detik)';
  msg.textContent = 'Mengunggah foto & membuat try-on…';
  msg.className = 'msg';
  try {
    const fd = new FormData();
    fd.append('photo', tryonBlob, 'person.jpg');
    fd.append('product', tryonProduct.id);
    fd.append('consent', 'true');
    const res = await fetch('/api/tryon', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'try-on gagal');
    $('#tryonBefore').src = URL.createObjectURL(tryonBlob);
    $('#tryonAfter').src = data.resultUrl;
    $('#tryonResult').hidden = false;
    msg.textContent = `Selesai dalam ${(data.elapsedMs / 1000).toFixed(0)} detik. Hasil di bawah ini adalah gambar AI.`;
    msg.className = 'msg ok';
  } catch (err) {
    msg.textContent = 'Gagal: ' + err.message;
    msg.className = 'msg err';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Coba Pakai Sekarang';
  }
});

$('#tryonBuy').addEventListener('click', () => {
  if (!tryonProduct) return;
  addToCart(tryonProduct.id);
  closeTryon();
  openCart();
});

// ---------------------------------------------------------------- init
renderCart();
loadProducts();
