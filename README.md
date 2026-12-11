# WarungBatik

**Toko batik online — coba pakai dulu, baru beli.**

WarungBatik adalah toko online untuk batik, kebaya dan lurik dari pengrajin
Indonesia, dibangun untuk
[HackTheFashion Global'26](https://hackthefashion-global-26.devpost.com/).
Berbeda dengan fitting room virtual biasa, ini toko sungguhan: katalog
dengan harga, keranjang belanja, dan checkout — dengan fitur **Coba Pakai**
(virtual try-on) di setiap produk, supaya pelanggan bisa melihat pakaian
tersebut di badan mereka sendiri sebelum membeli.

## Kenapa ini penting

Belanja fashion online di Indonesia itu tebak-tebakan: pembeli tidak tahu
pakaian akan terlihat seperti apa di badan mereka, dan penjual menanggung
biaya retur. Kain warisan seperti batik, kebaya dan lurik paling dirugikan —
foto produk yang datar tidak menunjukkan jatuhnya motif di badan asli.
WarungBatik memberi setiap toko kecil (UMKM) etalase yang membuat pelanggan
bisa mencoba sebelum membeli, sehingga retur berkurang dan pengrajin bisa
jualan online tanpa studio foto.

## Cara belanja

1. **Pilih produk** di katalog — Kemeja Batik Parang (Rp289.000), Kebaya
   Putih Bordir (Rp459.000), Dress Mega Mendung (Rp389.000), atau Kemeja
   Lurik Indigo (Rp189.000).
2. **Coba Pakai (opsional):** unggah foto full-body, centang persetujuan,
   dan lihat hasil before/after. Kalau cocok, pencet **Beli Produk Ini**.
3. **Keranjang:** ubah jumlah, hapus item, lihat subtotal + ongkir
   (gratis di atas Rp300.000).
4. **Checkout:** isi nama & alamat, pencet **Buat Pesanan** — kamu dapat
   nomor pesanan (mis. `WB-20261211-4821`). Ini **simulasi — tanpa
   pembayaran**: tidak ada uang yang ditarik dan tidak ada barang dikirim.

## Cara kerja try-on

Foto diri di-downscale di browser (maks. 1024px, JPEG) sebelum diunggah —
metadata foto ikut terbuang. Server mengunggah foto + foto produk ke Clothsy,
membuat try-on, polling sampai selesai, lalu menyimpan hasilnya secara lokal
supaya tetap tersedia setelah link Clothsy (24 jam) kedaluwarsa. Satu try-on
selesai memakai 1 kredit Clothsy; try-on yang gagal dikembalikan otomatis.

## Teknologi

- Node.js (v18+) dengan **zero dependencies** — hanya `http`, `fs`, `crypto`
  bawaan dan `fetch`/`FormData` global.
- Clothsy AI try-on API: `POST /images` → `POST /tryons` → poll
  `GET /tryons/{id}` → `resultUrl`.
- Keranjang disimpan di `localStorage` browser; harga & total **selalu
  dihitung ulang server** dari katalognya sendiri saat checkout — angka dari
  browser tidak dipercaya.

## Menjalankan

```bash
# 1. Set API key (dapatkan dari platform Clothsy AI / Developer API).
export CLOTHSY_API_KEY=clothsy_live_...

# 2. Jalankan server (default http://127.0.0.1:3001).
node server.js
#    atau: PORT=8080 node server.js
```

Tanpa `CLOTHSY_API_KEY`, server mencari file kredensial di
`../research_notes/hackthefashion-2026/.credentials/clothsy.json`
(tidak pernah di-commit — lihat `.gitignore`).

## API (server)

| Endpoint | Deskripsi |
|---|---|
| `GET /` | Toko (katalog, keranjang, checkout) |
| `GET /api/products` | Katalog produk + harga IDR (JSON) |
| `GET /api/health` | Health check |
| `POST /api/tryon` | Multipart: `photo` (JPEG/PNG ≤ 4 MB), `product` (id), `consent=true` → `{ ok, tryonId, resultUrl, elapsedMs, creditsUsed }` |
| `POST /api/orders` | JSON: `name`, `address`, `phone?`, `items: [{id, qty}]` → `{ ok, order }` (checkout simulasi; total dihitung server) |
| `GET /api/orders/<nomor>` | Lihat satu pesanan |
| `GET /results/<id>.jpg` | Hasil try-on yang selesai |
| `GET /products/<file>` | Foto produk |

## Privasi & persetujuan

- Try-on hanya untuk foto orang dewasa yang menyetujui (checkbox persetujuan
  wajib, dan API sendiri mensyaratkan `consent: true`).
- Foto dikirim ke layanan virtual try-on Clothsy AI untuk menghasilkan
  gambar; Clothsy menghapus file yang diunggah secara otomatis (maks. 35 hari).
- Hasil try-on adalah gambar hasil AI dan diberi label seperti itu di aplikasi.
- API key Clothsy hanya ada di sisi server — browser tidak pernah melihatnya.

## Status proyek

Dibangun 11 Des 2026 untuk HackTheFashion Global'26. Batas submit:
31 Des 2026 23:45 UTC (1 Jan 2027 06:45 WIB).

## Lisensi

MIT — lihat `LICENSE`.
