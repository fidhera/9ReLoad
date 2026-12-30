# Laporan Pengerjaan 2 — 9ReLoad v1.4.0 (Hybrid Objective Tagging & Manual Coding)

## 1. Ringkasan Perubahan per Item (1 – 5)

1. **Ekstraksi Kapabilitas DOM Asli 9Router (`extractCardCapabilities`) + Auto-Enrichment ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L574-L660), [content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L714-L725), [content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L817-L828)):**
   * Menambahkan helper `extractCardCapabilities(card)` untuk membaca teks `.material-symbols-outlined` di dalam `textCol` kartu model (`/dashboard/providers/<slug>`) dan memetakan `'visibility'` → `'vision'`, `'neurology'` → `'reasoning'` sebagai array unik terurut.
   * Menyimpan `capabilities` pada `saveModelCacheEntry()` saat `testSingleModel()` dan `bindPassiveCapture()` selesai.
   * Menambahkan Auto-Enrichment pasif pada `applyFiltersAndRehydration()` yang memperbarui `entry.capabilities` bila belum ada atau berubah, lalu menulisnya ke `chrome.storage.local` **maksimal 1 kali** (*single batched write*) per scan jika `dirty === true` dan `isExtensionContextValid()`.
2. **Refactor Tagging Objektif & Penghapusan `General` ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L2045-L2070), [content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L2180-L2195)):**
   * Menghapus kategori `General` dan seluruh regex tebakan nama model (`mini`, `flash`, `lite`, `gemini`, `coder`, `r1`, dll.).
   * Mengganti dengan `computeObjectiveTags(entry, codingSet)` dan 5 chip filter di `#nr-combo-chips`: `Semua`, `Fast` (`latencyMs > 0 && latencyMs < 1500`), `Vision` (`capabilities.includes('vision')`), `Reasoning` (`capabilities.includes('reasoning')`), dan `Coding` (`reload_v14_combo_prefs.codingModels`).
3. **Tombol Toggle Manual `</> Coding` & Storage Terpisah ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L254-L260), [content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L2035-L2145), [content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L2220-L2272), [content/content.css](file:///d:/Antigravity/9ReLoad/content/content.css#L904-L942)):**
   * Menambahkan namespace `STORAGE_COMBO_PREFS_KEY = 'reload_v14_combo_prefs'` (`{ codingModels: [] }`) yang kebal dari `resetProviderCache()` maupun `#nr-prov-reset-all-cache`, serta dilindungi `isExtensionContextValid()` & `handleContextInvalidated()`.
   * Menambahkan inline SVG `NR_ICONS.code` (`</>`) dan tombol `.nr-combo-btn-coding` di samping `Salin` dan `Cari` pada tiap kartu Green Vault (Off: abu-abu gelap netral; On `.active`: menyala Biru Cyan `#22d3ee`/`#06b6d4` + pil tag `Coding` cyan), yang langsung menyimpan dan me-render ulang daftar tanpa menutup drawer.
4. **Ekspansi Backup JSON ke 6 Kunci Resmi ([popup/popup.js](file:///d:/Antigravity/9ReLoad/popup/popup.js#L50-L57), [popup/popup.js](file:///d:/Antigravity/9ReLoad/popup/popup.js#L390-L520)):**
   * Menambahkan `'reload_v14_combo_prefs'` ke `BACKUP_WHITELIST` (6 kunci resmi, `nine_reload_vault` tetap opt-in).
   * Menyertakan `reload_v14_combo_prefs` pada Export, menampilkan `Tag Coding: X model` di dialog konfirmasi Import, menggabungkan `codingModels` via `Set` pada mode **Merge**, menimpa pada mode **Replace**, dan tetap menerima file backup lama (5 kunci) tanpa error.
5. **Audit Kebersihan:**
   * Terverifikasi `0` kemunculan `.bg-surface` di `content/content.js`, `0` kemunculan `push_pin|PUSH_PIN|delete_sweep|_SWEEP` di `content/content.js` dan `content/content.css`, serta seluruh pemanggilan `chrome.storage` baru terlindungi `isExtensionContextValid()` dan `handleContextInvalidated()`.

---

## 2. Bukti Verifikasi Terminal

* `node --check content/content.js` → **exit code 0** (`content.js=0`).
* `node --check popup/popup.js` → **exit code 0** (`popup.js=0`).
* Audit string kebersihan → **`bg-surface=0`**, **`ligatures=0`**.
