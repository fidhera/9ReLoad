# 9ReLoad — 9Router Auto-Tester, Vault & Combo Bridge (v1.4.0)

Ekstensi browser Chrome / Chromium (*Manifest V3, Zero Build Step*) khusus untuk dashboard **9Router Proxy** dengan tema gelap-oranye native. Dirancang untuk mengotomatisasi pengujian beruntun (*batch test*) model AI, mengelola daftar provider aktif, merakit Combo dari daftar model sehat (**Green Vault**), menyimpan API Key & Auto-Fill Form (**Vault**), serta mencadangkan seluruh konfigurasi lokal ke file JSON.

> **Catatan Riwayat Versi:** Untuk melihat rincian lengkap fitur, perubahan arsitektur, dan daftar perbaikan bug pada versi-versi sebelumnya (`v1.1.0`, `v1.2.0`, `v1.3.0`, `v1.3.1`, hingga `v1.3.2`), silakan lihat **Release Notes** masing-masing versi pada tab **GitHub Releases** atau di dalam folder `docs/`.

---

## ⚡ Fitur Utama (v1.4.0)

### 1. Combo Bridge — Green Vault & Hybrid Objective Tagging (`/dashboard/combos`)
* **Floating Drawer Green Vault:** Tombol pemicu melayang `Green Vault (N)` dan panel geser kanan yang merangkum seluruh model sehat (`success`) lintas provider secara *read-only* dari cache, dilengkapi pencarian teks, filter provider, pengurutan (`Tercepat`, `Terbaru Dites`, `Nama A–Z`), tombol **Salin**, dan **Salin Semua**.
* **Quick Fill ke Modal Combo (`Cari`):** Mengisi kotak pencarian modal `Add Model to Combo` milik 9Router secara otomatis (kompatibel dengan *controlled input* React) agar model sehat langsung tersaring, atau menyalin ID model ke clipboard jika modal belum dibuka.
* **Hybrid Objective Tagging (5 Chip Bersih):** Mengelompokkan model sehat secara objektif melalui chip **`Semua`**, **`Fast`** (murni berbasis latensi aktual `< 1500ms`), **`Vision`** dan **`Reasoning`** (dibaca langsung dari ikon kapabilitas bawaan 9Router `visibility` & `neurology` dengan *Auto-Enrichment* pasif tanpa perlu tes ulang).
* **Tombol Toggle Manual `</> Coding`:** Penanda 1-klik beraksen Biru Cyan pada tiap kartu Green Vault untuk menyaring model pemrograman pilihan sendiri. Disimpan terpisah pada `reload_v14_combo_prefs` sehingga tetap aman meski Anda menekan **Reset Cache** atau **Reset Semua Cache**.

### 2. Smart Auto-Tester & Klasifikasi Error Akurat (`/dashboard/providers/<slug>`)
* **Filter Target & Preset:** Mendukung kata kunci *Include/Exclude*, **Preset Free-Tier Chat**, pengaturan jeda per-provider, `Skip Hijau`, dan `Skip Blacklist Merah`.
* **Memori Cache Persisten & Passive Capture:** Menyimpan hasil uji otomatis maupun klik tes manual langsung dari halaman 9Router ke `chrome.storage.local` lengkap dengan *Re-Hydration* border warna, badge latensi, dan waktu relatif.
* **Pemisahan Error Kuning vs. Merah & Rekonsiliasi:**
  * **Kuning (`Retry Kuning`):** Error sementara (`timeout`, `aborted`, `429`, `502`/`503`/`504`, `rate-limited`) terlindungi dari penghapusan dan dapat diuji ulang khusus lewat tombol **Retry Kuning**, lengkap dengan **Circuit Breaker `429`**.
  * **Merah (`Bersihkan Merah`):** Error permanen (`400`–`404` serta error kuota Free Tier `limit: 0`) dapat dinonaktifkan berurutan dari 9Router; catatannya diamankan ke tab **Arsip** dan otomatis disinkronkan dari cache agar hitungan tetap akurat.

### 3. Providers Overview Manager (`/dashboard/providers`)
* **Filter & Tata Letak Ringkas:** Dilengkapi filter **`Active Only`** (menampilkan provider berstatus `Connected`, `Ready`, maupun error aktif), **`Lipat Bagian Kosong`**, **`Pinned Quick Access`** (pin provider favorit), serta **Health Badge (`🟢 • 🟡 • 🔴`)** per kartu provider.
* **Keamanan & Reset Global:** Menyediakan **`Guard Test All`** untuk mencegah klik tombol *Test All* secara tidak sengaja dan tombol **`Reset Semua Cache`** untuk mengosongkan cache hasil tes tanpa menghapus Pin, Vault, Arsip, maupun tag Coding.

### 4. Popup Toolkit: API Key Vault, Arsip & Backup JSON 6 Kunci
* **Koleksi API Key & Base URL (Vault):** Mencatat Nama Provider, Base URL, Key Name, API Key, dan Default Model secara lokal, lengkap dengan tombol **Auto-Fill Form** saat modal `Add API Key` terbuka di 9Router.
* **Arsip & Log Otomatis:** Mencatat seluruh riwayat model yang telah diuji maupun yang telah dibersihkan dari 9Router.
* **Export & Import Backup JSON (Tab `Backup`):** Mengekspor dan memulihkan **6 kunci resmi** (`reload_v12_model_cache`, `reload_v12_settings`, `reload_v13_providers_prefs`, `reload_v14_combo_prefs`, `nine_reload_archive`, dan `nine_reload_vault`). Penyertaan **API Key Vault** bersifat **opt-in** (nonaktif secara default) demi keamanan, dengan dukungan mode **`Merge`** (gabungkan + deduplikasi) dan **`Replace`** (timpa) serta sinkronisasi versi otomatis dari `manifest.json`.

### 5. Arsitektur Ringan & Stabil (*Anti-Lag Engine*)
* **Zero Global `MutationObserver`:** Menggunakan *lightweight polling* SPA Next.js dengan isolasi route ketat sehingga ringan di CPU/RAM.
* **100% Lokal & Inline SVG:** Tidak ada pengiriman data ke server eksternal, seluruh ikon UI menggunakan inline `<svg>` mandiri, dan dilindungi **Lifecycle Guard** untuk menangani `Extension context invalidated` secara bersih saat ekstensi dimuat ulang.

---

## 📁 Struktur Folder

```text
9ReLoad/
├── manifest.json       # Konfigurasi ekstensi Manifest V3 (v1.4.0)
├── content/            # Skrip & styling injeksi dashboard 9Router (SPA-safe)
├── popup/              # Antarmuka jendela Popup (Tester, Vault, Arsip, Backup)
├── icons/              # Aset ikon ekstensi
└── docs/               # RFC perencanaan, Release Notes per versi & referensi DOM
```

---

## 🚀 Cara Memasang & Memperbarui Ekstensi di Browser

### Pemasangan Awal (Baru)
1. Unduh atau *clone* repositori ini ke komputer Anda.
2. Buka `chrome://extensions` di browser Chrome / Chromium.
3. Aktifkan **Developer mode** di pojok kanan atas.
4. Klik **Load unpacked** lalu pilih folder proyek `9ReLoad`.
5. Buka dashboard 9Router Anda di `http://localhost:20128/dashboard/providers`.

### Memperbarui ke Versi Terbaru (`v1.4.0`)
1. Tarik (*pull*) atau unduh pembaruan terbaru pada folder ekstensi `9ReLoad`.
2. Buka `chrome://extensions` dan pastikan **Developer mode** aktif.
3. Klik ikon **Reload 🔄** pada kartu ekstensi **9ReLoad** (pastikan versinya berubah menjadi `1.4.0`).
4. *Refresh* paksa tab dashboard 9Router Anda (`Ctrl + Shift + R`) di `http://localhost:20128/dashboard/providers` atau `/dashboard/combos`.

---

## 📜 Riwayat Versi & Dokumentasi

Detail perubahan, penambahan fitur, dan catatan perbaikan bug pada setiap rilis tersedia secara terpisah pada **Release Notes masing-masing versi** di halaman **GitHub Releases** serta dokumen RFC/Release Notes di folder `docs/`:
* **`v1.4.0`** — Combo Bridge (Green Vault), Hybrid Objective Tagging, Manual Coding Toggle & Backup JSON 6 Kunci.
* **`v1.3.2`** — Stabilisasi Total (Deteksi Banner `.lg-surface`, Loading Kontainer Kanan, SVG Icons & Lifecycle Guard).
* **`v1.3.0` – `v1.3.1`** — Providers Overview Manager (`Active Only`, Pin, Health Badge, `Guard Test All`) & Perbaikan UI.
* **`v1.2.0`** — Smart Auto-Tester, Filter Preset, Cache Persisten, Passive Capture, `Retry Kuning` & Circuit Breaker.
* **`v1.1.0`** — Anti-Lag Engine, Koleksi API Key Vault + Auto-Fill Form, Arsip Otomatis & Pembersih Model Gagal.