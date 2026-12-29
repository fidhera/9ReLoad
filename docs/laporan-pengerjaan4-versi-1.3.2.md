# Laporan Pengerjaan 4 — Audit Mendalam & Finalisasi 9ReLoad v1.3.2

## Bagian 1 — Akar Masalah & Perbaikan Wajib (Fix 1 & Fix 2)

### Fix 1 — Deteksi Banner Error `timeout` & `503/429` (Batch & Passive Capture)
* **Akar Masalah di Kode Putaran 3:**
  1. **Race Condition Render React:** `testSingleModel()` membaca `get9RouterErrorBannerText()` secara sinkron tepat saat `MutationObserver` kartu mendeteksi ikon silang merah (0ms), sebelum React selesai me-render elemen banner error di atas grid.
  2. **Selector Terlalu Sempit:** `get9RouterErrorBannerText()` hanya memeriksa `[role="alert"], [class*="bg-red-"], [class*="border-red-"], [class*="text-red-"]`, sehingga melewatkan banner dengan class `rose`/`error`/`danger`/`destructive` atau teks error langsung di bawah header `Available Models`.
  3. **Anti-Stale Membuang Timeout Generik:** Syarat `currBannerText !== prevBannerText || currBannerText.includes(modelId)` membuang pesan `The operation was aborted due to timeout` saat dua model berturut-turut mengalami timeout (karena teksnya identik dan tidak memuat `modelId`).
* **Mekanisme Baru yang Diterapkan:**
  * **[get9RouterErrorBannerSnapshot](file:///d:/Antigravity/9ReLoad/content/content.js#L384-L426):** Memperluas selector ke `[role="alert"], [class*="red"], [class*="rose"], [class*="error"], [class*="danger"], [class*="destructive"]` ditambah fallback direct child section `Available Models` (non-header, non-grid, non-9ReLoad) yang cocok dengan pola error, serta mengembalikan `{ text, element }`.
  * **[waitFor9RouterErrorBanner](file:///d:/Antigravity/9ReLoad/content/content.js#L428-L452):** Menunggu hingga `3 × 100ms` agar React selesai me-render banner, dan menerima teks banner jika teks berubah, banner sempat kosong/terlepas saat loading (`sawCleared`), node DOM banner berganti (`element !== prevSnapshot.element`), mengandung `modelId`, atau respons lambat (`latencyMs >= 10000`) dengan pola `timeout`/`aborted`.
  * **[classifyCardResult](file:///d:/Antigravity/9ReLoad/content/content.js#L454-L495):** Mempertahankan prioritas `limit: 0` → `perm_error` (Merah), error sementara (`timeout`, `aborted`, `429`, `502/503/504`, `rate-limit`, `temporarily`) → `temp_error` (Kuning), dan error permanen `400–404` lainnya → `perm_error` (Merah).

### Fix 2 — Lifecycle Guard `Extension context invalidated`
* **Akar Masalah:** `setInterval(throttledScan, 1500)` tidak disimpan ID-nya untuk dihentikan saat ekstensi di-reload, dan seluruh pemanggilan `chrome.storage.local` terus melempar error ke `console.error` setiap 1,5 detik.
* **Perbaikan ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L58-L108), [content/content.css](file:///d:/Antigravity/9ReLoad/content/content.css#L446-L469)):**
  * Menambahkan `state.contextInvalidated`, `scanIntervalId`, `activePassiveIntervals`, `isExtensionContextValid()`, dan `handleContextInvalidated(err)`.
  * Saat konteks tidak valid atau `Extension context invalidated` tertangkap pada seluruh pemanggilan `chrome.storage.local` (`loadV12Storage`, `saveProviderSetting`, `saveModelCacheEntry`, `resetProviderCache`, `autoSaveTestResults`, `cleanFailedModels`, `loadV13Storage`, `saveV13Prefs`, `nr-prov-reset-all-cache`), seluruh interval & loop batch dihentikan bersih, spam `console.error` diredam, dan 1 banner ramah `#nr-context-invalid-banner` ditampilkan (tanpa duplikat).

---

## Bagian 2 — Hasil Audit Kode Menyeluruh (4 Area)

1. **Alur Status Kuning (`temp_error`), `Retry Kuning`, & `Bersihkan Merah` — *Ditemukan Bug & Sudah Diperbaiki***
   * **Bukti Pengecekan:**
     * Styling border & badge kuning di [content/content.css](file:///d:/Antigravity/9ReLoad/content/content.css#L480-L518) (`.nr-status-temp_error`, `.nr-badge-temp_error`) terdefinisi jelas dan kontras terhadap merah (`.nr-status-perm_error`).
     * `cleanFailedModels()` di [content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L1010-L1028) hanya menghapus `perm_error` dan melindungi `temp_error`.
     * **Bug yang ditemukan:** Saat `Retry Kuning` (atau klik manual ulang) menguji kartu yang sudah berstatus `failed`/`passed` di DOM tanpa refresh halaman, `testSingleModel()` dan `bindPassiveCapture()` sebelumnya langsung membaca status DOM lama dan selesai dalam beberapa milidetik sebelum request baru berjalan.
     * **Perbaikan ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L597-L619), [content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L670-L712)):** Menambahkan pelacakan `initialStatus` dan `sawRunning` agar re-test menunggu state `running` (atau jeda minimal `1200ms`) sebelum menerima status akhir.
2. **Logika `Circuit Breaker` (`429`) — *Aman***
   * **Bukti Pengecekan ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L735-L751)):** `state.consecutive429` di-reset ke `0` saat `status === 'success'`, dan hanya bertambah jika `status === 'temp_error'` DAN (`httpCode === 429` atau pola `429|rate-limit|too many requests`). Dengan demikian `limit: 0` (`perm_error`) maupun `timeout` (`httpCode === 504`) tidak memicu Circuit Breaker.
3. **Konsistensi Counter & Cache Re-Hydration — *Aman***
   * **Bukti Pengecekan ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L172-L185), [content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L620-L633), [content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L720-L756)):** `saveModelCacheEntry()` selalu memperbarui `state.modelCache` dan langsung diikuti `applyFiltersAndRehydration()`, `updateAllUI()`, dan `refreshCounts()` baik pada jalur Batch Test maupun Passive Capture.
4. **Kebocoran Event Listener & Stabilitas SPA — *Ditemukan Bug Minor & Sudah Diperbaiki***
   * **Bukti Pengecekan:** `window.__NINE_RELOAD_LOADED__` mencegah injeksi ganda, `bindPassiveCapture()` memakai guard `dataset.nrPassiveBound === '1'`, dan `bindTestAllGuard()` memakai guard `v13State.guardBound = true`.
   * **Perbaikan Minor ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L1829-L1851)):** Menambahkan penyembunyian otomatis `#nine-reload-floating-dock` di `throttledScan()` saat berada di `/dashboard/providers` atau halaman tanpa `#nine-reload-inline-bar` (seperti `/dashboard/combos`) agar floating dock tidak tertinggal setelah navigasi SPA.

---

## Bagian 3 — Bukti Verifikasi Terminal

* `node --check content/content.js` → **Command exited with code 0** (bebas syntax error).
