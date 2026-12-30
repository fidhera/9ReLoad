/**
 * 9ReLoad Popup Controller v1.4.0
 */

document.addEventListener('DOMContentLoaded', async () => {
  // F12: Sinkronisasi Versi Otomatis dari manifest.json
  const manifestVersion = chrome.runtime?.getManifest?.().version || '1.4.0';
  document.querySelectorAll('.js-ext-version').forEach(el => {
    el.textContent = `v${manifestVersion}`;
  });
  document.querySelectorAll('.js-ext-version-num').forEach(el => {
    el.textContent = manifestVersion;
  });

  // Elements: Header & Tabs
  const connBadge = document.getElementById('conn-badge');
  const connText = document.getElementById('conn-text');
  const tabButtons = document.querySelectorAll('.tab-btn');
  const tabPanes = document.querySelectorAll('.tab-pane');

  // Elements: Tester
  const statTotal = document.getElementById('stat-total');
  const statPassed = document.getElementById('stat-passed');
  const statFailed = document.getElementById('stat-failed');
  const statusPill = document.getElementById('tester-status-pill');
  const btnStart = document.getElementById('btn-start');
  const btnStop = document.getElementById('btn-stop');
  const btnCleanFailed = document.getElementById('btn-clean-failed');

  // Elements: Vault
  const btnToggleAddKey = document.getElementById('btn-toggle-add-key');
  const addKeyForm = document.getElementById('add-key-form');
  const btnSaveKey = document.getElementById('btn-save-key');
  const btnCancelKey = document.getElementById('btn-cancel-key');
  const vaultKeysList = document.getElementById('vault-keys-list');

  const inputProviderName = document.getElementById('input-provider-name');
  const inputBaseUrl = document.getElementById('input-base-url');
  const inputKeyName = document.getElementById('input-key-name');
  const inputApiKey = document.getElementById('input-api-key');
  const inputDefaultModel = document.getElementById('input-default-model');

  // Elements: Archive
  const archiveCount = document.getElementById('archive-count');
  const archiveList = document.getElementById('archive-list');
  const btnCopyArchiveMd = document.getElementById('btn-copy-archive-md');
  const btnClearArchive = document.getElementById('btn-clear-archive');

  // Elements: Backup (F12)
  const bkStatCache = document.getElementById('bk-stat-cache');
  const bkStatPins = document.getElementById('bk-stat-pins');
  const bkStatArchive = document.getElementById('bk-stat-archive');
  const bkStatVault = document.getElementById('bk-stat-vault');
  const chkExportVault = document.getElementById('chk-export-vault');
  const btnExportBackup = document.getElementById('btn-export-backup');
  const selectImportMode = document.getElementById('select-import-mode');
  const inputImportFile = document.getElementById('input-import-file');
  const btnImportBackup = document.getElementById('btn-import-backup');
  const backupStatus = document.getElementById('backup-status');

  const BACKUP_WHITELIST = [
    'reload_v12_model_cache',
    'reload_v12_settings',
    'reload_v13_providers_prefs',
    'reload_v14_combo_prefs',
    'nine_reload_archive',
    'nine_reload_vault'
  ];

  // 1. Tab Switching
  tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      tabButtons.forEach(b => b.classList.remove('active'));
      tabPanes.forEach(p => p.classList.remove('active'));

      btn.classList.add('active');
      const target = document.getElementById(btn.getAttribute('data-tab'));
      if (target) target.classList.add('active');

      if (btn.getAttribute('data-tab') === 'tab-vault') renderVault();
      if (btn.getAttribute('data-tab') === 'tab-archive') renderArchive();
      if (btn.getAttribute('data-tab') === 'tab-backup') renderBackupStats();
    });
  });

  // 2. Tab Detection & Content Script Messaging
  let activeTab = null;
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tabs && tabs[0];
  } catch (e) {
    // Abaikan
  }

  const is9Router = activeTab && activeTab.url && (
    activeTab.url.includes('localhost:20128') ||
    activeTab.url.includes('127.0.0.1:20128') ||
    activeTab.url.includes('/dashboard')
  );

  function syncTabStatus() {
    if (!is9Router || !activeTab) {
      connBadge.className = 'conn-badge idle';
      connText.textContent = 'Buka 9Router';
      btnStart.disabled = true;
      btnStop.disabled = true;
      btnCleanFailed.disabled = true;
      return;
    }

    connBadge.className = 'conn-badge connected';
    connText.textContent = 'Terhubung';

    // Kirim pesan dengan safe check runtime.lastError
    chrome.tabs.sendMessage(activeTab.id, { action: 'GET_STATUS' }, response => {
      if (chrome.runtime.lastError || !response) {
        // Tab belum selesai memuat content script, abaikan error
        btnStart.disabled = false;
        return;
      }

      statTotal.textContent = response.stats.total || 0;
      statPassed.textContent = response.stats.passed || 0;
      statFailed.textContent = response.stats.failed || 0;

      if (response.isRunning) {
        statusPill.className = 'status-pill running';
        statusPill.textContent = response.isPaused ? 'Dijeda' : 'Menguji...';
        btnStart.disabled = true;
        btnStop.disabled = false;
        btnCleanFailed.disabled = true;
      } else {
        statusPill.className = 'status-pill idle';
        statusPill.textContent = 'Siap';
        btnStart.disabled = false;
        btnStop.disabled = true;
        btnCleanFailed.disabled = (response.stats.failed || 0) === 0;
      }
    });
  }

  syncTabStatus();

  // 3. Tester Actions
  btnStart.addEventListener('click', () => {
    if (!activeTab) return;
    chrome.tabs.sendMessage(activeTab.id, { action: 'START_TEST' }, () => {
      if (chrome.runtime.lastError) return;
      window.close();
    });
  });

  btnStop.addEventListener('click', () => {
    if (!activeTab) return;
    chrome.tabs.sendMessage(activeTab.id, { action: 'STOP_TEST' }, () => {
      if (chrome.runtime.lastError) return;
      syncTabStatus();
    });
  });

  btnCleanFailed.addEventListener('click', () => {
    if (!activeTab) return;
    if (confirm('Simpan semua model gagal ke Arsip dan hapus dari 9Router?')) {
      chrome.tabs.sendMessage(activeTab.id, { action: 'CLEAN_FAILED_MODELS' }, res => {
        if (chrome.runtime.lastError) return;
        syncTabStatus();
        renderArchive();
      });
    }
  });

  // 4. Vault Management (chrome.storage.local)
  btnToggleAddKey.addEventListener('click', () => {
    addKeyForm.classList.toggle('hidden');
  });

  btnCancelKey.addEventListener('click', () => {
    addKeyForm.classList.add('hidden');
  });

  btnSaveKey.addEventListener('click', async () => {
    const provider = inputProviderName.value.trim() || 'Custom Provider';
    const baseUrl = inputBaseUrl.value.trim();
    const keyName = inputKeyName.value.trim() || 'Default Key';
    const apiKey = inputApiKey.value.trim();
    const defaultModel = inputDefaultModel.value.trim() || 'gpt-4o-mini';

    if (!apiKey) {
      alert('API Key wajib diisi!');
      return;
    }

    const { nine_reload_vault = [] } = await chrome.storage.local.get('nine_reload_vault');
    nine_reload_vault.unshift({
      id: 'k_' + Date.now(),
      provider,
      baseUrl,
      keyName,
      apiKey,
      defaultModel,
      createdAt: new Date().toLocaleDateString()
    });

    await chrome.storage.local.set({ nine_reload_vault });
    addKeyForm.classList.add('hidden');
    inputApiKey.value = '';
    inputKeyName.value = '';
    renderVault();
  });

  async function renderVault() {
    const { nine_reload_vault = [] } = await chrome.storage.local.get('nine_reload_vault');
    vaultKeysList.innerHTML = '';

    if (nine_reload_vault.length === 0) {
      vaultKeysList.innerHTML = `
        <div style="text-align:center; padding: 20px; color: var(--text-dim); font-size: 11px;">
          Belum ada key tersimpan. Klik "+ Tambah Key" untuk mencatat API key dan Base URL Anda.
        </div>
      `;
      return;
    }

    nine_reload_vault.forEach(item => {
      const card = document.createElement('div');
      card.className = 'vault-card';
      card.innerHTML = `
        <div class="vault-card-top">
          <span class="vault-provider">${escapeHtml(item.provider)}</span>
          <span class="vault-key-name">${escapeHtml(item.keyName)}</span>
        </div>
        ${item.baseUrl ? `<div class="vault-url">${escapeHtml(item.baseUrl)}</div>` : ''}
        <div class="vault-actions">
          <button class="btn-xs btn-autofill" title="Isi otomatis ke modal 9Router">
            <span class="material-symbols-outlined text-[13px]">input</span>
            <span>Auto-Fill Form</span>
          </button>
          <button class="btn-xs btn-copy-key" title="Salin API Key">
            <span class="material-symbols-outlined text-[13px]">content_copy</span>
            <span>Copy Key</span>
          </button>
          <button class="btn-xs btn-delete-key text-dim" style="margin-left: auto;">
            <span class="material-symbols-outlined text-[13px]">delete</span>
          </button>
        </div>
      `;

      // Auto-fill button
      card.querySelector('.btn-autofill').addEventListener('click', () => {
        if (!activeTab) return;
        chrome.tabs.sendMessage(activeTab.id, {
          action: 'AUTO_FILL_MODAL',
          data: {
            name: item.keyName,
            apiKey: item.apiKey,
            defaultModel: item.defaultModel
          }
        }, () => {
          if (chrome.runtime.lastError) return;
          window.close();
        });
      });

      // Copy key button
      card.querySelector('.btn-copy-key').addEventListener('click', () => {
        navigator.clipboard.writeText(item.apiKey);
        card.querySelector('.btn-copy-key span:last-child').textContent = 'Disalin!';
        setTimeout(() => {
          card.querySelector('.btn-copy-key span:last-child').textContent = 'Copy Key';
        }, 1500);
      });

      // Delete key button
      card.querySelector('.btn-delete-key').addEventListener('click', async () => {
        if (confirm(`Hapus key "${item.keyName}"?`)) {
          const updated = nine_reload_vault.filter(k => k.id !== item.id);
          await chrome.storage.local.set({ nine_reload_vault: updated });
          renderVault();
        }
      });

      vaultKeysList.appendChild(card);
    });
  }

  // 5. Archive & Logs Management
  async function renderArchive() {
    const { nine_reload_archive = [] } = await chrome.storage.local.get('nine_reload_archive');
    archiveList.innerHTML = '';
    archiveCount.textContent = `${nine_reload_archive.length} Model Terarsip`;

    if (nine_reload_archive.length === 0) {
      archiveList.innerHTML = `
        <div style="text-align:center; padding: 20px; color: var(--text-dim); font-size: 11px;">
          Belum ada riwayat model gagal/tersimpan.
        </div>
      `;
      return;
    }

    nine_reload_archive.slice(0, 100).forEach(item => {
      const el = document.createElement('div');
      el.className = `archive-item ${item.status === 'passed' ? 'passed' : 'failed'}`;
      el.innerHTML = `
        <div>
          <div class="archive-name">${escapeHtml(item.name)}</div>
          <div class="archive-code">${escapeHtml(item.code || '')}</div>
        </div>
        <button class="btn-xs btn-copy-single" title="Salin Model ID">
          <span class="material-symbols-outlined text-[12px]">content_copy</span>
        </button>
      `;

      el.querySelector('.btn-copy-single').addEventListener('click', () => {
        navigator.clipboard.writeText(item.name);
      });

      archiveList.appendChild(el);
    });
  }

  btnCopyArchiveMd.addEventListener('click', async () => {
    const { nine_reload_archive = [] } = await chrome.storage.local.get('nine_reload_archive');
    if (nine_reload_archive.length === 0) {
      alert('Arsip kosong!');
      return;
    }

    let md = `### Arsip Model 9Router (${new Date().toLocaleString()})\n\n`;
    md += `| No | Model | Endpoint / Code | Status |\n|---|---|---|---|\n`;
    nine_reload_archive.forEach((m, idx) => {
      md += `| ${idx + 1} | ${m.name} | \`${m.code || ''}\` | ${m.status} |\n`;
    });

    navigator.clipboard.writeText(md).then(() => {
      alert('Seluruh data arsip berhasil disalin dalam format Markdown!');
    });
  });

  btnClearArchive.addEventListener('click', async () => {
    if (confirm('Hapus seluruh riwayat dan arsip model?')) {
      await chrome.storage.local.set({ nine_reload_archive: [] });
      renderArchive();
    }
  });

  // 6. Backup & Restore JSON (F12)
  function showBackupStatus(message, type = 'success') {
    if (!backupStatus) return;
    backupStatus.textContent = message;
    backupStatus.className = `backup-status ${type}`;
  }

  function countCachedModels(cacheObj) {
    if (!cacheObj || typeof cacheObj !== 'object') return 0;
    let total = 0;
    for (const provMap of Object.values(cacheObj)) {
      if (provMap && typeof provMap === 'object') {
        total += Object.keys(provMap).length;
      }
    }
    return total;
  }

  async function renderBackupStats() {
    try {
      const data = await chrome.storage.local.get(BACKUP_WHITELIST);
      const cacheCount = countCachedModels(data.reload_v12_model_cache);
      const pinsCount = Array.isArray(data.reload_v13_providers_prefs?.pinnedProviders)
        ? data.reload_v13_providers_prefs.pinnedProviders.length
        : 0;
      const archiveLen = Array.isArray(data.nine_reload_archive) ? data.nine_reload_archive.length : 0;
      const vaultLen = Array.isArray(data.nine_reload_vault) ? data.nine_reload_vault.length : 0;

      if (bkStatCache) bkStatCache.textContent = cacheCount;
      if (bkStatPins) bkStatPins.textContent = pinsCount;
      if (bkStatArchive) bkStatArchive.textContent = archiveLen;
      if (bkStatVault) bkStatVault.textContent = vaultLen;
    } catch (e) {
      showBackupStatus('Gagal membaca statistik storage lokal.', 'error');
    }
  }

  function buildBackupFilename() {
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const ymd = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
    const hm = `${pad(now.getHours())}${pad(now.getMinutes())}`;
    return `9reload-backup-${ymd}-${hm}.json`;
  }

  btnExportBackup?.addEventListener('click', async () => {
    try {
      const includesVault = Boolean(chkExportVault?.checked);
      const keysToRead = includesVault
        ? BACKUP_WHITELIST
        : BACKUP_WHITELIST.filter(k => k !== 'nine_reload_vault');

      const stored = await chrome.storage.local.get(keysToRead);
      const exportData = {
        reload_v12_model_cache: stored.reload_v12_model_cache || {},
        reload_v12_settings: stored.reload_v12_settings || {},
        reload_v13_providers_prefs: stored.reload_v13_providers_prefs || {},
        reload_v14_combo_prefs: stored.reload_v14_combo_prefs || { codingModels: [] },
        nine_reload_archive: Array.isArray(stored.nine_reload_archive) ? stored.nine_reload_archive : []
      };
      if (includesVault) {
        exportData.nine_reload_vault = Array.isArray(stored.nine_reload_vault) ? stored.nine_reload_vault : [];
      }

      const payload = {
        app: '9ReLoad',
        schemaVersion: manifestVersion,
        exportedAt: new Date().toISOString(),
        includesVault,
        data: exportData
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = buildBackupFilename();
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      showBackupStatus(
        includesVault
          ? 'Backup berhasil diekspor (termasuk API Key Vault sensitif).'
          : 'Backup berhasil diekspor tanpa API Key Vault.',
        'success'
      );
    } catch (e) {
      showBackupStatus(`Gagal mengekspor backup: ${e.message || e}`, 'error');
    }
  });

  btnImportBackup?.addEventListener('click', async () => {
    const file = inputImportFile?.files?.[0];
    if (!file) {
      showBackupStatus('Pilih file backup .json terlebih dahulu.', 'error');
      return;
    }

    let parsed;
    try {
      const text = await file.text();
      parsed = JSON.parse(text);
    } catch (_) {
      showBackupStatus('File tidak valid: gagal membaca format JSON.', 'error');
      return;
    }

    if (!parsed || parsed.app !== '9ReLoad' || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
      showBackupStatus('Format backup ditolak: harus memiliki app === "9ReLoad" dan objek data.', 'error');
      return;
    }

    // Whitelist ketat hanya 5 kunci resmi
    const incoming = {};
    for (const key of BACKUP_WHITELIST) {
      if (Object.prototype.hasOwnProperty.call(parsed.data, key) && parsed.data[key] !== undefined) {
        incoming[key] = parsed.data[key];
      }
    }

    const incomingKeys = Object.keys(incoming);
    if (incomingKeys.length === 0) {
      showBackupStatus('Tidak ada kunci data 9ReLoad yang valid di dalam file backup.', 'error');
      return;
    }

    const mode = selectImportMode?.value === 'replace' ? 'replace' : 'merge';
    const hasVault = Object.prototype.hasOwnProperty.call(incoming, 'nine_reload_vault');
    const codingCount = Array.isArray(incoming.reload_v14_combo_prefs?.codingModels)
      ? incoming.reload_v14_combo_prefs.codingModels.length
      : 0;
    const summaryLines = [
      `Mode: ${mode === 'replace' ? 'REPLACE (Timpa penuh)' : 'MERGE (Gabungkan)'}`,
      `Cache model: ${countCachedModels(incoming.reload_v12_model_cache)} entri`,
      `Provider pin: ${Array.isArray(incoming.reload_v13_providers_prefs?.pinnedProviders) ? incoming.reload_v13_providers_prefs.pinnedProviders.length : 0}`,
      `Tag Coding: ${codingCount} model`,
      `Arsip: ${Array.isArray(incoming.nine_reload_archive) ? incoming.nine_reload_archive.length : 0} entri`
    ];
    if (hasVault) {
      summaryLines.push(`⚠️ PERINGATAN: File ini mengandung ${Array.isArray(incoming.nine_reload_vault) ? incoming.nine_reload_vault.length : 0} API Key Vault sensitif!`);
    }

    if (!confirm(`Konfirmasi Import Backup 9ReLoad:\n\n${summaryLines.join('\n')}\n\nLanjutkan?`)) {
      return;
    }

    try {
      const toWrite = {};
      if (mode === 'replace') {
        Object.assign(toWrite, incoming);
      } else {
        const existing = await chrome.storage.local.get(BACKUP_WHITELIST);

        if (incoming.reload_v12_model_cache && typeof incoming.reload_v12_model_cache === 'object') {
          const mergedCache = { ...(existing.reload_v12_model_cache || {}) };
          for (const [prov, models] of Object.entries(incoming.reload_v12_model_cache)) {
            if (models && typeof models === 'object') {
              mergedCache[prov] = { ...(mergedCache[prov] || {}), ...models };
            }
          }
          toWrite.reload_v12_model_cache = mergedCache;
        }

        if (incoming.reload_v12_settings && typeof incoming.reload_v12_settings === 'object') {
          const oldSet = existing.reload_v12_settings || {};
          const newSet = incoming.reload_v12_settings;
          toWrite.reload_v12_settings = {
            global: { ...(oldSet.global || {}), ...(newSet.global || {}) },
            perProvider: { ...(oldSet.perProvider || {}), ...(newSet.perProvider || {}) }
          };
        }

        if (incoming.reload_v13_providers_prefs && typeof incoming.reload_v13_providers_prefs === 'object') {
          const oldPrefs = existing.reload_v13_providers_prefs || {};
          const newPrefs = incoming.reload_v13_providers_prefs;
          const oldPins = Array.isArray(oldPrefs.pinnedProviders) ? oldPrefs.pinnedProviders : [];
          const newPins = Array.isArray(newPrefs.pinnedProviders) ? newPrefs.pinnedProviders : [];
          toWrite.reload_v13_providers_prefs = {
            ...oldPrefs,
            ...newPrefs,
            pinnedProviders: Array.from(new Set([...oldPins, ...newPins]))
          };
        }

        if (incoming.reload_v14_combo_prefs && typeof incoming.reload_v14_combo_prefs === 'object') {
          const oldCombo = existing.reload_v14_combo_prefs || {};
          const newCombo = incoming.reload_v14_combo_prefs;
          const oldCoding = Array.isArray(oldCombo.codingModels) ? oldCombo.codingModels : [];
          const newCoding = Array.isArray(newCombo.codingModels) ? newCombo.codingModels : [];
          toWrite.reload_v14_combo_prefs = {
            ...oldCombo,
            ...newCombo,
            codingModels: Array.from(new Set([...oldCoding, ...newCoding]))
          };
        }

        if (Array.isArray(incoming.nine_reload_archive)) {
          const oldArch = Array.isArray(existing.nine_reload_archive) ? existing.nine_reload_archive : [];
          const mergedArch = [
            ...incoming.nine_reload_archive,
            ...oldArch.filter(o => !incoming.nine_reload_archive.some(n => n.name === o.name))
          ];
          toWrite.nine_reload_archive = mergedArch;
        }

        if (Array.isArray(incoming.nine_reload_vault)) {
          const oldVault = Array.isArray(existing.nine_reload_vault) ? existing.nine_reload_vault : [];
          const mergedVault = [
            ...incoming.nine_reload_vault,
            ...oldVault.filter(o => !incoming.nine_reload_vault.some(n => n.id === o.id || (n.apiKey && n.apiKey === o.apiKey)))
          ];
          toWrite.nine_reload_vault = mergedVault;
        }
      }

      await chrome.storage.local.set(toWrite);
      if (inputImportFile) inputImportFile.value = '';

      await renderBackupStats();
      await renderVault();
      await renderArchive();
      showBackupStatus(`Import berhasil (${mode.toUpperCase()}): ${Object.keys(toWrite).length} kategori dipulihkan.`, 'success');
    } catch (e) {
      showBackupStatus(`Gagal menyimpan data import: ${e.message || e}`, 'error');
    }
  });

  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[m]);
  }
});
