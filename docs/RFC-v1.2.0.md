# RFC-001: 9ReLoad v1.2.0 — Smart Tester Core (Filter, Quota Guard, Persistent Cache & Safe Cleanup)

| Atribut | Detail |
| :--- | :--- |
| **ID Dokumen** | RFC-001 |
| **Proyek** | 9ReLoad — 9Router Auto-Tester & Vault |
| **Milestone** | `v1.1.0` → `v1.2.0` (Minor Release — *Backward Compatible*) |
| **Fokus Halaman** | Halaman Detail Provider (`http://localhost:20128/dashboard/providers/<slug>`) |
| **Tech Stack** | Chrome Extension Manifest V3, Vanilla JS, CSS, HTML (Zero Build Step) |

---

## 1. Latar Belakang & Tujuan

Pada `v1.1.0`, *batch test* menguji seluruh daftar model tanpa penyaringan, baru menyimpan arsip setelah seluruh antrean selesai, tidak mewarnai ulang kartu saat pengguna kembali ke halaman provider, serta menghapus semua model merah tanpa membedakan error permanen dan error *rate limit* sementara.

Milestone **`v1.2.0`** berfokus membenahi mesin pengujian inti pada halaman detail provider agar hemat kuota *Free Tier*, tahan terhadap perpindahan tab/menu SPA, aman saat pembersihan model gagal, dan mencatat latensi tiap model.

---

## 2. Ruang Lingkup & Batasan Wajib

### 2.1 In-Scope (`v1.2.0`)
* **F1:** Smart Filter Engine (Include, Exclude, Preset, Visual Hide, Dry Run Preview)
* **F2:** Quota Protection (Strict Sequential Delay & Circuit Breaker `429`)
* **F3 + Passive Capture:** Persistent Cache (`chrome.storage.local`), Incremental Save per 1 model, Passive Capture untuk tes manual 1 model, dan DOM Re-Hydration otomatis
* **F4:** Error Classification (`success`, `temp_error`, `perm_error`) & Safe Cleanup
* **F5:** Latency Tracking (`latencyMs`) & Speed Badge
* **F9:** Tombol "Retry Yellow Only" (`temp_error` saja)

### 2.2 Out-of-Scope (Ditunda ke Milestone Berikutnya)
* Modifikasi halaman daftar provider `/dashboard/providers` (F7, F8, F11 → `v1.3.0`).
* Floating Drawer Green Vault di halaman Combo & Backup JSON di Popup (F6, F10, F12 → `v1.4.0`).
* Tidak mengubah struktur file `popup/*` pada milestone ini agar lingkup perubahan tetap terisolasi.

### 2.3 Hard Constraints (Aturan Teknis Mutlak)
1. **DILARANG Memasang `MutationObserver` Global:** Tetap patuhi *Anti-Lag Engine* `v1.1.0`. Seluruh deteksi navigasi SPA Next.js dan *re-hydration* DOM wajib menumpang pada mekanisme *lightweight polling* yang sudah ada di `content/content.js`.
2. **100% Backward Compatible:** Dilarang menghapus, menimpa, atau mengubah nama kunci `chrome.storage.local` milik `v1.1.0` (Vault API Key & Arsip/Log). Semua data baru wajib menggunakan namespace `reload_v12_*`.
3. **Anti-Collision Lock (Batch vs. Passive Capture):** Gunakan flag state (misal `isBatchRunning`) agar saat *Batch Test* sedang berjalan, *event listener* Passive Capture tidak melakukan pencatatan ganda (*double-save*) pada model yang sama.
4. **Validasi Manifest V3:** Di `manifest.json`, field `"version"` wajib angka murni `"1.2.0"` (Chrome menolak huruf seperti `-beta` di field `version`). Gunakan `"version_name"` jika ingin label tambahan.
5. **Referensi DOM:** Gunakan struktur selector dari `docs/buttontestdetail.html` dan `docs/buttonTestProvider.html` serta kode eksisting `content/content.js`.

---

## 3. Spesifikasi Fungsional

### F1. Smart Filter Engine
Tambahkan panel filter ringkas (tema oranye native 9ReLoad) di area kontrol halaman detail provider:
* **Include Keywords (comma-separated):** Hanya menguji kartu yang ID modelnya mengandung minimal salah satu kata kunci (case-insensitive). Jika kosong, semua lolos tahap Include.
* **Exclude Keywords / Blocklist (comma-separated):** Melewati kartu yang ID modelnya mengandung kata kunci terlarang.
* **Tombol Preset "Free-Tier Chat":** 1 klik mengisi Exclude dengan: `:batch,:tee,tts,transcribe,lyria,robotics,embed,live,image,audio`.
* **Toggle "Sembunyikan Non-Target":** Jika aktif, kartu model yang tidak lolos filter (Include/Exclude) disembunyikan secara visual dari DOM (`display: none`).
* **Toggle "Skip Hijau" & "Skip Blacklist Merah":** Melewati model yang di cache sudah berstatus `success` atau `perm_error`.
* **Dry Run Counter (Real-Time):** Menampilkan jumlah target sebelum tes dijalankan (misal: `Target: 14 / 340 model`).

### F2. Quota Protection (Sequential Delay & Circuit Breaker)
* **Eksekusi Sekuensial Ketat:** Maksimal 1 model dites dalam satu waktu.
* **Configurable Delay:** Input jeda antar-model dalam milidetik (`delayMs`, default global `3000`, default override Gemini `8000`, rentang `1000–30000`).
* **Circuit Breaker `429`:** Hitung error `429` berturut-turut (*consecutive*). Jika mencapai `circuitBreakerLimit` (default `2`), otomatis **PAUSE** *batch test* dan tampilkan banner/notifikasi: *"Auto-Paused: Rate limit (429) terdeteksi 2x beruntun. Tunggu sejenak lalu lanjutkan manual."* Counter di-reset ke `0` jika ada 1 model yang sukses.

### F3. Persistent Cache, Passive Capture & DOM Re-Hydration
* **Deteksi Provider Dinamis:** Ambil `<provider_slug>` secara dinamis dari URL (`window.location.pathname.split('/').filter(Boolean).pop().toLowerCase()`). Jangan *hardcode* nama provider.
* **Incremental Save:** Simpan hasil ke `reload_v12_model_cache[providerSlug][modelId]` **segera setelah setiap 1 model selesai dites** (bukan menunggu akhir batch).
* **Passive Capture (Tes Manual 1 Model):** Pasang *event delegation* (`click`) pada kontainer daftar model. Jika pengguna mengklik tombol tes bawaan 9Router secara manual (saat `isBatchRunning === false`), catat `startTime = performance.now()`, pantau kartu tersebut lewat interval ringan singkat (maksimal 60 detik / sampai status muncul), lalu simpan hasil (`status`, `httpCode`, `latencyMs`, `testedAt`) ke `reload_v12_model_cache`.
* **DOM Re-Hydration:** Saat halaman detail provider dibuka kembali atau di-refresh, fungsi polling membaca `reload_v12_model_cache[providerSlug]` dan otomatis menerapkan kelas warna border + badge status/latency/waktu relatif (misal `✓ 840ms • 10m lalu`) ke kartu model yang cocok tanpa memicu request API.
* **Kontrol Cache:** Sediakan tombol **Reset Cache Provider Ini** (menghapus entri `reload_v12_model_cache[providerSlug]` saja dan membersihkan styling kartu).

### F4. Error Classification & Safe Cleanup
* **3 Status Standar:**
  * `success` (**Hijau**): respons sukses / HTTP `200`.
  * `temp_error` (**Kuning/Oranye**): HTTP `429`, `502`, `503`, `504`, atau pesan *timeout/rate limit/unavailable*.
  * `perm_error` (**Merah**): HTTP `400`, `401`, `402`, `403`, `404`, atau pesan *invalid/not found/payment required/unsupported*.
* **Pengamanan Tombol "Bersihkan Model Gagal":**
  * Secara default, tombol ini **HANYA menghapus model berstatus `perm_error` (Merah)** dan **wajib melindungi model `temp_error` (Kuning)** agar tidak ikut terhapus.
  * Tetap mempertahankan perilaku arsip `v1.1.0` sebelum menghapus item dari 9Router.

### F5. Latency Tracking
* Ukur durasi dari klik tombol tes hingga hasil muncul menggunakan `Math.round(performance.now() - startTime)` dan simpan sebagai `latencyMs`.
* Tampilkan badge kecepatan di kartu model:
  * `< 1500 ms` → hijau muda (Cepat)
  * `1500–4000 ms` → kuning (Sedang)
  * `> 4000 ms` → oranye/merah (Lambat)

### F9. Tombol "Retry Yellow Only"
* Tombol aksi cepat di panel kontrol (menampilkan jumlah, misal `Retry Kuning (3)`).
* Membaca `reload_v12_model_cache[providerSlug]`, mengambil hanya `modelId` berstatus `temp_error`, mencocokkannya dengan kartu di DOM, lalu menjalankan tes sekuensial khusus daftar tersebut (tetap tunduk pada `delayMs` dan Circuit Breaker F2).

---

## 4. Desain Skema Penyimpanan (`chrome.storage.local`)

Menggunakan pola **`global` + `perProvider` (Override)** agar pengaturan tiap provider (misal filter `:free` di OpenRouter vs. delay `8000ms` di Gemini) tidak saling bertabrakan dan otomatis mendukung semua provider 9Router:

```json
{
  "reload_v12_model_cache": {
    "<provider_slug>": {
      "<model_id>": {
        "provider": "<provider_slug>",
        "modelId": "<model_id>",
        "status": "success | temp_error | perm_error",
        "httpCode": 200,
        "latencyMs": 840,
        "testedAt": 1798512000000
      }
    }
  },
  "reload_v12_settings": {
    "global": {
      "includeKeywords": "",
      "excludeKeywords": ":batch,:tee,tts,transcribe,lyria,robotics,embed,live,image,audio",
      "hideNonMatching": true,
      "skipAlreadyGreen": true,
      "skipPermBlacklist": true,
      "delayMs": 3000,
      "circuitBreakerLimit": 2
    },
    "perProvider": {
      "openrouter": {
        "includeKeywords": ":free",
        "delayMs": 3000
      },
      "gemini": {
        "includeKeywords": "",
        "delayMs": 8000
      }
    }
  }
}