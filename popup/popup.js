/**
 * 9ReLoad Popup Controller v1.1.0
 */

document.addEventListener('DOMContentLoaded', async () => {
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

  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[m]);
  }
});
