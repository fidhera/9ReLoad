# RFC-005: 9ReLoad v1.4.0 — Combo Bridge (Green Vault Drawer), Auto-Tagging & JSON Backup

| Atribut | Detail |
| :--- | :--- |
| **ID Dokumen** | RFC-005 |
| **Proyek** | 9ReLoad — 9Router Auto-Tester & Vault |
| **Milestone** | `v1.3.2` → `v1.4.0` (Minor Release — *Backward Compatible*) |
| **Fokus Halaman** | Halaman Combo (`/dashboard/combos*`) & Popup Ekstensi (`popup/*`) |
| **Tech Stack** | Chrome Extension Manifest V3, Vanilla JS, CSS, HTML (Zero Build Step) |

---

## 1. Latar Belakang & Tujuan

Setelah mesin pengujian (`v1.2.0`) dan manajer daftar provider (`v1.3.0`–`v1.3.2`) stabil, pengguna masih harus bolak-balik antar tab *Providers* dan *Combo & Vision Adapter* untuk mengingat model mana saja yang sehat (hijau), cepat, dan cocok untuk tugas tertentu (Coding, Reasoning, Vision, atau Fast) saat merakit Combo di 9Router. Selain itu, seluruh cache model, pengaturan filter per-provider, daftar pin, arsip, dan brankas API key hanya tersimpan di profil Chrome lokal tanpa mekanisme cadangan (*backup*).

Milestone **`v1.4.0`** menutup celah tersebut dengan 3 fitur utama: **Floating Drawer Green Vault (F6)** di halaman Combo, **Auto-Tagging Kategori Model (F10)**, dan **Export/Import Backup JSON + Sinkronisasi Versi Otomatis (F12)** di Popup.

---

## 2. Ruang Lingkup & Batasan Wajib

### 2.1 In-Scope (`v1.4.0`)
* **F6:** Combo Bridge — Floating Toggle Button & Slide-Out Drawer **Green Vault** di `/dashboard/combos*` (membaca `reload_v12_model_cache` lintas semua provider secara *read-only*).
* **F10:** Auto-Tagging Kategori Model (*zero-API heuristic*) pada seluruh model hijau di Green Vault (`Fast`, `Coding`, `Reasoning`, `Vision`, `General`) lengkap dengan filter chip cepat.
* **F12:** Fitur **Export & Import Backup JSON** di jendela Popup (`popup/popup.html`, `popup/popup.js`, `popup/popup.css`) + **Sinkronisasi Versi Popup Otomatis** dari `chrome.runtime.getManifest().version`.

### 2.2 Out-of-Scope
* Tidak mengubah mesin pengujian `v1.2.0`–`v1.3.2` pada `/dashboard/providers/<slug>`.
* Tidak mengubah fitur Overview Manager `v1.3.0`–`v1.3.2` pada `/dashboard/providers`.
* Tidak mengirim data backup ke server eksternal (100% lokal di browser).

### 2.3 Hard Constraints (Aturan Teknis Mutlak)
1. **Isolasi Route Ketat:**
   * Floating Button & Drawer Green Vault (`F6`/`F10`) **HANYA** boleh dirender saat `window.location.pathname` diawali `/dashboard/combos` (`/^\/dashboard\/combos(\/|$)/`).
   * Saat pengguna berpindah keluar dari `/dashboard/combos*`, elemen drawer dan tombol pemicunya wajib langsung disembunyikan/dibersihkan tanpa memengaruhi halaman lain.
   * Sebaliknya, `#nine-reload-inline-bar`, `#nine-reload-floating-dock`, dan `#nr-providers-toolbar` tetap dilarang muncul di `/dashboard/combos*`.
2. **DILARANG Memasang `MutationObserver` Global:** Tetap gunakan *lightweight polling* SPA (`throttledScan`) eksisting di `content/content.js`.
3. **React DOM & Controlled Input Safety:**
   * Dilarang memindahkan/detach node DOM milik 9Router. Seluruh UI F6 adalah kontainer terpisah milik 9ReLoad (`#nr-combo-fab`, `#nr-combo-drawer`) yang dipasang di `document.body`.
   * Untuk aksi **"Cari di Modal Combo"** pada input pencarian modal bawaan 9Router (`input[placeholder*="Search models"]`), WAJIB mengubah nilai menggunakan native setter `Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set` diikuti `input.dispatchEvent(new Event('input', { bubbles: true }))` agar state controlled input React benar-benar terpicu.
4. **100% Inline SVG & Lifecycle Guard:**
   * Dilarang keras menggunakan teks ligature Material Symbols (`push_pin`, `delete_sweep`, `content_copy`, dll.). Gunakan inline `<svg>` mandiri melalui `NR_ICONS`.
   * Seluruh akses `chrome.storage.local` di `content/content.js` wajib dilindungi `isExtensionContextValid()` dan `try/catch` (`handleContextInvalidated`).
5. **100% Backward Compatible & Keamanan Backup:**
   * Pertahankan seluruh kunci storage eksisting: `nine_reload_vault`, `nine_reload_archive`, `reload_v12_model_cache`, `reload_v12_settings`, dan `reload_v13_providers_prefs`.
   * Ekspor `nine_reload_vault` (API Key sensitif) wajib bersifat **opt-in** (checkbox terpisah, default **tidak dicentang**) agar pengguna tidak tidak sengaja membocorkan API Key saat membagikan konfigurasi.

---

## 3. Spesifikasi Fungsional

### F6. Combo Bridge — Floating Drawer Green Vault (`/dashboard/combos*`)
* **Tombol Pemicu Melayang (`#nr-combo-fab`):**
  * Muncul di pojok kanan bawah halaman `/dashboard/combos*` bertema oranye native 9ReLoad dengan ikon SVG dan penghitung jumlah model hijau (misal: `Green Vault (12)`).
  * Mengklik tombol ini membuka/menutup panel geser kanan (`#nr-combo-drawer`, lebar ~`360px`, `z-index: 99990`, di bawah toast `99999` dan tetap nyaman dipakai berdampingan dengan modal `Add Model to Combo`).
* **Sumber Data & Penyaringan:**
  * Membaca `reload_v12_model_cache` dari `chrome.storage.local` secara *read-only* setiap kali drawer dibuka (atau saat tombol **Refresh** di header drawer diklik).
  * Mengambil seluruh entri dengan `status === 'success'` lintas semua provider.
  * Kontrol di dalam drawer:
    * **Input Pencarian:** Menyaring berdasarkan `modelId` atau `provider`.
    * **Dropdown Filter Provider:** `Semua Provider` atau pilih salah satu provider yang punya model hijau (`openrouter`, `gemini`, `opencode`, dll.).
    * **Dropdown Urutan:** `Tercepat (Latency ↑)` (default), `Terbaru Dites`, atau `Nama A–Z`.
    * **Chip Filter Kategori (F10):** `Semua`, `Fast`, `Coding`, `Reasoning`, `Vision`, `General` lengkap dengan jumlah per kategori.
* **Tampilan & Aksi per Item Model:**
  * Menampilkan nama `modelId`, badge `provider`, tag kategori F10, badge latensi (`840ms • Cepat`), dan waktu tes relatif (`5m lalu`).
  * **Tombol `Salin` (1-klik):** Menyalin `modelId` ke clipboard + menampilkan toast konfirmasi di pojok kanan bawah.
  * **Tombol `Cari` (Quick Fill ke Modal Combo):**
    * Mencari input pencarian modal `Add Model to Combo` yang sedang terbuka (`input[placeholder*="Search models"]`).
    * Jika modal sedang terbuka, otomatis mengisi kolom pencarian modal dengan nama model yang bersih (bagian setelah `/` jika perlu, atau `modelId` yang cocok dengan pencarian 9Router) via native React setter + fokus ke input tersebut, lalu memberi toast *"Model diisikan ke pencarian Combo"*.
    * Jika modal belum dibuka, otomatis menyalin `modelId` ke clipboard dan memberi toast *"Modal belum terbuka — ID model disalin ke clipboard"*.
* **Aksi Massal Header Drawer:**
  * **Tombol `Salin Semua`:** Menyalin daftar seluruh `modelId` yang sedang tampil sesuai filter aktif (dipisahkan baris baru) untuk dokumentasi atau konfigurasi cepat.
* **Empty State:** Jika belum ada model hijau di cache, tampilkan pesan ramah dengan tombol pintasan ke `/dashboard/providers`.

### F10. Auto-Tagging Kategori Model (Zero-API Heuristic)
Buat fungsi murni `detectModelTags(modelId, latencyMs)` di `content/content.js` yang menentukan 1 atau lebih tag kategori tanpa request jaringan:
* **`Reasoning`**: cocok dengan `/\b(r1|qwq|o1|o3|o4|reason|thinking|thought|deepseek-r1)\b|thinking|reason/i`
* **`Coding`**: cocok dengan `/coder|codestral|devstral|starcoder|codellama|\bcode\b|sonnet/i`
* **`Vision`**: cocok dengan `/vision|\bvl\b|omni|pixtral|llava|4o|gemini/i` (kecuali model teks murni yang jelas non-vision)
* **`Fast`**: cocok dengan `/flash|mini|nano|lite|haiku|fast|instant|turbo|\b[1-9]b\b/i` **ATAU** `(typeof latencyMs === 'number' && latencyMs > 0 && latencyMs < 1500)`
* **`General`**: fallback bila tidak ada tag spesifik di atas yang cocok.

Setiap kartu di Green Vault menampilkan maksimal 2–3 pil tag ringkas dengan warna pembeda halus dan dapat difilter 1-klik lewat bar chip F10.

### F12. Export / Import Backup JSON & Sinkronisasi Versi Popup (`popup/*`)
* **Sinkronisasi Versi Otomatis (`popup/popup.html` & `popup/popup.js`):**
  * Baca `chrome.runtime.getManifest().version` saat `DOMContentLoaded` dan perbarui seluruh elemen versi di header badge (`v1.4.0`) serta footer (`9ReLoad • Versi 1.4.0 • 9Router Proxy`) secara otomatis agar tidak pernah tertinggal lagi.
* **Tab / Panel Backup di Popup:**
  * Tambahkan tab ke-4 yang ringkas bernama **`Backup`** pada navigasi tab popup (pastikan seluruh 4 tab: `Tester`, `Vault`, `Arsip`, `Backup` muat rapi dalam 1 baris tanpa overflow/wrapping aneh).
  * **Ringkasan Data Lokal Saat Ini:** Menampilkan hitung cepat jumlah entri tersimpan di `chrome.storage.local` (jumlah model di cache, provider ter-pin, entri arsip, dan jumlah kunci di Vault).
  * **Bagian Export JSON:**
    * Checkbox **`Sertakan API Key Vault (Sensitif)`** — default **TIDAK dicentang** dengan catatan kecil *"Jangan bagikan file jika opsi ini aktif"*.
    * Tombol **`Export Backup (.json)`**: membungkus data ke format terstandar:
      ```json
      {
        "app": "9ReLoad",
        "schemaVersion": "1.4.0",
        "exportedAt": "2026-12-29T16:00:00.000Z",
        "includesVault": false,
        "data": {
          "reload_v12_model_cache": {},
          "reload_v12_settings": {},
          "reload_v13_providers_prefs": {},
          "nine_reload_archive": []
        }
      }
      ```
      *(Menyertakan `"nine_reload_vault"` hanya jika checkbox sensitif dicentang).*
    * Memicu unduhan file otomatis bernama `9reload-backup-YYYYMMDD-HHmm.json`.
  * **Bagian Import JSON:**
    * Pilihan mode import: **`Merge (Gabungkan)`** (default, mempertahankan data lama yang tidak bentrok) vs **`Replace (Timpa)`** (mengganti penuh kunci yang ada di file backup).
    * Input pilih file `.json` + validasi ketat:
      * Tolak file non-JSON, atau JSON tanpa `app === "9ReLoad"` dan `data` bertipe objek.
      * **Whitelist kunci wajib:** HANYA izinkan menulis 5 kunci resmi (`reload_v12_model_cache`, `reload_v12_settings`, `reload_v13_providers_prefs`, `nine_reload_archive`, `nine_reload_vault`). Abaikan kunci asing untuk keamanan.
      * Tampilkan dialog konfirmasi/ringkasan singkat isi file sebelum menulis ke `chrome.storage.local` (termasuk peringatan jika file mengandung `nine_reload_vault`).
      * Setelah sukses, segarkan ringkasan statistik popup dan seluruh tab (`Vault`, `Arsip`) secara langsung, lalu tampilkan status sukses di UI popup.

---

## 4. Matriks Dampak File

| File | Aksi | Cakupan Perubahan |
| :--- | :--- | :--- |
| `manifest.json` | Update | Naikkan `"version"` dari `"1.3.2"` menjadi `"1.4.0"`. |
| `content/content.js` | Update | Tambah modul Combo Bridge (`F6`: `#nr-combo-fab`, `#nr-combo-drawer`, Quick Fill modal React) & `detectModelTags()` (`F10`), terisolasi ketat pada `/dashboard/combos*` melalui `throttledScan()`. |
| `content/content.css` | Update | Tambah styling `#nr-combo-fab`, `#nr-combo-drawer`, chip filter F10, tag kategori berwarna halus, dan kartu item Green Vault bertema gelap-oranye native 9ReLoad. |
| `popup/popup.html` | Update | Tambah class penanda versi dinamis (`.js-ext-version`), rapikan 4 tab (`Tester`, `Vault`, `Arsip`, `Backup`), dan tambah markup panel Backup Export/Import (`F12`). |
| `popup/popup.js` | Update | Sinkronisasi versi dari `chrome.runtime.getManifest().version`, render statistik storage, serta logika Export JSON (dengan opt-in Vault) dan Import JSON (validasi whitelist + mode Merge/Replace). |
| `popup/popup.css` | Update | Penyesuaian lebar/padding 4 tab agar rapi dalam 1 baris serta styling panel Backup, checkbox opt-in sensitif, dan pesan status sukses/error. |

---

## 5. Kriteria Penerimaan (UAT Checklist v1.4.0)

- [ ] Di `chrome://extensions`, versi ekstensi terbaca **`1.4.0`**, dan di jendela Popup badge header serta footer otomatis menampilkan **`1.4.0`** (sinkron dinamis dari `manifest.json`).
- [ ] Di `/dashboard/combos`, tombol **`Green Vault (N)`** muncul di pojok kanan bawah dan membuka slide-out drawer berisi seluruh model hijau dari cache lintas provider; saat pindah ke `/dashboard/providers` atau `/dashboard/providers/<slug>`, tombol & drawer langsung menghilang.
- [ ] Filter pencarian, filter provider, urutan `Tercepat`, dan chip kategori **Auto-Tagging (`F10`)** menyaring daftar model hijau secara akurat dan instan.
- [ ] Klik **`Salin`** menyalin ID model ke clipboard; saat modal **`Add Model to Combo`** terbuka, klik **`Cari`** otomatis mengisi kotak `Search models...` dan langsung memicu filter daftar modal React 9Router.
- [ ] Klik **`Export Backup (.json)`** dengan checkbox Vault mati menghasilkan file JSON valid **tanpa** `nine_reload_vault`; dengan checkbox Vault menyala, `nine_reload_vault` ikut terekspor.
- [ ] Import file JSON rusak/asing ditolak dengan pesan error jelas; import file backup valid pada mode **Merge** maupun **Replace** berhasil memulihkan cache, pengaturan, pin, arsip (dan vault bila ada) dan langsung tercermin di halaman dashboard 9Router.
- [ ] Regresi aman: seluruh fitur `v1.2.0` (Smart Tester, Retry Kuning, Passive Capture) dan `v1.3.2` (Providers Overview, Active Only, Guard Test All, Lifecycle Guard) tetap berjalan normal, nol error di DevTools Console maupun `chrome://extensions/?errors`.