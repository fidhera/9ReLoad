# Laporan Pengerjaan 2 — 9ReLoad v1.3.2

## 1. Hasil Audit Akar Masalah (Fix 1 – Fix 3)

1. **Fix 1 — Klasifikasi `timeout` / `aborted` ke `perm_error`:** Pada [classifyCardResult](file:///d:/Antigravity/9ReLoad/content/content.js#L321-L355), pola regex `temp_error` hanya memeriksa `timeout|timed out|unavailable|overloaded` sehingga pesan error seperti `aborted`, `etimedout`, `econnreset`, `upstream did not send response headers`, `service unavailable`, atau `temporarily` tanpa kode HTTP `502/503/504` jatuh ke fallback `perm_error`.
2. **Fix 2 — Tombol `+ Add` Hilang & Note Ganda di `Custom Providers`:** Pada `Custom Providers` kosong (`No custom providers`), tombol `+ Add Anthropic Compatible` dan `+ Add OpenAI Compatible` berada di dalam kontainer `<div class="grid ...">` pada baris header. Karena sebelumnya kode memakai `sec.querySelector('.grid')`, elemen `.grid` tombol header tersebut ikut terkena class `.nr-prov-grid-empty` (`display: none !important`) saat `Lipat Bagian Kosong` dimatikan, sekaligus memicu penambahan `.nr-empty-section-note` ganda di bawah `No custom providers`.
3. **Fix 2 — Counter Total Melonjak (`61` → `93`):** Pemindaian `document.querySelectorAll('a[href^="/dashboard/providers/"]')` menangkap tautan non-kartu di luar grid kartu provider (misal daftar/menu atau elemen lain yang muncul saat section terbuka), sehingga nilai pembagi `Y` pada `Tampil: X / Y provider` ikut membengkak.
4. **Fix 3 — Badge `UJI AKTIF` Menimpa Teks & Tombol Copy:** Class `.nr-active-badge` di [content/content.css](file:///d:/Antigravity/9ReLoad/content/content.css#L201-L214) sebelumnya memakai `position: absolute; top: 8px; right: 52px;` dan ditempel langsung ke `card`, sehingga melayang menimpa nama model (`<code>`) dan tombol `Copy`.

---

## 2. Ringkasan Perubahan per Item

* **Fix 1 ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L328-L343)):** Menambahkan `hasTransientMsg` di `classifyCardResult()` untuk menangkap `timeout`, `timed out`, `aborted`, `etimedout`, `econnreset`, `upstream did not send response headers`, `service unavailable`, `overloaded`, `temporarily`, `rate-limit(ed)`, dan `too many requests` ke `temp_error` (Kuning), dengan tetap memprioritaskan `hasNested429` dan mempertahankan `400/401/402/403/404` ke `perm_error` (Merah).
* **Fix 2 ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L1433-L1438)):** Membatasi seleksi kartu provider di `applyProvidersOverview()` hanya pada `.grid a[href^="/dashboard/providers/"]` yang memiliki `<h3>` (`Array.from(new Set(rawLinks))`) agar angka pembagi `Y` selalu konsisten.
* **Fix 2 ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L1501-L1531)):** Memastikan `secCardGrid` hanya memilih `.grid` yang benar-benar berisi `a[href^="/dashboard/providers/"]` (bukan `.grid` tombol header `+ Add`), serta hanya menampilkan `.nr-empty-section-note` dan menyembunyikan grid bila `secCards.length > 0` (sehingga `Custom Providers` kosong tetap menampilkan `No custom providers` & tombol `+ Add` saat `Lipat Bagian Kosong` mati, namun tetap terlipat penuh saat `Lipat Bagian Kosong` aktif).
* **Fix 3 ([content/content.js](file:///d:/Antigravity/9ReLoad/content/content.js#L510-L517), [content/content.css](file:///d:/Antigravity/9ReLoad/content/content.css#L201-L214)):** Memindahkan penyisipan `.nr-active-badge` ke dalam `textCol` (`card.querySelector('.flex.min-w-0.flex-1.flex-col') || card`) dan mengubah styling `.nr-active-badge` menjadi `display: inline-flex; width: fit-content; margin-top: 3px;` (tanpa `position: absolute`) agar berada rapi di bawah nama model tanpa menutupi teks atau tombol aksi.

---

## 3. Bukti Verifikasi Terminal

* `node --check content/content.js` → **Command exited with code 0** (tidak ada syntax error).
