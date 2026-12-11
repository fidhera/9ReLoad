# 9ReLoad - 9Router Auto-Tester & Vault (v1.1.0)

Ekstensi browser Chrome / Chromium khusus untuk otomatisasi pengujian beruntun (*batch test*) model AI di dashboard **9Router Proxy** dengan tema oranye native, brankas pencatat API Key & Base URL, auto-fill form, serta pembersih model gagal otomatis.

---

## ⚡ Fitur Utama (v1.1.0)

1. **Anti-Lag Engine (Perbaikan Bug)**:
   - Menghapus pemindaian MutationObserver global yang sebelumnya menyebabkan browser ngelag/freeze.
   - Menggunakan sistem polling santai dan deteksi navigasi SPA Next.js yang sangat ringan di CPU dan RAM.
   - Menangani `runtime.lastError: Could not establish connection` secara aman saat popup dibuka sebelum halaman selesai dimuat.

2. **Koleksi API Key & Base URL (Vault)**:
   - Mencatat Nama Provider, Base URL / Chat Completions, Key Name, API Key, dan Default Model.
   - **Tombol Auto-Fill Form**: Saat modal `Add API Key` terbuka di 9Router, klik tombol **Auto-Fill Form** di 9ReLoad untuk mengisi input form secara otomatis tanpa perlu copas satu per satu.
   - Simpan permanen di `chrome.storage.local`.

3. **Penyimpanan Riwayat & Model Otomatis**:
   - Setelah batch test selesai, seluruh model (baik yang sukses/hijau maupun yang gagal/merah) otomatis dicatat dan diarsipkan ke dalam penyimpanan ekstensi lengkap dengan nama provider, kode model, dan tanggal.

4. **Bersihkan Model Gagal (Hapus Model Merah)**:
   - Tombol **Bersihkan Model Gagal** muncul otomatis saat ada model yang berstatus merah.
   - **Aman**: Sebelum dihapus dari 9Router, seluruh data model gagal disimpan ke dalam tab **Arsip & Log** ekstensi sehingga Anda tetap memiliki catatannya jika ingin mencobanya lagi di masa depan.
   - Menghapus otomatis model-model merah dari daftar 9Router secara berurutan.

5. **Struktur Folder Bersih**:
   - Seluruh file referensi HTML, teks, dan laporan sebelumnya dipindahkan rapi ke dalam folder `docs/`.

---

## 🚀 Cara Memperbarui Ekstensi di Browser

1. Buka `chrome://extensions` di browser Anda.
2. Pastikan **Developer mode** di pojok kanan atas aktif.
3. Klik ikon **Reload 🔄** pada kartu ekstensi **9ReLoad** (pastikan versinya menjadi `1.1.0`).
4. Refresh tab 9Router Anda di `http://localhost:20128/dashboard/providers`.
