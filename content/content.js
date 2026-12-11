/**
 * 9ReLoad Content Script v1.1.0
 * Fitur: Auto-Test, Vault API Key, Auto-Fill, Bersihkan Model Gagal (Anti-Lag Engine)
 */

(function () {
  if (window.__NINE_RELOAD_LOADED__) return;
  window.__NINE_RELOAD_LOADED__ = true;

  // State Engine
  const state = {
    isRunning: false,
    isPaused: false,
    mode: 'untested', // 'untested' | 'failed' | 'all'
    delayMs: 800,
    timeoutMs: 15000,
    queue: [],
    currentIndex: 0,
    stats: {
      total: 0,
      tested: 0,
      passed: 0,
      failed: 0
    },
    resultsLog: []
  };

  // Toast System (Tema Oranye & Material Symbols)
  let toastEl = null;
  function showToast(message, iconName = 'info') {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'nine-reload-toast';
      document.body.appendChild(toastEl);
    }
    toastEl.innerHTML = `
      <span class="material-symbols-outlined text-primary text-[18px]">${iconName}</span>
      <span>${message}</span>
    `;
    toastEl.classList.add('show');
    clearTimeout(toastEl._timer);
    toastEl._timer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, 2800);
  }

  // Deteksi Seluruh Baris Model di Bagian "Available Models"
  function getModelRows() {
    const buttons = Array.from(document.querySelectorAll('button')).filter(btn => {
      const text = btn.innerText || btn.textContent || '';
      const hasScienceIcon = text.includes('science') || 
                             Boolean(btn.querySelector('.material-symbols-outlined')?.textContent?.includes('science'));
      
      const parentWrap = btn.closest('.group\\/btn') || btn.parentElement;
      const tooltip = parentWrap?.querySelector('span')?.textContent?.trim();
      const hasTestTooltip = tooltip === 'Test';

      return hasScienceIcon || hasTestTooltip;
    });

    const rows = [];
    const seenCards = new Set();

    for (const btn of buttons) {
      let card = btn.closest('.flex.items-center.gap-3.p-3.rounded-lg') ||
                 btn.closest('[class*="rounded-lg"][class*="border"]') ||
                 btn.parentElement?.parentElement?.parentElement?.parentElement;

      if (card && !seenCards.has(card)) {
        seenCards.add(card);

        rows.push({
          card,
          btn,
          getName: () => {
            const p = card.querySelector('p.text-sm.font-medium, p.truncate') || card.querySelector('code');
            return p ? p.textContent.trim() : 'Unknown Model';
          },
          getCode: () => {
            const code = card.querySelector('code');
            return code ? code.textContent.trim() : '';
          },
          getStatus: () => {
            const iconEl = card.querySelector('.material-symbols-outlined');
            const iconText = iconEl ? iconEl.textContent.trim() : '';
            const cardClass = card.className || '';
            const iconStyle = iconEl ? (iconEl.getAttribute('style') || '') : '';

            // Sukses
            if (
              iconText === 'check_circle' ||
              cardClass.includes('border-green') ||
              iconStyle.includes('34, 197, 94') ||
              iconStyle.includes('#22c55e')
            ) {
              return 'passed';
            }

            // Gagal
            if (
              iconText === 'error' ||
              iconText === 'cancel' ||
              iconText === 'close' ||
              cardClass.includes('border-red') ||
              iconStyle.includes('239, 68, 68') ||
              iconStyle.includes('#ef4444')
            ) {
              return 'failed';
            }

            // Loading
            if (btn.disabled || card.querySelector('.animate-spin') || iconText === 'sync' || iconText === 'hourglass_top') {
              return 'running';
            }

            return 'untested';
          }
        });
      }
    }

    return rows;
  }

  // Ambil Info Provider Saat Ini (Nama & Base URL)
  function getCurrentProviderInfo() {
    const titleEl = document.querySelector('h1.text-2xl, h1.truncate');
    const urlEl = document.querySelector('p.break-all');
    let providerName = titleEl ? titleEl.textContent.trim() : '';
    let baseUrl = urlEl ? urlEl.textContent.replace(/Chat Completions ·\s*/i, '').trim() : '';

    return { providerName, baseUrl };
  }

  // Cek apakah layout halaman menggunakan grid kanan-kiri (flex-wrap / sm:w-auto) yang mendukung test serentak
  function isParallelGridSupported(rows = null) {
    const list = rows || getModelRows();
    if (list.length === 0) return false;
    return list.some(r => r.card.className.includes('sm:w-auto') || Boolean(r.card.closest('.flex-wrap')));
  }

  // Menguji satu model secara asynchronous
  async function testSingleModel(modelItem, { parallel = false } = {}) {
    const { card, btn, getName, getCode, getStatus } = modelItem;
    const modelName = getName();

    card.classList.add('nr-row-active-test');
    let badge = card.querySelector('.nr-active-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'nr-active-badge';
      badge.innerHTML = `<span class="material-symbols-outlined text-[10px]">science</span> UJI AKTIF`;
      card.appendChild(badge);
    }

    if (!parallel) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      updateDockStatus(`Menguji: ${modelName}`);
    }

    btn.click();

    const result = await new Promise(resolve => {
      let resolved = false;
      const startTime = Date.now();

      const finish = (val) => {
        if (resolved) return;
        resolved = true;
        observer.disconnect();
        clearInterval(pollTimer);
        resolve(val);
      };

      const observer = new MutationObserver(() => {
        if (!state.isRunning) return finish('stopped');
        const current = getStatus();
        if (current === 'passed' || current === 'failed') finish(current);
      });

      observer.observe(card, {
        attributes: true,
        subtree: true,
        childList: true,
        attributeFilter: ['class', 'style', 'disabled']
      });

      const pollTimer = setInterval(() => {
        if (!state.isRunning) return finish('stopped');
        const current = getStatus();
        if (current === 'passed' || current === 'failed') {
          finish(current);
        } else if (Date.now() - startTime >= state.timeoutMs) {
          finish('timeout');
        }
      }, 250);
    });

    card.classList.remove('nr-row-active-test');
    if (badge) badge.remove();
    if (result === 'stopped') return;

    const finalStatus = (result === 'passed') ? 'passed' : 'failed';
    state.resultsLog.push({
      name: modelName,
      code: getCode(),
      status: finalStatus,
      rawResult: result,
      time: new Date().toLocaleTimeString()
    });

    if (finalStatus === 'passed') {
      state.stats.passed++;
    } else {
      state.stats.failed++;
    }
    state.stats.tested++;

    updateAllUI();

    if (!parallel && state.delayMs > 0) {
      await new Promise(r => setTimeout(r, state.delayMs));
    }
  }

  function getTargetRows() {
    const allRows = getModelRows();
    if (allRows.length === 0) {
      showToast('Tidak ada tombol test model di halaman ini', 'error');
      return null;
    }

    let targets = allRows;
    if (state.mode === 'untested') {
      targets = allRows.filter(r => r.getStatus() === 'untested');
    } else if (state.mode === 'failed') {
      targets = allRows.filter(r => r.getStatus() === 'failed');
    }

    if (targets.length === 0) {
      showToast(`Semua model sudah selesai (Filter: ${state.mode})`, 'check_circle');
      return null;
    }
    return targets;
  }

  function initBatchState(targets) {
    state.queue = targets;
    state.currentIndex = 0;
    state.isRunning = true;
    state.isPaused = false;
    state.stats.total = targets.length;
    state.stats.tested = 0;
    state.stats.passed = 0;
    state.stats.failed = 0;
    state.resultsLog = [];
    updateAllUI();
  }

  function finishBatchRun() {
    const wasRunning = state.isRunning;
    state.isRunning = false;
    state.isPaused = false;
    updateAllUI();
    updateDockStatus(wasRunning ? 'Batch test selesai' : 'Pengujian dihentikan');

    if (wasRunning) {
      showToast(`Selesai! Sukses: ${state.stats.passed}, Gagal: ${state.stats.failed}`, 'check_circle');
      autoSaveTestResults();
    }
  }

  // Batch Test Loop (Otomatis serentak di layout kanan-kiri, berurutan di layout list vertikal)
  async function startAutoTest() {
    if (state.isRunning) return;
    if (isParallelGridSupported()) {
      return startParallelTest();
    }

    const targets = getTargetRows();
    if (!targets) return;

    initBatchState(targets);
    showToast(`Memulai batch test: ${targets.length} model`, 'play_arrow');

    while (state.currentIndex < state.queue.length) {
      if (!state.isRunning) break;

      while (state.isPaused) {
        if (!state.isRunning) break;
        await new Promise(r => setTimeout(r, 200));
      }

      const item = state.queue[state.currentIndex];
      try {
        await testSingleModel(item);
      } catch (err) {
        console.error('9ReLoad Error:', err);
      }

      state.currentIndex++;
    }

    finishBatchRun();
  }

  // Parallel Batch Test (Serentak untuk tampilan model detail kanan-kiri)
  async function startParallelTest() {
    if (state.isRunning) return;
    const targets = getTargetRows();
    if (!targets) return;

    initBatchState(targets);
    updateDockStatus(`Menguji serentak: ${targets.length} model`);
    showToast(`Menguji serentak ${targets.length} model...`, 'bolt');

    await Promise.all(
      targets.map(item =>
        testSingleModel(item, { parallel: true }).catch(err => {
          console.error('9ReLoad Parallel Error:', err);
        })
      )
    );

    finishBatchRun();
  }

  function pauseAutoTest() {
    if (!state.isRunning) return;
    state.isPaused = !state.isPaused;
    updateAllUI();
    showToast(state.isPaused ? 'Pengujian dijeda' : 'Melanjutkan pengujian', 'pause');
  }

  function stopAutoTest() {
    state.isRunning = false;
    state.isPaused = false;
    document.querySelectorAll('.nr-row-active-test').forEach(el => el.classList.remove('nr-row-active-test'));
    document.querySelectorAll('.nr-active-badge').forEach(el => el.remove());
    updateAllUI();
    updateDockStatus('Pengujian dihentikan');
    showToast('Pengujian dihentikan', 'stop');
  }

  // Simpan Hasil ke chrome.storage.local
  async function autoSaveTestResults() {
    if (state.resultsLog.length === 0) return;
    const { providerName, baseUrl } = getCurrentProviderInfo();

    try {
      const { nine_reload_archive = [] } = await chrome.storage.local.get('nine_reload_archive');
      const newItems = state.resultsLog.map(item => ({
        name: item.name,
        code: item.code,
        status: item.status,
        provider: providerName,
        baseUrl: baseUrl,
        date: new Date().toLocaleDateString()
      }));

      // Gabungkan tanpa duplikat (update status terbaru)
      const merged = [...newItems, ...nine_reload_archive.filter(old => !newItems.some(n => n.name === old.name))];
      await chrome.storage.local.set({ nine_reload_archive: merged });
    } catch (e) {
      console.error('Gagal menyimpan hasil tes:', e);
    }
  }

  // Fitur 4: Bersihkan / Hapus Model Gagal Secara Otomatis
  async function cleanFailedModels() {
    const allRows = getModelRows();
    const failedRows = allRows.filter(r => r.getStatus() === 'failed');

    if (failedRows.length === 0) {
      showToast('Tidak ada model gagal untuk dihapus', 'info');
      return;
    }

    const { providerName, baseUrl } = getCurrentProviderInfo();

    // 1. Simpan ke Arsip Terlebih Dahulu
    try {
      const { nine_reload_archive = [] } = await chrome.storage.local.get('nine_reload_archive');
      const failedData = failedRows.map(r => ({
        name: r.getName(),
        code: r.getCode(),
        status: 'failed',
        provider: providerName,
        baseUrl: baseUrl,
        archivedAt: new Date().toLocaleString()
      }));

      const merged = [...failedData, ...nine_reload_archive.filter(old => !failedData.some(n => n.name === old.name))];
      await chrome.storage.local.set({ nine_reload_archive: merged });
    } catch (e) {
      console.error('Gagal mengarsipkan model gagal:', e);
    }

    showToast(`Mengarsipkan & menghapus ${failedRows.length} model gagal...`, 'delete_sweep');

    // 2. Klik Tombol Hapus pada Setiap Baris Gagal
    let deletedCount = 0;
    for (const item of failedRows) {
      // Tombol delete biasanya memiliki title "Remove model" atau icon delete
      const delBtn = item.card.querySelector('button[title*="Remove"], button.text-red-500, button:has(.material-symbols-outlined:contains("delete"))') ||
                     Array.from(item.card.querySelectorAll('button')).find(b => b.textContent.includes('delete') || b.querySelector('.material-symbols-outlined')?.textContent === 'delete');

      if (delBtn) {
        delBtn.click();
        deletedCount++;

        // Cek jika ada dialog konfirmasi penghapusan dari 9Router
        await new Promise(r => setTimeout(r, 150));
        const confirmBtn = document.querySelector('[role="dialog"] button.bg-red-500, [role="dialog"] button:contains("Delete")');
        if (confirmBtn) confirmBtn.click();

        await new Promise(r => setTimeout(r, 150));
      }
    }

    showToast(`${deletedCount} model gagal berhasil dihapus dan diarsipkan!`, 'check_circle');
    refreshCounts();
  }

  // Fitur 2: Auto-Fill Modal "Add API Key"
  function handleAutoFillModal(data) {
    // Cari modal aktif
    const modal = document.querySelector('[role="dialog"]') ||
                  document.querySelector('.fixed.inset-0') ||
                  document.querySelector('.bg-surface.border.rounded-\\[14px\\]') ||
                  document.body;

    if (!modal) return;

    // Cari input: Name, API Key, Default Model
    const inputs = Array.from(modal.querySelectorAll('input'));
    const nameInput = inputs.find(i => i.placeholder?.includes('Key') || i.value === 'LTen') || inputs[0];
    const keyInput = inputs.find(i => i.type === 'password' || i.placeholder === '') || inputs[1];
    const modelInput = inputs.find(i => i.placeholder?.includes('gpt-') || i.placeholder?.includes('mini')) || inputs[2];

    if (nameInput && data.name) {
      setNativeValue(nameInput, data.name);
    }
    if (keyInput && data.apiKey) {
      setNativeValue(keyInput, data.apiKey);
    }
    if (modelInput && data.defaultModel) {
      setNativeValue(modelInput, data.defaultModel);
    }

    showToast('Data API Key berhasil diisi otomatis!', 'check_circle');
  }

  function setNativeValue(element, value) {
    const valueSetter = Object.getOwnPropertyDescriptor(element, 'value')?.set;
    const prototype = Object.getPrototypeOf(element);
    const prototypeValueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;

    if (prototypeValueSetter && valueSetter !== prototypeValueSetter) {
      prototypeValueSetter.call(element, value);
    } else if (valueSetter) {
      valueSetter.call(element, value);
    } else {
      element.value = value;
    }

    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Deteksi Modal "Add API Key" dan Sisipkan Tombol Auto-Fill
  function checkAddKeyModal() {
    const modalHeading = Array.from(document.querySelectorAll('h2')).find(h => h.textContent.includes('Add') && h.textContent.includes('API Key'));
    if (!modalHeading) return;

    const modalBody = modalHeading.closest('.bg-surface') || modalHeading.parentElement?.parentElement;
    if (!modalBody || modalBody.querySelector('.nr-modal-autofill-bar')) return;

    const bar = document.createElement('div');
    bar.className = 'nr-modal-autofill-bar';
    bar.innerHTML = `
      <span>Punya key di Vault 9ReLoad?</span>
      <button class="nr-modal-autofill-btn" id="btn-quick-autofill">
        <span class="material-symbols-outlined text-[14px]">input</span>
        <span>Auto-Fill Vault</span>
      </button>
    `;

    modalHeading.parentElement.appendChild(bar);

    document.getElementById('btn-quick-autofill')?.addEventListener('click', async () => {
      const { nine_reload_vault = [] } = await chrome.storage.local.get('nine_reload_vault');
      if (nine_reload_vault.length === 0) {
        showToast('Vault kosong. Buka popup 9ReLoad untuk menambah key.', 'info');
        return;
      }
      // Ambil key pertama atau yang cocok
      const keyData = nine_reload_vault[0];
      handleAutoFillModal({
        name: keyData.keyName,
        apiKey: keyData.apiKey,
        defaultModel: keyData.defaultModel
      });
    });
  }

  // INJEKSI UI
  function injectInlineToolbar() {
    if (document.getElementById('nine-reload-inline-bar')) {
      refreshCounts();
      return;
    }

    const headings = Array.from(document.querySelectorAll('h2'));
    const modelsHeader = headings.find(h => h.textContent.trim().includes('Available Models'));
    if (!modelsHeader) return;

    const headerRow = modelsHeader.closest('.flex-col, .sm\\:flex-row') || modelsHeader.parentElement;
    if (!headerRow) return;

    const bar = document.createElement('div');
    bar.id = 'nine-reload-inline-bar';
    bar.innerHTML = `
      <span class="nr-brand-badge">
        <span class="material-symbols-outlined text-[15px]">science</span>
        9ReLoad
      </span>
      <div class="nr-stat-group">
        <span class="nr-stat-item total">Total: <b id="nr-in-total">0</b></span>
        <span class="nr-stat-item pass">Sukses: <b id="nr-in-pass">0</b></span>
        <span class="nr-stat-item fail">Gagal: <b id="nr-in-fail">0</b></span>
      </div>
      <div class="nr-divider"></div>
      <div class="nr-actions-group">
        <select id="nr-in-mode" class="nr-select">
          <option value="untested">Belum Diuji</option>
          <option value="failed">Hanya Gagal</option>
          <option value="all">Semua Model</option>
        </select>
        <button id="nr-in-start" class="nr-btn nr-btn-primary">
          <span class="material-symbols-outlined text-[15px]">play_arrow</span>
          <span>Mulai Auto-Test</span>
        </button>
        <button id="nr-in-pause" class="nr-btn nr-btn-secondary" disabled>
          <span class="material-symbols-outlined text-[15px]">pause</span>
          <span>Jeda</span>
        </button>
        <button id="nr-in-stop" class="nr-btn nr-btn-danger" disabled>
          <span class="material-symbols-outlined text-[15px]">stop</span>
          <span>Stop</span>
        </button>
        <button id="nr-in-clean" class="nr-btn nr-btn-danger" style="display:none;" title="Simpan ke Arsip & Hapus Model Merah">
          <span class="material-symbols-outlined text-[15px]">delete_sweep</span>
          <span>Bersihkan Gagal (<span id="nr-failed-count">0</span>)</span>
        </button>
        <button id="nr-in-copy" class="nr-btn-icon" title="Salin Rekap Markdown">
          <span class="material-symbols-outlined text-[16px]">content_copy</span>
        </button>
      </div>
      <div id="nine-reload-progress-strip">
        <div class="nr-progress-fill-pass" id="nr-strip-pass"></div>
        <div class="nr-progress-fill-fail" id="nr-strip-fail"></div>
      </div>
    `;

    headerRow.parentElement.insertBefore(bar, headerRow.nextSibling);

    document.getElementById('nr-in-start').addEventListener('click', startAutoTest);
    document.getElementById('nr-in-pause').addEventListener('click', pauseAutoTest);
    document.getElementById('nr-in-stop').addEventListener('click', stopAutoTest);
    document.getElementById('nr-in-clean').addEventListener('click', () => {
      if (confirm('Simpan semua model gagal ke Arsip dan hapus dari 9Router?')) {
        cleanFailedModels();
      }
    });
    document.getElementById('nr-in-copy').addEventListener('click', () => {
      if (state.resultsLog.length === 0) {
        showToast('Belum ada log pengujian', 'info');
        return;
      }
      let md = `### Rekap Pengujian Model 9Router (${new Date().toLocaleString()})\n\n`;
      md += `| No | Nama Model | Kode Endpoint | Status |\n|---|---|---|---|\n`;
      state.resultsLog.forEach((item, idx) => {
        md += `| ${idx + 1} | ${item.name} | \`${item.code}\` | ${item.status === 'passed' ? 'Sukses' : 'Gagal'} |\n`;
      });
      navigator.clipboard.writeText(md).then(() => {
        showToast('Laporan disalin ke clipboard!', 'content_copy');
      });
    });

    document.getElementById('nr-in-mode').addEventListener('change', e => {
      state.mode = e.target.value;
      refreshCounts();
    });

    refreshCounts();
  }

  function injectFloatingDock() {
    if (document.getElementById('nine-reload-floating-dock')) return;

    const dock = document.createElement('div');
    dock.id = 'nine-reload-floating-dock';
    dock.className = 'hidden';
    dock.innerHTML = `
      <div class="nr-dock-info">
        <div class="nr-dock-title">
          <span class="material-symbols-outlined text-primary text-[16px]">science</span>
          <span>9ReLoad</span>
        </div>
        <div class="nr-dock-sub" id="nr-dock-sub">Siap menguji</div>
      </div>
      <div class="nr-actions-group">
        <button id="nr-dock-start" class="nr-btn nr-btn-primary">
          <span class="material-symbols-outlined text-[15px]">play_arrow</span>
          <span>Mulai</span>
        </button>
        <button id="nr-dock-pause" class="nr-btn nr-btn-secondary" disabled>
          <span class="material-symbols-outlined text-[15px]">pause</span>
        </button>
        <button id="nr-dock-stop" class="nr-btn nr-btn-danger" disabled>
          <span class="material-symbols-outlined text-[15px]">stop</span>
        </button>
      </div>
    `;

    document.body.appendChild(dock);

    document.getElementById('nr-dock-start').addEventListener('click', startAutoTest);
    document.getElementById('nr-dock-pause').addEventListener('click', pauseAutoTest);
    document.getElementById('nr-dock-stop').addEventListener('click', stopAutoTest);

    window.addEventListener('scroll', () => {
      const inlineBar = document.getElementById('nine-reload-inline-bar');
      if (!dock) return;
      if (!inlineBar) {
        dock.classList.add('hidden');
        return;
      }
      const rect = inlineBar.getBoundingClientRect();
      if (rect.bottom < 0 || state.isRunning) {
        dock.classList.remove('hidden');
      } else {
        dock.classList.add('hidden');
      }
    }, { passive: true });
  }

  function updateDockStatus(text) {
    const sub = document.getElementById('nr-dock-sub');
    if (sub) sub.textContent = text;
  }

  function updateAllUI() {
    const inStart = document.getElementById('nr-in-start');
    const inPause = document.getElementById('nr-in-pause');
    const inStop = document.getElementById('nr-in-stop');
    const inPass = document.getElementById('nr-in-pass');
    const inFail = document.getElementById('nr-in-fail');
    const inClean = document.getElementById('nr-in-clean');
    const failedCount = document.getElementById('nr-failed-count');
    const stripPass = document.getElementById('nr-strip-pass');
    const stripFail = document.getElementById('nr-strip-fail');

    const dockStart = document.getElementById('nr-dock-start');
    const dockPause = document.getElementById('nr-dock-pause');
    const dockStop = document.getElementById('nr-dock-stop');

    if (inPass) inPass.textContent = state.stats.passed;
    if (inFail) inFail.textContent = state.stats.failed;

    // Tampilkan tombol bersihkan jika ada model gagal
    if (inClean && failedCount) {
      if (state.stats.failed > 0 && !state.isRunning) {
        inClean.style.display = 'inline-flex';
        failedCount.textContent = state.stats.failed;
      } else {
        inClean.style.display = 'none';
      }
    }

    const total = state.stats.total || 1;
    const passPct = (state.stats.passed / total) * 100;
    const failPct = (state.stats.failed / total) * 100;

    if (stripPass) stripPass.style.width = `${passPct}%`;
    if (stripFail) stripFail.style.width = `${failPct}%`;

    const isRunning = state.isRunning;
    const isPaused = state.isPaused;

    if (inStart) {
      inStart.disabled = isRunning;
      inPause.disabled = !isRunning;
      inStop.disabled = !isRunning;
      inPause.querySelector('span:last-child').textContent = isPaused ? 'Lanjut' : 'Jeda';
    }

    if (dockStart) {
      dockStart.disabled = isRunning;
      dockPause.disabled = !isRunning;
      dockStop.disabled = !isRunning;
    }
  }

  function refreshCounts() {
    const all = getModelRows();
    let count = all.length;
    if (state.mode === 'untested') {
      count = all.filter(r => r.getStatus() === 'untested').length;
    } else if (state.mode === 'failed') {
      count = all.filter(r => r.getStatus() === 'failed').length;
    }
    const inTotal = document.getElementById('nr-in-total');
    if (inTotal) inTotal.textContent = count;

    const inStart = document.getElementById('nr-in-start');
    if (inStart) {
      const isParallel = isParallelGridSupported(all);
      const iconEl = inStart.querySelector('.material-symbols-outlined');
      const labelEl = inStart.querySelector('span:last-child');
      if (iconEl) iconEl.textContent = isParallel ? 'bolt' : 'play_arrow';
      if (labelEl) labelEl.textContent = isParallel ? 'Mulai Serentak' : 'Mulai Auto-Test';
    }
  }

  // ANTI-LAG CONTROLLER:
  // Gunakan throttled interval yang ringan, BUKAN MutationObserver global tanpa batas!
  function throttledScan() {
    injectInlineToolbar();
    injectFloatingDock();
    checkAddKeyModal();
  }

  // Cek pada URL change / SPA Navigation
  const originalPushState = history.pushState;
  history.pushState = function () {
    originalPushState.apply(this, arguments);
    setTimeout(throttledScan, 300);
  };

  const originalReplaceState = history.replaceState;
  history.replaceState = function () {
    originalReplaceState.apply(this, arguments);
    setTimeout(throttledScan, 300);
  };

  window.addEventListener('popstate', () => setTimeout(throttledScan, 300));

  // Loop santai setiap 1.5 detik (sangat ringan, bebas freeze/lag)
  setInterval(throttledScan, 1500);

  // Message listener dari popup
  chrome.runtime?.onMessage?.addListener((request, sender, sendResponse) => {
    if (request.action === 'GET_STATUS') {
      const all = getModelRows();
      sendResponse({
        isRunning: state.isRunning,
        isPaused: state.isPaused,
        stats: {
          total: all.length,
          tested: state.stats.tested,
          passed: state.stats.passed,
          failed: state.stats.failed
        }
      });
    } else if (request.action === 'START_TEST') {
      startAutoTest();
      sendResponse({ success: true });
    } else if (request.action === 'STOP_TEST') {
      stopAutoTest();
      sendResponse({ success: true });
    } else if (request.action === 'CLEAN_FAILED_MODELS') {
      cleanFailedModels();
      sendResponse({ success: true });
    } else if (request.action === 'AUTO_FILL_MODAL') {
      handleAutoFillModal(request.data);
      sendResponse({ success: true });
    }
    return true;
  });

  // Inisialisasi awal
  throttledScan();
})();
