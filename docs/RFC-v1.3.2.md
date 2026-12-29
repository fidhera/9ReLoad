# RFC-004: 9ReLoad v1.3.2 — Audit Total UI Providers, Deteksi Banner & Loading DOM, Sinkronisasi Cache & Lifecycle Guard

| Atribut | Detail |
| :--- | :--- |
| **ID Dokumen** | RFC-004 |
| **Proyek** | 9ReLoad — 9Router Auto-Tester & Vault |
| **Milestone** | `v1.3.1` → `v1.3.2` (Patch Release — *Consolidation Bugfix*) |
| **Fokus Halaman** | `/dashboard/providers`, `/dashboard/providers/<slug>`, & Transisi SPA (`/dashboard/combos*`) |
| **Tech Stack** | Chrome Extension Manifest V3, Vanilla JS, CSS, HTML (Zero Build Step) |

---

## 1. Latar Belakang & Tujuan

Hasil pengujian `v1.3.1` dan audit DOM langsung pada dashboard 9Router menunjukkan sejumlah kendala fungsional, tata letak, dan stabilitas runtime yang perlu dituntaskan sebelum beranjak ke milestone `v1.4.0`:

1. **Halaman Daftar Provider (`/dashboard/providers`):** Filter `Active Only` melewatkan provider berstatus `Ready` maupun berstatus error aktif (`Error (503)`), teks ligature ikon Material (`PUSH_PIN`, `_SWEEP`) masih muncul di beberapa komponen, ruang kosong grid dan tombol `Show all ... providers` belum bersih, section `Custom Providers` sempat menimbulkan teks ganda/hilangnya tombol `+ Add`, serta angka total pembagi rawan tidak konsisten.
2. **Halaman Detail Provider (`/dashboard/providers/<slug>`):** Badge cache di `/dashboard/providers/opencode` hilang saat React me-render ulang kartu, pil `UJI AKTIF` menimpa teks model, pembagi `Target` berkedip turun saat kartu loading, dan pembacaan banner error 9Router gagal karena perbedaan class kontainer (`.lg-surface` vs `.bg-surface`) serta ikon merah `cancel` yang tetap bertahan di kartu saat re-test sedang loading.
3. **Memori Cache & Runtime Manifest V3:** Model `Disabled` tetap terhitung di Health Badge, belum ada tombol reset seluruh cache, pemanggilan `chrome.storage.local` memicu spam error `Extension context invalidated` ketika ekstensi di-reload tanpa refresh halaman, dan `#nine-reload-floating-dock` berpotensi tertinggal saat navigasi SPA.

Patch **`v1.3.2`** bertujuan merumuskan dan menuntaskan seluruh perbaikan `B1`–`B12` secara konsisten agar rilis lini `v1.3.x` benar-benar stabil.

---

## 2. Daftar Perbaikan Wajib (`B1`–`B12`)

### Kelompok A — Halaman Daftar Provider (`/dashboard/providers`)
* **B1 — Akurasi Filter `Active Only` & Penghitung Total Provider:**
  * Perbarui `isProviderCardActive()` agar memeriksa seluruh elemen status di dalam kartu dan menganggap kartu **aktif** selama teks statusnya **tidak** memuat `no connections` (mencakup `connected`, `ready`, `error`, `rate limit`, angka koneksi `>= 1` seperti `• 1 Error (503) just now`, atau titik indikator warna status).
  * Batasi pemindaian kartu provider di `applyProvidersOverview()` hanya pada kartu asli di dalam grid (`.grid a[href^="/dashboard/providers/"]` yang memiliki `<h3>` dan dideduplikasi) agar angka pembagi `Y` pada `Tampil: X / Y provider` selalu akurat dan tidak menangkap tautan non-kartu.
* **B2 — Migrasi 100% Ikon UI ke Inline SVG (`NR_ICONS`):**
  * Hapus **100%** kemunculan string ligature Material Icons (`push_pin`, `PUSH_PIN`, `delete_sweep`, `_SWEEP`, dan class `material-symbols-outlined` pada elemen milik 9ReLoad) di seluruh `content/content.js` dan `content/content.css`.
  * Sediakan objek `NR_ICONS` berisi inline `<svg>` mandiri (`14x14px`, `currentColor`, `aria-hidden="true"`) untuk tombol pin kartu, bar `Pinned Quick Access`, Toast notifikasi, toolbar detail provider, dan floating dock.
* **B3 — Eliminasi Ruang Kosong Grid & Tombol `Show all ... providers`:**
  * Terapkan class `.nr-prov-hidden { display: none !important; }` langsung pada **direct child** kontainer CSS Grid daftar kartu agar kartu aktif merapat ke kiri tanpa celah kolom kosong.
  * Saat `Active Only` aktif dan `Lipat Bagian Kosong` **mati**, untuk kategori yang memiliki `0` kartu terlihat:
    * Sembunyikan elemen grid kartu yang kosong (`.nr-prov-grid-empty { display: none !important; }`).
    * Sembunyikan pula tombol bawaan 9Router `Show all ... providers` / `Show less ... providers` pada kategori tersebut via `.nr-prov-grid-empty` (tanpa detach DOM React) dan pulihkan saat kategori kembali terisi atau filter dimatikan.
    * Sisipkan 1 baris keterangan ringkas `.nr-empty-section-note` (*"Tidak ada provider aktif di kategori ini"*).
* **B4 — Pelipatan `Custom Providers` & Proteksi Tombol Header `+ Add`:**
  * Pindai seluruh section ber-`<h2>` termasuk `Custom Providers` dan posisikan toolbar `9ReLoad v1.3.2` beserta bar `Pinned Quick Access` tepat di atas `Custom Providers`.
  * Saat `Active Only` dan `Lipat Bagian Kosong` sama-sama aktif dan `Custom Providers` tidak memiliki koneksi/pin, lipat seluruh blok `Custom Providers`.
  * Pastikan selektor grid kartu (`secCardGrid`) hanya memilih `.grid` yang benar-benar memuat tautan provider (`a[href^="/dashboard/providers/"]`), bukan `.grid` tombol header `+ Add Anthropic Compatible` / `+ Add OpenAI Compatible`. Hanya tampilkan `.nr-empty-section-note` jika `secCards.length > 0` agar blok `Custom Providers` kosong (`No custom providers`) tidak menampilkan pesan ganda dan tombol `+ Add` tetap utuh saat `Lipat Bagian Kosong` dimatikan.
* **B5 — Tata Letak Kartu Provider & Health Badge:**
  * Posisikan tombol `.nr-pin-btn` (SVG `14x14px`) secara absolut di pojok kanan atas kartu (`position: absolute; top: 8px; right: 8px; width: 24px; height: 24px;`) dan beri ruang kanan yang cukup pada header kartu agar judul provider (seperti `OpenRouter`) tidak terpotong.
  * Terapkan `white-space: nowrap` pada status koneksi dan tempatkan `.nr-health-badge` di baris terpisah di bawah `cardInner` agar ringkasan `🟢 • 🟡 • 🔴` selalu tampil rapi dalam satu baris.
* **B7 — Toast Notifikasi Pin:**
  * Pindahkan `#nine-reload-toast` dari kanan atas ke **pojok kanan bawah** (`position: fixed; bottom: 16px; right: 16px; z-index: 99999;`) agar tidak menutupi tombol header atas (`Donate` / tema).
  * Gunakan ikon inline `<svg>` dan tampilkan nama tampilan provider (`displayName`, misal `"Claude Code"`, `"Antigravity"`), bukan slug mentah.

### Kelompok B — Halaman Detail Provider (`/dashboard/providers/<slug>`)
* **B6 — Ikon Tombol `Bersihkan Merah` & Kontrol Bar:**
  * Ganti teks ligature rusak `_SWEEP` / `delete_sweep` pada tombol `#nr-in-clean` (`Bersihkan Merah`) dan seluruh tombol toolbar/dock dengan inline `<svg>` dari `NR_ICONS`.
* **B8 — Pemasangan Ulang Badge Cache (`opencode` & Semua Provider) & Pemetaan Slug:**
  * Pastikan `.nr-cache-badge` selalu terpasang ulang pada `textCol` saat *Re-Hydration* maupun setelah tes selesai di semua provider (termasuk `/dashboard/providers/opencode`), meski React me-render ulang node kartu.
  * Gunakan slug URL asli dari atribut `href` kartu di `/dashboard/providers` (`opencode`, `gemini`, `openrouter`, dll.) agar Health Badge `F8` selalu cocok dengan kunci `reload_v12_model_cache[slug]`.
* **B10 — Posisi Pil `UJI AKTIF` & Stabilitas Pembagi `Target` Saat Loading:**
  * Pindahkan `.nr-active-badge` (`UJI AKTIF`) dari `position: absolute` ke dalam `textCol` (`display: inline-flex; width: fit-content; margin-top: 3px;`) agar duduk rapi di bawah nama model dan tidak menimpa teks model maupun tombol salin.
  * Perluas deteksi tombol tes di `getModelRows()` untuk mengenali state loading (`button:disabled`, `.animate-spin`, `sync`, `hourglass_top`, `progress_activity`) sehingga pembagi `Y` pada `Target: X / Y model` tetap stabil dan tidak berkedip turun saat satu kartu sedang diuji.

### Kelompok C — Keandalan Memori, Klasifikasi Error Banner & Deteksi Re-Test (`B9` & `B11`)
* **B9.1 — Penulisan, Penimpaan & Sinkronisasi Ringkasan Cache:**
  * Pastikan setiap hasil tes (Batch Test maupun Passive Capture) selalu menimpa entri `reload_v12_model_cache[providerSlug][modelId]` dengan `{ provider, modelId, status, httpCode, latencyMs, testedAt }` terbaru dan langsung menyegarkan border kartu, badge, serta counter toolbar (`Sukses`, `Gagal`, `Retry Kuning`, `Bersihkan Merah`, `Target`).
  * Saat tidak sedang menjalankan batch, `refreshCounts()` wajib menyinkronkan angka `Sukses` dan `Gagal` dari `reload_v12_model_cache[providerSlug]`.
* **B9.2 — Rekonsiliasi Model `Disabled`:**
  * Saat `cleanFailedModels()` menonaktifkan model merah di 9Router, hapus entri model yang berhasil dinonaktifkan tersebut dari `reload_v12_model_cache[providerSlug]` (sambil tetap mempertahankan riwayatnya di `nine_reload_archive` milik `v1.1.0`) agar model `Disabled` tidak menggelembungkan hitungan `🔴` pada Health Badge.
* **B9.3 — Pembacaan Banner Error 9Router (`.lg-surface`) & Urutan Prioritas Klasifikasi:**
  * Perbaiki seluruh referensi class kontainer `.bg-surface` yang keliru menjadi `.lg-surface` (serta fallback prioritas `inlineBar?.parentElement` → `modelsHeading?.closest('.lg-surface')` → `cardsContainer?.parentElement`) agar helper `get9RouterErrorBannerSnapshot()` selalu menjangkau elemen banner error asli 9Router (`<div class="mb-3"><p class="text-xs text-red-500 break-words">...</p></div>`) di antara `#nine-reload-inline-bar` dan grid kartu.
  * Tambahkan `waitFor9RouterErrorBanner()` dengan jeda tunggu render React (`3 × 100ms`) serta deteksi anti-stale yang tetap menerima pesan error generik tanpa `modelId` (seperti `The operation was aborted due to timeout` melalui deteksi `sawCleared`, pergantian node DOM, atau respons lambat `latencyMs >= 10000`).
  * Terapkan urutan prioritas ketat di `classifyCardResult()`:
    1. **Prioritas 1 (`perm_error` / Merah):** Pola `/\blimit\s*:\s*0\b/i` (kuota Free Tier permanen 0 meski dibungkus `HTTP 503`/`429`).
    2. **Prioritas 2 (`temp_error` / Kuning):** Pola error sementara (`timeout`, `timed out`, `aborted`, `etimedout`, `econnreset`, `upstream did not send response headers`, `429`, `"code":429`, `rate-limit`, `rate limited`, `too many requests`, `502`, `503`, `504`, `service unavailable`, `overloaded`, `temporarily`).
    3. **Prioritas 3 (`perm_error` / Merah):** Kode `400/401/402/403/404` atau error permanen lain tanpa indikasi sementara.
  * Perkuat CSS `.nr-status-temp_error` (`border-color: #f59e0b !important;` dengan `box-shadow` kuning) agar tegas meng-override `border-red-500/40` bawaan 9Router, dan pastikan `Circuit Breaker` `429` hanya naik pada `temp_error` bertipe rate-limit `429` (tidak terpicu oleh `limit: 0` maupun `timeout` biasa).
* **B9.4 — Reset Cache Per-Provider & Global:**
  * Pastikan `resetProviderCache()` menghapus `reload_v12_model_cache[providerSlug]`, mereset `state.stats`, dan membersihkan DOM seketika.
  * Tambahkan tombol **Reset Semua Cache** (`#nr-prov-reset-all-cache`) dengan konfirmasi di toolbar `/dashboard/providers` untuk mengosongkan seluruh `reload_v12_model_cache` tanpa menyentuh `nine_reload_vault`, `nine_reload_archive`, `reload_v12_settings`, maupun `reload_v13_providers_prefs`.
* **B11 — Deteksi Loading Kontainer Kanan & Akurasi Re-Test (`Retry Kuning` & Passive Capture):**
  * Karena 9Router tetap mempertahankan ikon kiri `cancel` dan `border-red-500/40` saat kartu gagal sedang dites ulang, tambahkan helper `isCardLoading(card)` yang memeriksa **kontainer tombol aksi kanan** (`.flex.shrink-0.items-center`) terhadap `.animate-spin`, `button:disabled`, atau ikon spinner (`progress_activity`/`sync`/`hourglass_top`/`autorenew`).
  * Jadikan `if (isCardLoading(card)) return 'running';` sebagai prioritas pertama di `getStatus()` sebelum membaca ikon kiri (`cancel`/`check_circle`).
  * Hapus pemotong tunggu dini dan gunakan mekanisme tunggu hingga `!isCardLoading(card)` serta (`sawRunning === true` ATAU status `passed`↔`failed` berubah ATAU muncul banner error baru) dengan batas pengaman `65000ms` (Batch) / `75000ms` (Passive).
  * Gunakan `e.target.closest('button')` dan `WeakSet` (`passiveMonitoredCards`) di `bindPassiveCapture()` agar klik elemen anak tetap tertangkap, anti-collision dengan `state.isRunning`, dan satu kartu tidak dipantau ganda.

### Kelompok D — Stabilitas Runtime Ekstensi & Navigasi SPA (`B12`)
* **B12.1 — Lifecycle Guard `Extension context invalidated`:**
  * Tambahkan `isExtensionContextValid()` (memeriksa `chrome.runtime && chrome.runtime.id`) dan `handleContextInvalidated()` untuk melindungi **seluruh** pemanggilan `chrome.storage.local` (termasuk fitur auto-fill `#btn-quick-autofill`), `throttledScan`, dan loop pengujian.
  * Ketika ekstensi baru di-reload tanpa refresh tab, hentikan seluruh `setInterval` (`scanIntervalId`, `activePassiveIntervals`) dan batch yang berjalan, redam spam `console.error`, lalu tampilkan 1 banner peringatan ramah `#nr-context-invalid-banner` (*"9ReLoad baru diperbarui. Tekan F5 untuk menyegarkan halaman agar penyimpanan cache aktif kembali"*).
* **B12.2 — Pembersihan Floating Dock Saat Navigasi SPA:**
  * Sembunyikan otomatis `#nine-reload-floating-dock` pada `throttledScan()` ketika pengguna berpindah ke `/dashboard/providers` atau halaman tanpa `#nine-reload-inline-bar` (seperti `/dashboard/combos`).

---

## 3. Ruang Lingkup & Hard Constraints

* **File yang boleh diubah:** `manifest.json` (`"version": "1.3.2"`), `content/content.js`, `content/content.css` (dan sinkronisasi teks versi pada `popup/popup.html` bila diperlukan).
* **DILARANG mengubah:** `icons/*`, `README.md`, atau file RFC lama.
* **DILARANG memasang `MutationObserver` global** pada `document.body`; tetap gunakan *lightweight polling* SPA eksisting.
* **React DOM Safety:** Dilarang memindahkan/detach node React asli; seluruh penyembunyian wajib via CSS `display: none !important`.
* **Backward Compatibility:** Seluruh data `nine_reload_vault`, `nine_reload_archive`, `reload_v12_settings`, dan `reload_v13_providers_prefs` wajib tetap utuh.

---

## 4. Kriteria Penerimaan (UAT Checklist v1.3.2)

- [ ] Tidak ada satu pun string ligature `PUSH_PIN`, `push_pin`, `_SWEEP`, `delete_sweep`, maupun typo `.bg-surface` di `content/content.js` dan `content/content.css`.
- [ ] Klik **Reset Semua Cache** di `/dashboard/providers` mengosongkan seluruh cache model tanpa menghapus Pin, pengaturan filter, Vault API Key, maupun Arsip.
- [ ] Saat `Active Only` aktif, provider berstatus `Connected`, `Ready` (`OpenCode Free`), maupun error aktif (`Error (503)`) tetap tampil rapat tanpa celah kolom kosong; counter pembagi akurat (`Tampil: X / 61`); tombol `Show all ... providers` tersembunyi di kategori kosong; dan `Custom Providers` terlipat saat `Lipat Bagian Kosong` aktif tanpa merusak tombol `+ Add` ketika tidak dilipat.
- [ ] Kartu `OpenRouter` tidak terpotong, ikon pin SVG rapi di kanan atas, Health Badge tampil 1 baris di bawah status, dan Toast notifikasi muncul di pojok kanan bawah dengan nama provider yang rapi.
- [ ] Pil `UJI AKTIF` berada rapi di bawah nama model tanpa menimpa teks/tombol copy, dan angka pembagi `Target: X / Y model` tidak berkedip turun saat kartu loading.
- [ ] Tes model di `/dashboard/providers/opencode`, `/openrouter`, dan `/gemini` (baik Batch maupun Passive Capture) langsung menampilkan badge latensi/waktu, menunggu spinner kanan selesai penuh saat re-test kartu merah, dan menyinkronkan Health Badge (termasuk rekonsiliasi setelah `Bersihkan Merah`).
- [ ] Error `timeout` (`The operation was aborted due to timeout`) dan `429`/`503` sementara masuk status **Kuning** (`Retry Kuning`, border amber tegas, terlindungi dari `Bersihkan Merah`), sedangkan error `limit: 0` dan `400–404` tetap masuk **Merah** (`Bersihkan Merah`).
- [ ] Reload ekstensi tidak membanjiri `chrome://extensions/?errors` dengan spam `Extension context invalidated` dan menampilkan 1 banner pengingat `F5`; perpindahan SPA tidak meninggalkan floating dock; lulus `node --check content/content.js` dan nol error dari 9ReLoad di DevTools Console.