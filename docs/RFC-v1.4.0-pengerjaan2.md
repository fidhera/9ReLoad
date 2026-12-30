# RFC-005B: 9ReLoad v1.4.0 (Putaran 2) — Hybrid Objective Tagging, Auto-Enrich DOM 9Router & Tombol Manual Coding

| Atribut | Detail |
| :--- | :--- |
| **ID Dokumen** | RFC-005B (Adendum RFC-005) |
| **Proyek** | 9ReLoad — 9Router Auto-Tester & Vault |
| **Milestone** | `v1.4.0` — Putaran 2 (*Refactor Auto-Tagging & Finalisasi*) |
| **Fokus File** | `content/content.js`, `content/content.css`, `popup/popup.js` |
| **Tech Stack** | Chrome Extension Manifest V3, Vanilla JS, CSS, HTML (Zero Build Step) |

---

## 1. Latar Belakang & Tujuan

Hasil pengujian `v1.4.0` Putaran 1 menunjukkan fitur `Green Vault (F6)`, Quick Fill modal Combo, sinkronisasi versi otomatis, dan Export/Import Backup JSON (`F12`) berjalan stabil. Namun, implementasi **Auto-Tagging (`F10`)** berbasis regex nama model menimbulkan tiga masalah mendasar:
1. Substring `mini` tanpa batas kata nyangkut pada kata `ge[mini]` dan prefix provider (`gemini/`), membuat seluruh model Gemini dicap `Fast` dan `Vision` meski latensinya lambat (`>11000ms`).
2. Model *reasoning* modern tidak menuliskan kata `r1`/`thinking` pada ID-nya sehingga kategori `Reasoning` terbaca `0`.
3. Kategori `General` tidak memberi nilai tambah (sudah diwakili chip `Semua`), sedangkan klasifikasi `Coding` bersifat subjektif dan tidak memiliki metadata ikon bawaan di 9Router.

Putaran 2 ini mengganti total sistem tebakan regex menjadi **Hybrid Objective Tagging**: fakta terukur (`Fast` dari latensi nyata, `Vision` & `Reasoning` dari DOM asli 9Router) digabungkan dengan **tombol toggle manual `Coding`** yang tersimpan aman dan kebal terhadap reset cache.

---

## 2. Spesifikasi Perubahan Teknis

### 2.1 Penghapusan Tag `General` & Susunan 5 Chip Final Green Vault
* Hapus kategori `General` sepenuhnya dari logika tag, pil kartu, dan bar chip filter.
* Bar chip filter `#nr-combo-chips` di `#nr-combo-drawer` hanya menampilkan **5 chip** berikut beserta penghitung akuratnya:
  1. **`Semua`** — seluruh model berstatus `success`.
  2. **`Fast`** — objektif berdasarkan latensi aktual (`typeof entry.latencyMs === 'number' && entry.latencyMs > 0 && entry.latencyMs < 1500`). **DILARANG** memakai regex nama model (`flash`, `mini`, `lite`, `nano`, dll.).
  3. **`Vision`** — objektif berdasarkan metadata DOM asli 9Router (`capabilities.includes('vision')`).
  4. **`Reasoning`** — objektif berdasarkan metadata DOM asli 9Router (`capabilities.includes('reasoning')`).
  5. **`Coding`** — kendali manual 100% oleh pengguna dari kunci storage `reload_v14_combo_prefs`.

### 2.2 Ekstraksi Metadata DOM Asli 9Router (`Vision` & `Reasoning`) + Auto-Enrichment
Struktur HTML asli ikon kapabilitas pada kartu model di `/dashboard/providers/<slug>`:
```html
<span class="inline-flex items-center gap-0.5">
  <div class="relative inline-flex">
    <span class="material-symbols-outlined leading-none cursor-help text-text-muted/70" style="font-size: 12px;">visibility</span>
  </div>
  <div class="relative inline-flex">
    <span class="material-symbols-outlined leading-none cursor-help text-text-muted/70" style="font-size: 12px;">neurology</span>
  </div>
</span>