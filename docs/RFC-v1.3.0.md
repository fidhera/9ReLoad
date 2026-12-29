# RFC-002: 9ReLoad v1.3.0 — Providers Overview Manager (Active Filter, Pin, Health Badge & Test All Guard)

| Atribut | Detail |
| :--- | :--- |
| **ID Dokumen** | RFC-002 |
| **Proyek** | 9ReLoad — 9Router Auto-Tester & Vault |
| **Milestone** | `v1.2.0` → `v1.3.0` (Minor Release — *Backward Compatible*) |
| **Fokus Halaman** | Halaman Daftar Provider (`http://localhost:20128/dashboard/providers`) |
| **Tech Stack** | Chrome Extension Manifest V3, Vanilla JS, CSS, HTML (Zero Build Step) |

---

## 1. Latar Belakang & Tujuan

Pada dashboard 9Router (`/dashboard/providers`), bagian paling atas layar didominasi oleh bagian `Custom Providers` yang kosong dan puluhan kartu `OAuth Providers` berstatus `No connections`, sehingga provider aktif pengguna (`OpenRouter`, `OpenCode Free`, `Gemini (AI Studio)`) terdorong ke bawah layar. Selain itu, kartu provider belum menampilkan ringkasan jumlah model sehat dari cache hasil tes, dan tombol bawaan `Test All` pada tiap kategori rawan terpencet secara tidak sengaja hingga memicu pengujian massal yang menghabiskan kuota *Free Tier*.

Milestone **`v1.3.0`** berfokus merapikan halaman daftar provider (`/dashboard/providers`) tanpa menyentuh logika detail provider (`v1.2.0`) maupun halaman Combo (`v1.4.0`).

---

## 2. Ruang Lingkup & Batasan Wajib

### 2.1 In-Scope (`v1.3.0`)
* **F7:** Provider Overview Filter (`Active Only`), Collapse Empty Sections, & Pin Favorite Providers
* **F8:** Health Badge Ringkas di Kartu Provider (membaca `reload_v12_model_cache`)
* **F11:** Safety Guard pada tombol bawaan `Test All`

### 2.2 Out-of-Scope
* Tidak mengubah fungsionalitas inti Smart Tester `v1.2.0` di `/dashboard/providers/<slug>`.
* Tidak menambah Floating Drawer Green Vault halaman Combo maupun Backup JSON Popup (F6, F10, F12 → `v1.4.0`).
* Tidak mengubah folder `popup/*`, `icons/*`, atau `README.md`.

### 2.3 Hard Constraints (Aturan Teknis Mutlak)
1. **Isolasi Route Ketat:** Seluruh fitur F7, F8, dan F11 **HANYA** boleh aktif saat `window.location.pathname` tepat berada di `/dashboard/providers` (setelah memangkas trailing slash). Dilarang aktif di `/dashboard/providers/<slug>` atau `/dashboard/combos`.
2. **DILARANG Memasang `MutationObserver` Global:** Tetap patuhi *Anti-Lag Engine*. Seluruh deteksi navigasi SPA Next.js dan injeksi UI pada `/dashboard/providers` wajib menumpang pada mekanisme *lightweight polling* yang sudah ada di `content/content.js`.
3. **React DOM Safety (DILARANG Memindahkan Node Asli):** Jangan pernah melepaskan (*detach/reparent*) node kartu provider asli milik React ke kontainer lain (karena dapat memicu crash Next.js `removeChild` saat navigasi SPA). Gunakan CSS (`display: none`, `order`) untuk filter/hide, dan jika membuat bar pintasan *Pinned Providers*, buat elemen baru milik 9ReLoad sendiri yang saat diklik memicu `.click()` pada kartu asli atau navigasi ke URL provider terkait.
4. **100% Backward Compatible:** Dilarang menimpa atau mengubah struktur data `v1.1.0` (`nine_reload_vault`, `nine_reload_archive`) maupun `v1.2.0` (`reload_v12_model_cache`, `reload_v12_settings`). Preferensi baru disimpan di namespace tersendiri: `reload_v13_providers_prefs`.
5. **Zero Live Network Requests:** F8 murni membaca data dari `chrome.storage.local` (`reload_v12_model_cache`), tidak boleh menembak request API apa pun.
6. **Referensi DOM:** Wajib merujuk pada `docs/Providers.html` dan `docs/buttonTestProvider.html` untuk menentukan selector kartu, label status (`Connected` / `Ready` / `No connections`), section kategori, dan tombol `Test All`.

---

## 3. Spesifikasi Fungsional

### F7. Provider Overview Filter, Collapse Empty Sections & Pin
Tambahkan satu baris toolbar ringkas bertema oranye native 9ReLoad di bagian atas halaman `/dashboard/providers`:
* **Toggle `Active Only` (Hanya Terhubung):**
  * Saat aktif, sembunyikan kartu provider yang berstatus `No connections` (gunakan class CSS `nr-prov-hidden`).
  * Tetap tampilkan kartu yang memiliki status aktif (`Connected`, `Ready`, atau memiliki koneksi > 0) **DAN** tetap tampilkan kartu yang sudah di-**Pin** oleh pengguna (meskipun belum terhubung, misalnya `Groq` atau `Ollama Local` yang ingin disiapkan nanti).
* **Toggle `Lipat Bagian Kosong` (`collapseEmptySections`):**
  * Saat `Active Only` aktif dan suatu kategori (misal `Custom Providers` atau `OAuth Providers`) memiliki `0` kartu yang terlihat, sembunyikan sementara kontainer/section kategori tersebut agar kategori aktif (`Free Tier Providers`, dll.) langsung naik ke atas layar.
  * Tampilkan indikator teks ringkas di toolbar (contoh: `Tampil: 3 / 52 provider`).
* **Fitur Pin Provider (`📌`):**
  * Pasang tombol pin mungil di sudut kartu provider. Klik pada tombol pin wajib memanggil `e.preventDefault()` dan `e.stopPropagation()` agar tidak membuka halaman detail provider.
  * Provider yang di-pin disimpan di `reload_v13_providers_prefs.pinnedProviders` (berupa array `<provider_slug>`).
  * Tampilkan bar khusus milik 9ReLoad di atas daftar kategori bernama **Pinned Quick Access** yang berisi chip/kartu mini untuk semua provider ter-pin (lengkap dengan Health Badge F8) sehingga bisa langsung diklik 1x untuk masuk ke detail provider tanpa *scroll*.

### F8. Health Badge Ringkas di Kartu Provider
* Membaca `reload_v12_model_cache` dari `chrome.storage.local` secara *read-only*.
* Mencocokkan tiap kartu provider di `/dashboard/providers` dengan `<provider_slug>` pada cache (ekstrak slug dari atribut `href` link kartu jika ada, atau normalisasi nama kartu dengan fallback mapping yang konsisten dengan slug URL 9Router, misal `Gemini (AI Studio)` → `gemini`, `OpenCode Free` → `opencode-free`, `OpenRouter` → `openrouter`).
* Menghitung jumlah model per status di provider tersebut:
  * `success` → 🟢 Hijau
  * `temp_error` → 🟡 Kuning
  * `perm_error` → 🔴 Merah
* Menyisipkan badge ringkas ke kartu provider (dan chip *Pinned Quick Access*), contoh: `🟢 6 • 🟡 0 • 🔴 8`, dengan `title` tooltip berisi waktu tes terakhir (misal `"Terakhir dites: 5m lalu"`).
* Jika suatu provider belum pernah dites (tidak ada di cache), jangan tampilkan badge agar tampilan kartu tetap bersih.

### F11. Safety Guard pada Tombol `Test All`
* Melindungi seluruh tombol `Test All` bawaan 9Router pada halaman `/dashboard/providers` (di bagian `OAuth Providers`, `Free Tier Providers`, dan `API Key Providers`).
* Gunakan *capture-phase event listener* (`document.addEventListener('click', handler, true)`) khusus saat berada di route `/dashboard/providers` dan `guardTestAll === true`.
* Jika target klik adalah tombol `Test All` (berdasarkan selector dari `docs/buttonTestProvider.html` atau teks tombol `Test All`), cegah eksekusi langsung (`e.preventDefault(); e.stopImmediatePropagation();`) dan tampilkan konfirmasi:
  > *"⚠️ Safety Guard 9ReLoad: Menjalankan 'Test All' di semua provider sekaligus berisiko menghabiskan kuota RPM/RPD Free Tier dan memicu error 429. Tetap lanjutkan?"*
* Jika pengguna memilih **OK / Lanjutkan**, aktifkan flag bypass 1 kali (*one-shot bypass*) lalu picu ulang klik ke tombol asli. Jika **Batal**, tidak ada request yang dikirim.
* Tambahkan checkbox **`Guard Test All`** di toolbar F7 agar pengguna bisa menyalakan/mematikan proteksi ini kapan saja.

---

## 4. Desain Skema Penyimpanan (`chrome.storage.local`)

Menambahkan satu namespace baru tanpa mengubah `reload_v12_*` maupun storage `v1.1.0`:

```json
{
  "reload_v13_providers_prefs": {
    "activeOnly": false,
    "collapseEmptySections": true,
    "pinnedProviders": [],
    "guardTestAll": true
  }
}