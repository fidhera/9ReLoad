# RFC-004: 9ReLoad v1.3.2 — Audit Total UI Providers, Perbaikan Ikon SVG, Badge OpenCode & Sinkronisasi Cache

| Atribut | Detail |
| :--- | :--- |
| **ID Dokumen** | RFC-004 |
| **Proyek** | 9ReLoad — 9Router Auto-Tester & Vault |
| **Milestone** | `v1.3.1` → `v1.3.2` (Patch Release — *Consolidation Bugfix*) |
| **Fokus Halaman** | `/dashboard/providers` & `/dashboard/providers/<slug>` |
| **Tech Stack** | Chrome Extension Manifest V3, Vanilla JS, CSS, HTML (Zero Build Step) |

---

## 1. Latar Belakang & Tujuan

Hasil pengujian `v1.3.1` menunjukkan bug tampilan dan filter halaman `/dashboard/providers` (`B1`–`B5`) masih terjadi, ditambah temuan baru berupa teks ikon `_SWEEP`, toast `PUSH_PIN` yang menutupi header, hilangnya badge latensi di `/dashboard/providers/opencode`, serta ketidaksinkronan data `reload_v12_model_cache` (model `Disabled` tetap terhitung di Health Badge, tes ulang tidak selalu memperbarui catatan/ringkasan, dan belum ada tombol reset cache menyeluruh).

Patch **`v1.3.2`** bertujuan menuntaskan seluruh bug `B1`–`B9` sekaligus dalam satu siklus terverifikasi sebelum melanjutkan ke milestone `v1.4.0`.

---

## 2. Daftar Bug Wajib Tuntas (`B1`–`B9`)

### Kelompok A — Halaman Daftar Provider (`/dashboard/providers`)
* **B1 — Filter `Active Only` Melewatkan Status `Ready`:**
  * Periksa logika deteksi kartu aktif pada `content/content.js` terhadap struktur asli `docs/Providers.html`.
  * Kartu yang memuat teks status `connected` **ATAU** `ready` (case-insensitive) wajib dianggap **aktif** (misal `OpenCode Free` dengan `• Ready`). Hanya kartu berstatus `no connections` yang dianggap non-aktif (kecuali jika di-Pin).
  * Counter `Tampil: X / Y provider` wajib menghitung akurat semua kartu yang tidak disembunyikan.
* **B2 — Sapu Bersih Teks Ligature `PUSH_PIN` (dan Ikon Material Lainnya):**
  * Hapus **100%** kemunculan string ligature Material Icons (`push_pin`, `PUSH_PIN`, `delete_sweep`, `_SWEEP`, maupun class font Material yang tidak dimuat ekstensi) di seluruh `content/content.js` dan `content/content.css`—mencakup tombol pin kartu, label bar `Pinned Quick Access`, **Toast Notifikasi**, dan tombol toolbar detail provider.
  * Ganti seluruhnya dengan **inline `<svg>`** mandiri (`14x14px`, `currentColor`, `aria-hidden="true"`).
* **B3 — Eliminasi Ruang Kosong Grid (Horizontal & Vertikal):**
  * Audit `docs/Providers.html` untuk menemukan **direct child** sebenarnya dari kontainer CSS Grid daftar kartu.
  * Pasang class `.nr-prov-hidden { display: none !important; }` tepat pada **direct child grid** tersebut (bukan elemen dalam kartu/anchor) sehingga kartu aktif otomatis merapat ke kiri tanpa celah kolom kosong.
  * Saat `Lipat Bagian Kosong` **mati** dan sebuah kategori memiliki `0` kartu terlihat, sembunyikan elemen grid kosongnya (`.nr-prov-grid-empty { display: none !important; }`) dan sisipkan 1 baris keterangan ringkas (`.nr-empty-section-note`: *"Tidak ada provider aktif di kategori ini"*).
* **B4 — Pelipatan `Custom Providers` & Posisi Toolbar:**
  * Deteksi blok `Custom Providers` (termasuk saat masih menampilkan `No custom providers`). Saat `Active Only` dan `Lipat Bagian Kosong` sama-sama aktif serta tidak ada custom provider aktif/ter-pin, sembunyikan blok tersebut.
  * Posisikan toolbar `9ReLoad v1.3.2` (beserta bar `Pinned Quick Access`) di atas `Custom Providers`.
* **B5 — Tata Letak Kartu Provider & Health Badge:**
  * Posisikan tombol `.nr-pin-btn` (SVG `14x14px`) secara absolut di pojok kanan atas kartu (`position: absolute; top: 8px; right: 8px; width: 24px; height: 24px;`) dan beri `padding-right: 36px` pada area header kartu agar judul `OpenRouter` tidak terpotong menjadi `OpenRou...`.
  * Cegah pematahan baris status koneksi (`white-space: nowrap`).
  * Tempatkan `.nr-health-badge` pada baris baru di bagian bawah area teks kartu (`display: inline-flex; flex-wrap: nowrap; white-space: nowrap; margin-top: 6px;`) agar angka `🟢 • 🟡 • 🔴` tidak pernah terpecah 2 baris.
* **B7 — Toast Notifikasi Pin:**
  * Pindahkan posisi toast notifikasi dari kanan atas ke **pojok kanan bawah** (`position: fixed; bottom: 16px; right: 16px; z-index: 99999;`) agar tidak menutupi header (`Donate` / tombol tema).
  * Gunakan ikon pin inline `<svg>` (bukan `PUSH_PIN`) dan tampilkan **nama tampilan provider** (misal `"Claude Code"`, `"Antigravity"`), bukan slug mentah (`"claude"`).

### Kelompok B — Halaman Detail Provider (`/dashboard/providers/<slug>`)
* **B6 — Ikon Tombol `Bersihkan Merah`:**
  * Ganti teks ligature rusak `_SWEEP` / `delete_sweep` pada tombol `Bersihkan Merah` dengan inline `<svg>` ikon hapus/sapu yang bersih.
* **B8 — Badge Cache di `/dashboard/providers/opencode` & Pemetaan Slug:**
  * Audit mengapa kartu model di `/dashboard/providers/opencode` (contoh `oc/deepseek-v4.1-flash-free`, `oc/mimo-v2.6-flash-free`) tidak merender pil badge latensi & waktu relatif setelah tes maupun saat Re-Hydration. Perbaiki ekstraksi `modelId` dan titik penyisipan badge agar konsisten di seluruh provider (bukan hanya `openrouter`/`gemini`).
  * Pastikan pemetaan slug antara halaman `/dashboard/providers` dan `/dashboard/providers/<slug>` menggunakan **slug URL asli** dari atribut `href` kartu (misalnya `OpenCode Free` → `opencode`, `Gemini (AI Studio)` → `gemini`, `OpenRouter` → `openrouter`) agar Health Badge `F8` muncul akurat di kartu `OpenCode Free` dan provider lainnya.

### Kelompok C — Keandalan Memori, Sinkronisasi & Reset Cache (`B9`)
* **B9.1 — Penulisan & Penimpaan Cache yang Andal (Batch & Passive Capture):**
  * Pastikan setiap tes model—baik lewat *Batch Test* maupun klik manual 1 model (*Passive Capture*)—**selalu menimpa** entri `reload_v12_model_cache[providerSlug][modelId]` dengan `{ provider, modelId, status, httpCode, latencyMs, testedAt }` terbaru, lalu **langsung merender ulang** border warna, badge latensi/waktu, dan angka ringkasan di bar kontrol tanpa perlu refresh halaman.
  * Saat tidak sedang menjalankan batch (saat halaman dibuka/re-hydrate), ringkasan bar atas (`Sukses: X | Gagal: Y` atau `Cache: 🟢 X 🟡 Y 🔴 Z`) harus mencerminkan kondisi cache aktif provider tersebut (bukan stuck di `0`) agar konsisten dengan kartu yang tampil.
* **B9.2 — Rekonsiliasi Model `Disabled`:**
  * Saat tombol `Bersihkan Merah` menonaktifkan model di 9Router, hapus entri model yang berhasil dinonaktifkan dari `reload_v12_model_cache[providerSlug]` (data historisnya tetap aman di `nine_reload_archive` milik `v1.1.0`).
  * Dengan begitu, model yang sudah dibuang ke bagian `Disabled models` tidak lagi menggelembungkan hitungan `🔴` pada Health Badge di `/dashboard/providers`.
* **B9.3 — Perbaikan Klasifikasi Error Nested JSON (`429`/`503`):**
  * Perluas deteksi `temp_error` (Kuning) agar mengenali pesan error bertingkat seperti `HTTP 503` yang di dalamnya memuat `"code":429`, `429`, `rate-limited`, atau `temporarily rate-limited upstream`, sehingga tidak salah masuk ke merah permanen (`perm_error`).
* **B9.4 — Reset Cache Bersih (Per-Provider & Global):**
  * Verifikasi tombol **Reset Cache** di `/dashboard/providers/<slug>` benar-benar menghapus `reload_v12_model_cache[providerSlug]` di `chrome.storage.local`, mencabut seluruh class warna & badge dari DOM seketika, dan mereset counter tampilan ke `0`.
  * Tambahkan tombol **Reset Semua Cache** di toolbar `/dashboard/providers` (dengan dialog `confirm`) untuk mengosongkan seluruh `reload_v12_model_cache` dari awal dalam 1 klik, **tanpa** menyentuh Vault API Key (`nine_reload_vault`), Arsip (`nine_reload_archive`), maupun daftar Pin (`reload_v13_providers_prefs`).

---

## 3. Ruang Lingkup & Hard Constraints

* **File yang boleh diubah:** HANYA `manifest.json` (`"version": "1.3.2"`), `content/content.js`, dan `content/content.css`.
* **DILARANG mengubah:** `popup/*`, `icons/*`, `README.md`, atau file RFC lama.
* **DILARANG memasang `MutationObserver` global** pada `document.body`; tetap gunakan *lightweight polling* SPA eksisting.
* **React DOM Safety:** Dilarang memindahkan/detach node React asli; seluruh penyembunyian wajib via CSS `display: none !important`.
* **Backward Compatibility:** Data Vault API Key (`nine_reload_vault`), Arsip (`nine_reload_archive`), `reload_v12_settings`, dan `reload_v13_providers_prefs` wajib tetap utuh.

---

## 4. Kriteria Penerimaan (UAT Checklist v1.3.2)

- [ ] Tidak ada satu pun teks mentah `PUSH_PIN`, `push_pin`, `_SWEEP`, atau `delete_sweep` di seluruh halaman Providers, detail provider, bar Pin, maupun Toast.
- [ ] Klik **Reset Semua Cache** di `/dashboard/providers` mengosongkan seluruh badge cache dari awal tanpa menghapus daftar Pin maupun API Key Vault.
- [ ] Saat `Active Only` aktif, `OpenRouter`, `OpenCode Free` (`• Ready`), dan `Gemini (AI Studio)` tampil rapat tanpa celah kolom kosong (`Tampil: 3 / 61` atau sesuai aktif + pin), dan `Custom Providers` ikut terlipat jika `Lipat Bagian Kosong` aktif.
- [ ] Kartu `OpenRouter` tidak terpotong (`OpenRouter` utuh), tombol pin SVG rapi di kanan atas, dan Health Badge tampil 1 baris di bawah status koneksi.
- [ ] Toast notifikasi Pin muncul di pojok kanan bawah dengan ikon SVG dan nama provider yang rapi.
- [ ] Tes model di `/dashboard/providers/opencode` dan `/dashboard/providers/openrouter` langsung memunculkan badge latensi/waktu di kartu, menimpa cache saat dites ulang, dan angka Health Badge di `/dashboard/providers` **persis sama** dengan kartu aktif di halaman detail (model yang dibuang lewat `Bersihkan Merah` tidak lagi menambah hitungan merah).
- [ ] Error OpenRouter bertipe `HTTP 503` berisi `429` / `temporarily rate-limited` masuk ke status Kuning (`Retry Kuning`), bukan Merah.
- [ ] Lulus `node --check content/content.js` dan nol error merah di Chrome DevTools Console.