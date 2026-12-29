# RFC-003: 9ReLoad v1.3.1 — Patch Perbaikan Filter, Ikon Pin, Layout Grid & Kartu Providers

| Atribut | Detail |
| :--- | :--- |
| **ID Dokumen** | RFC-003 |
| **Proyek** | 9ReLoad — 9Router Auto-Tester & Vault |
| **Milestone** | `v1.3.0` → `v1.3.1` (Patch Release — *Backward-Compatible Bug Fix*) |
| **Fokus Halaman** | Halaman Daftar Provider (`http://localhost:20128/dashboard/providers`) |
| **Tech Stack** | Chrome Extension Manifest V3, Vanilla JS, CSS, HTML (Zero Build Step) |

---

## 1. Latar Belakang & Daftar Bug

Berdasarkan pengujian manual `v1.3.0` pada dashboard 9Router (`localhost:20128/dashboard/providers`), fitur utama (`Active Only`, `Pin`, `Health Badge`, `Guard Test All`, dan isolasi route) sudah berjalan, namun ditemukan **5 bug fungsional dan visual** yang perlu diperbaiki pada patch `v1.3.1`:

| Kode | Kategori | Deskripsi Bug |
| :--- | :--- | :--- |
| **B1** | Fungsional (Tinggi) | `OpenCode Free` (berstatus `• Ready`) ikut disembunyikan saat `Active Only` aktif (`Tampil: 2 / 61` padahal seharusnya `3 / 61`). |
| **B2** | Visual (Sedang) | Teks mentah `PUSH_PIN` muncul meluber pada setiap tombol pin di kartu provider dan di depan label `Pinned Quick Access`. |
| **B3** | Layout (Sedang) | Muncul ruang kosong horizontal (celah kolom grid di antara `OpenRouter` dan `Gemini`) saat `Active Only` aktif, serta ruang kosong vertikal besar di bawah header `OAuth Providers` saat `Lipat Bagian Kosong` tidak dicentang. |
| **B4** | Layout (Rendah–Sedang) | Section `Custom Providers` (`No custom providers`) tidak ikut terlipat meski `Active Only` dan `Lipat Bagian Kosong` sama-sama aktif; posisi toolbar juga berada di bawah blok tersebut. |
| **B5** | Visual (Sedang) | Isi kartu `OpenRouter` terdesak dan terpotong (`OpenRou...`), status `• 1 Connected` terlipat 2 baris, dan Health Badge (`🟢 6 • 🟡 0 • 🔴 8`) patah baris. |

---

## 2. Ruang Lingkup & Batasan Wajib

### 2.1 In-Scope (`v1.3.1`)
Perbaikan tuntas untuk bug **B1–B5**, penyesuaian label toolbar menjadi `9ReLoad v1.3.1`, dan kenaikan `"version"` di `manifest.json` menjadi `"1.3.1"`.

### 2.2 Out-of-Scope
* Tidak mengubah logika Smart Tester `v1.2.0` di `/dashboard/providers/<slug>`.
* Tidak menyentuh halaman Combo (`/dashboard/combos*`), folder `popup/*` (termasuk sinkronisasi angka versi popup akan dirapikan pada `v1.4.0`), `icons/*`, maupun `README.md`.
* Tidak mengubah perilaku `Guard Test All` (`F11`) yang sudah berjalan normal.

### 2.3 Hard Constraints (Aturan Teknis Mutlak)
1. **Isolasi Route Ketat:** Seluruh perubahan perilaku dan styling tetap hanya berlaku saat `window.location.pathname` tepat berada di `/dashboard/providers` (setelah memangkas trailing slash).
2. **DILARANG Memasang `MutationObserver` Global:** Tetap gunakan mekanisme *lightweight polling* yang sudah ada di `content/content.js`.
3. **React DOM Safety:** Dilarang memindahkan (*detach/reparent*) node kartu atau section asli milik React/Next.js. Gunakan CSS (`display: none !important`, `position: absolute`, dan elemen terpisah milik 9ReLoad) agar tidak memicu crash SPA (`removeChild`).
4. **Kompatibilitas Storage Penuh:** Pertahankan seluruh kunci `chrome.storage.local` eksisting (`nine_reload_vault`, `nine_reload_archive`, `reload_v12_model_cache`, `reload_v12_settings`, dan `reload_v13_providers_prefs`) tanpa mengubah strukturnya.
5. **Zero External Assets:** Jangan mengandalkan font ikon milik website host (seperti Material Symbols/Icons) atau CDN eksternal.

---

## 3. Spesifikasi Perbaikan per Bug

### B1. Deteksi Status `Ready` pada Filter `Active Only`
* Periksa fungsi penentu status aktif kartu provider di `content/content.js`.
* Perluas kondisi aktif agar mencakup kartu yang memiliki indikator koneksi maupun status **`ready`** (case-insensitive):
  * Cocokkan pola `/\bconnected\b/i` atau `/\bready\b/i` pada elemen badge/status teks kartu (hindari hanya mencocokkan kata `"connected"` atau regex angka koneksi saja).
  * Pastikan kartu yang memuat teks `no connections` tetap diklasifikasikan sebagai **tidak aktif** (kecuali jika sedang di-Pin oleh pengguna).
* Verifikasi hasil penghitung toolbar menunjukkan `Tampil: 3 / 61 provider` (atau sesuai jumlah aktif + ter-pin) saat `OpenRouter`, `OpenCode Free`, dan `Gemini (AI Studio)` terpasang.

### B2. Penggantian Teks `PUSH_PIN` dengan Inline SVG
* Hapus seluruh penggunaan string ligature ikon `push_pin` / `PUSH_PIN` di `content/content.js` (baik pada tombol pin tiap kartu provider maupun di label bar `Pinned Quick Access`).
* Ganti dengan **inline `<svg>` ikon pin** mandiri berukuran kecil (`width="14" height="14"`, `viewBox="0 0 24 24"`, `aria-hidden="true"`, style `fill`/`stroke: currentColor`) agar tampil tajam di semua browser tanpa bergantung pada font eksternal.
* Pastikan CSS `.nr-pin-btn` tidak menerapkan `text-transform: uppercase`, tidak overflow, serta menampilkan state visual berbeda saat aktif (misal terisi warna oranye saat ter-pin dan transparan/outline abu-abu saat tidak ter-pin).

### B3. Perbaikan Ruang Kosong Horizontal & Vertikal Grid
* **Celah Horizontal (antar kartu dalam 1 baris):**
  * Pastikan class `.nr-prov-hidden` memakai `display: none !important;` (bukan `visibility: hidden` atau `opacity: 0`).
  * Terapkan `.nr-prov-hidden` langsung pada **elemen anak terluar (direct child)** dari kontainer CSS Grid daftar kartu (bukan pada elemen dalam kartu/link yang menyisakan kotak grid kosong). Jika diperlukan, tambahkan aturan CSS pengaman seperti `.nr-prov-grid > :has(.nr-prov-hidden) { display: none !important; }` selama aman dan konsisten.
  * Dengan demikian, kartu aktif yang tersisa (`OpenRouter`, `OpenCode Free`, `Gemini (AI Studio)`) otomatis merapat ke kiri mengisi kolom berurutan tanpa celah kosong.
* **Celah Vertikal (saat `Lipat Bagian Kosong` tidak dicentang):**
  * Ketika jumlah kartu yang terlihat di suatu kategori (misal `OAuth Providers` atau `API Key Providers`) sama dengan `0` dan toggle `Lipat Bagian Kosong` sedang **mati**, sembunyikan elemen grid kosongnya (`.nr-prov-grid-empty { display: none !important; }`) dan sisipkan 1 baris teks keterangan ringkas milik 9ReLoad di bawah header kategori (`.nr-empty-section-note`: *"Tidak ada provider aktif di kategori ini"*).
  * Ketika toggle `Lipat Bagian Kosong` **aktif**, sembunyikan seluruh wrapper section kategori tersebut beserta notice-nya agar tidak menyisakan margin/padding kosong.

### B4. Pelipatan Section `Custom Providers` & Posisi Toolbar
* Perluas logika deteksi section kosong agar turut mengenali blok `Custom Providers` ketika tidak memiliki kartu provider aktif (misalnya masih menampilkan empty state `No custom providers`).
* Saat `Active Only` **dan** `Lipat Bagian Kosong` sama-sama aktif, sembunyikan blok `Custom Providers` (kecuali ada custom provider terhubung/ter-pin). Saat salah satu toggle dimatikan, tampilkan kembali secara normal agar tombol `+ Add Anthropic Compatible` / `+ Add OpenAI Compatible` tetap dapat diakses.
* Pindahkan titik penyisipan toolbar `9ReLoad v1.3.1` (dan bar `Pinned Quick Access`) agar berada **tepat di atas `Custom Providers`** (di bawah baris header/pencarian utama halaman Providers), sehingga posisinya tetap konsisten baik saat section terlipat maupun terbuka.

### B5. Perapian Layout Kartu Provider & Health Badge
* Jadikan wrapper kartu provider memiliki `position: relative;` (hanya bila belum `absolute`/`relative`).
* Posisikan tombol `.nr-pin-btn` secara konsisten di sudut kanan atas kartu (`position: absolute; top: 8px; right: 8px; width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center;`) dan beri `padding-right: 36px` pada area judul/konten atas agar teks judul tidak bertabrakan dengan tombol pin.
* Cegah pematahan baris aneh pada status koneksi (`• 1 Connected` / `• Ready`) dengan `white-space: nowrap`.
* Pindahkan `.nr-health-badge` ke **baris terpisah di bagian bawah area teks kartu** (bukan sejajar horizontal dengan nama provider dan status), dengan `display: inline-flex; flex-wrap: nowrap; white-space: nowrap; align-items: center; gap: 4px; margin-top: 6px; font-size: 11px;` agar teks `OpenRouter` tetap terbaca utuh dan badge `🟢 6 • 🟡 0 • 🔴 8` tampil 1 baris rapi.
* Perbarui teks versi di badge toolbar menjadi `9ReLoad v1.3.1`.

---

## 4. Matriks Dampak File

| File | Aksi | Cakupan Perubahan |
| :--- | :--- | :--- |
| `manifest.json` | Update | Naikkan `"version"` dari `"1.3.0"` menjadi `"1.3.1"`. |
| `content/content.js` | Update | Perbaiki deteksi status `Ready` (B1), ganti `push_pin` ke inline SVG (B2), targetkan `.nr-prov-hidden` ke direct grid child + collapse empty grid & notice (B3), ikutkan `Custom Providers` & pindah posisi toolbar ke atas `Custom Providers` (B4), sesuaikan penempatan `.nr-health-badge` & `.nr-pin-btn` (B5), serta perbarui teks `9ReLoad v1.3.1`. |
| `content/content.css` | Update | Styling `.nr-pin-btn` SVG absolut di kanan atas, `.nr-prov-hidden` dengan `display: none !important`, `.nr-prov-grid-empty`, `.nr-empty-section-note`, dan `.nr-health-badge` baris baru anti-wrap. |

---

## 5. Kriteria Penerimaan (UAT Checklist)

- [ ] **B1:** Saat `Active Only` dicentang, `OpenRouter`, `OpenCode Free` (`• Ready`), dan `Gemini (AI Studio)` ketiganya tetap tampil (counter menunjukkan `3 / 61` atau sesuai total aktif + pin).
- [ ] **B2:** Tidak ada lagi teks `PUSH_PIN` di seluruh kartu provider maupun di bar `Pinned Quick Access`; semuanya tampil sebagai ikon pin SVG yang rapi dan tetap berfungsi tanpa memicu navigasi halaman.
- [ ] **B3:** Tidak ada celah kolom kosong di antara kartu aktif pada baris `Free Tier Providers`; saat `Lipat Bagian Kosong` dimatikan, header `OAuth Providers` / `API Key Providers` yang kosong hanya menampilkan 1 baris keterangan tipis tanpa ruang hitam tinggi.
- [ ] **B4:** Saat `Active Only` + `Lipat Bagian Kosong` aktif, blok `Custom Providers` (`No custom providers`) ikut terlipat; toolbar `9ReLoad v1.3.1` duduk rapi di atas posisi `Custom Providers` dan seluruh fitur kembali tampil saat filter dimatikan.
- [ ] **B5:** Nama `OpenRouter` tidak terpotong menjadi `OpenRou...`, status `• 1 Connected` tidak terpecah 2 baris, dan badge `🟢 6 • 🟡 0 • 🔴 8` berada rapi dalam 1 baris di bawah status tanpa bertabrakan dengan ikon pin.
- [ ] **Regresi Aman:** `Guard Test All` tetap memunculkan konfirmasi sebelum request jalan, perpindahan SPA (`Providers` ↔ `OpenRouter` ↔ `Combo`) tetap mulus tanpa error `removeChild` di Console, dan cache model `v1.2.0` tetap utuh.