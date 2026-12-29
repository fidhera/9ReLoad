# Laporan Pengerjaan 3 — 9ReLoad v1.3.2 (Finalisasi)

## 1. Hasil Audit Akar Masalah (Fix 1 – Fix 3)

1. **Fix 1 — Pesan Error 9Router Berada di Luar Kartu Model:** Di halaman `/dashboard/providers/<slug>`, 9Router menampilkan pesan error (seperti `The operation was aborted due to timeout` atau `HTTP 503: [gemini/...] [429]: ...` maupun `limit: 0`) di banner error merah pada kontainer section `Available Models` (di luar kartu model), sementara di dalam kartu hanya muncul ikon silang merah. Akibatnya `classifyCardResult()` hanya membaca teks di dalam `card` dan gagal mengenali penyebab error sebenarnya. Selain itu, error Gemini `limit: 0` yang dibungkus `HTTP 503`/`429` sebelumnya tidak dipisahkan dari rate-limit sementara.
   * **Selector banner error 9Router yang dipakai:** Di dalam section `Available Models` (`modelsHeading.closest('.bg-surface') || modelsHeading.parentElement?.parentElement`), helper `get9RouterErrorBannerText()` membaca elemen `[role="alert"], [class*="bg-red-"], [class*="border-red-"], [class*="text-red-"]` dengan mengecualikan `#nine-reload-inline-bar`, kartu di dalam `.flex.flex-wrap > div`, dan tombol `<button>`.
2. **Fix 2 — Tombol `Show all ... providers` Tetap Muncul Saat Kategori Kosong:** Pada `applyProvidersOverview()`, ketika `Active Only` aktif dan `Lipat Bagian Kosong` mati, `.nr-prov-grid-empty` hanya menyembunyikan `.grid` kartu dan belum menyembunyikan tombol bawaan `Show all ... providers` / `Show less ... providers` di bagian bawah kategori kosong.
3. **Fix 3 — Angka Total `Y` Berkurang 1 Saat Kartu Loading:** Pada `getModelRows()`, deteksi tombol tes hanya mengandalkan ikon `science` atau tooltip `Test`. Saat 1 model sedang dites, ikon berubah menjadi spinner loading (`sync` / `hourglass_top` / `.animate-spin`), sehingga tombol tersebut sementara tidak terdeteksi dan pembagi `Y` pada `Target: X / Y model` turun 1.

---

## 2. Ringkasan Perubahan per Item

* **Fix 1a — Helper Banner & Anti-Stale ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L325-L347)):** Menambahkan `get9RouterErrorBannerText()` untuk mengambil teks banner error 9Router di section `Available Models` tanpa menyentuh banner milik 9ReLoad.
* **Fix 1b — Batch & Passive Capture ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L502-L528), [content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L562-L625)):** Mencatat `prevBannerText` sebelum klik tes di `bindPassiveCapture()` maupun `testSingleModel()`, lalu meneruskan `currBannerText` sebagai `extraErrorText` hanya jika banner berubah atau memuat `modelId` terkait (mencegah kebocoran *stale error*). Circuit Breaker `429` juga dipastikan hanya terpicu bila `status === 'temp_error'`.
* **Fix 1c — Urutan Prioritas `classifyCardResult()` ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L349-L390)):**
  1. Prioritas 1 (`/\blimit\s*:\s*0\b/i`) → `perm_error` (Merah).
  2. Prioritas 2 (`timeout`, `aborted`, `429`, `502/503/504`, `rate-limit`, dll.) → `temp_error` (Kuning).
  3. Prioritas 3 (`400–404` / error permanen lain) → `perm_error` (Merah).
* **Fix 2 ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L1562-L1570)):** Pada `applyProvidersOverview()`, tombol yang cocok dengan `/show\s+(all|less)\s+.*\s+providers/i` di kategori kosong ikut diberi class `.nr-prov-grid-empty` saat `shouldShowEmptyNote` aktif, dan dipulihkan otomatis saat kategori kembali terisi atau `Active Only` dimatikan.
* **Fix 3 ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L241-L249)):** Memperluas filter `getModelRows()` dengan `isLoadingTestBtn` (mendeteksi tombol di dalam `.group/btn` yang sedang `disabled` atau memuat `.animate-spin` / `sync` / `hourglass_top` / `progress_activity`) agar total `Y` pada `Target: X / Y model` tetap stabil saat loading.

---

## 3. Bukti Verifikasi Terminal

* `node --check content/content.js` → **Command exited with code 0** (bebas syntax error).
