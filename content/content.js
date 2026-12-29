/**
 * 9ReLoad Content Script v1.2.0
 * Fitur: Smart Filter, Quota Guard (Sequential + Circuit Breaker 429),
 * Persistent Cache & Passive Capture, Error Classification, Latency Tracking (Anti-Lag Engine)
 */

(function () {
  if (window.__NINE_RELOAD_LOADED__) return;
  window.__NINE_RELOAD_LOADED__ = true;

  const STORAGE_CACHE_KEY = 'reload_v12_model_cache';
  const STORAGE_SETTINGS_KEY = 'reload_v12_settings';
  const PRESET_FREE_TIER_EXCLUDE = ':batch,:tee,tts,transcribe,lyria,robotics,embed,live,image,audio';

  const DEFAULT_SETTINGS = {
    global: {
      includeKeywords: '',
      excludeKeywords: PRESET_FREE_TIER_EXCLUDE,
      hideNonMatching: true,
      skipAlreadyGreen: true,
      skipPermBlacklist: true,
      delayMs: 3000,
      circuitBreakerLimit: 2
    },
    perProvider: {
      openrouter: {
        includeKeywords: ':free',
        delayMs: 3000
      },
      gemini: {
        includeKeywords: '',
        delayMs: 8000
      }
    }
  };

  // State Engine
  const state = {
    isRunning: false, // Anti-collision lock: Batch Test vs Passive Capture
    isPaused: false,
    mode: 'untested', // 'untested' | 'failed' | 'all'
    timeoutMs: 25000,
    queue: [],
    currentIndex: 0,
    consecutive429: 0,
    circuitBreakerTriggered: false,
    activeProviderSlug: '',
    modelCache: {},
    settings: null,
    effectiveSettings: { ...DEFAULT_SETTINGS.global },
    stats: {
      total: 0,
      tested: 0,
      passed: 0,
      failed: 0
    },
    resultsLog: []
  };

  const passiveMonitoredCards = new WeakSet();

  function getProviderSlug() {
    const parts = window.location.pathname.split('/').filter(Boolean);
    return (parts[parts.length - 1] || 'unknown').toLowerCase();
  }

  function clampDelay(val) {
    const num = parseInt(val, 10);
    if (Number.isNaN(num)) return 3000;
    return Math.min(30000, Math.max(1000, num));
  }

  function formatRelativeTime(ts) {
    if (!ts) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return `${diffSec}d lalu`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m lalu`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}j lalu`;
    return `${Math.floor(diffHr / 24)}h lalu`;
  }

  function getSpeedMeta(latencyMs) {
    if (latencyMs < 1500) return { cls: 'nr-speed-fast', label: 'Cepat' };
    if (latencyMs <= 4000) return { cls: 'nr-speed-medium', label: 'Sedang' };
    return { cls: 'nr-speed-slow', label: 'Lambat' };
  }

  async function loadV12Storage(force = false) {
    const slug = getProviderSlug();
    if (!force && state.settings && state.activeProviderSlug === slug) return;

    try {
      const data = await chrome.storage.local.get([STORAGE_CACHE_KEY, STORAGE_SETTINGS_KEY]);
      state.modelCache = data[STORAGE_CACHE_KEY] || {};

      let settings = data[STORAGE_SETTINGS_KEY];
      if (!settings || !settings.global) {
        settings = {
          global: { ...DEFAULT_SETTINGS.global },
          perProvider: { ...DEFAULT_SETTINGS.perProvider }
        };
        await chrome.storage.local.set({ [STORAGE_SETTINGS_KEY]: settings });
      }

      state.settings = settings;
      state.activeProviderSlug = slug;
      const override = (settings.perProvider && settings.perProvider[slug]) || {};
      state.effectiveSettings = {
        ...DEFAULT_SETTINGS.global,
        ...settings.global,
        ...override
      };
      state.effectiveSettings.delayMs = clampDelay(state.effectiveSettings.delayMs);
    } catch (e) {
      console.error('9ReLoad Storage Load Error:', e);
    }
  }

  async function saveProviderSetting(patch) {
    await loadV12Storage();
    const slug = getProviderSlug();
    if (!state.settings.perProvider) state.settings.perProvider = {};
    state.settings.perProvider[slug] = {
      ...(state.settings.perProvider[slug] || {}),
      ...patch
    };
    state.effectiveSettings = {
      ...DEFAULT_SETTINGS.global,
      ...state.settings.global,
      ...state.settings.perProvider[slug]
    };
    state.effectiveSettings.delayMs = clampDelay(state.effectiveSettings.delayMs);

    try {
      await chrome.storage.local.set({ [STORAGE_SETTINGS_KEY]: state.settings });
    } catch (e) {
      console.error('9ReLoad Settings Save Error:', e);
    }
    applyFiltersAndRehydration();
    refreshCounts();
  }

  async function saveModelCacheEntry(providerSlug, entry) {
    try {
      const data = await chrome.storage.local.get(STORAGE_CACHE_KEY);
      const cache = data[STORAGE_CACHE_KEY] || {};
      if (!cache[providerSlug]) cache[providerSlug] = {};
      cache[providerSlug][entry.modelId] = entry;
      state.modelCache = cache;
      await chrome.storage.local.set({ [STORAGE_CACHE_KEY]: cache });
    } catch (e) {
      console.error('9ReLoad Cache Save Error:', e);
    }
  }

  async function resetProviderCache() {
    const slug = getProviderSlug();
    try {
      const data = await chrome.storage.local.get(STORAGE_CACHE_KEY);
      const cache = data[STORAGE_CACHE_KEY] || {};
      delete cache[slug];
      state.modelCache = cache;
      await chrome.storage.local.set({ [STORAGE_CACHE_KEY]: cache });

      document.querySelectorAll('.nr-status-success, .nr-status-temp_error, .nr-status-perm_error')
        .forEach(el => el.classList.remove('nr-status-success', 'nr-status-temp_error', 'nr-status-perm_error'));
      document.querySelectorAll('.nr-cache-badge').forEach(el => el.remove());

      applyFiltersAndRehydration();
      refreshCounts();
      showToast(`Cache provider "${slug}" berhasil direset`, 'delete_history');
    } catch (e) {
      console.error('9ReLoad Cache Reset Error:', e);
    }
  }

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
    }, 3200);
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
      const card = btn.closest('.flex.items-center.gap-3.p-3.rounded-lg') ||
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
          getModelId: () => {
            const code = card.querySelector('code');
            if (code && code.textContent.trim()) return code.textContent.trim();
            const p = card.querySelector('p.text-sm.font-medium, p.truncate');
            return p ? p.textContent.trim() : 'Unknown Model';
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
              iconText === 'warning' ||
              cardClass.includes('border-red') ||
              cardClass.includes('border-amber') ||
              cardClass.includes('border-yellow') ||
              iconStyle.includes('239, 68, 68') ||
              iconStyle.includes('#ef4444') ||
              iconStyle.includes('245, 158, 11')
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

  // F4: Klasifikasi Error (success | temp_error | perm_error)
  function classifyCardResult(card, rawResult) {
    if (rawResult === 'passed') {
      return { status: 'success', httpCode: 200 };
    }

    const titles = Array.from(card.querySelectorAll('[title]')).map(el => el.getAttribute('title') || '').join(' ');
    const combinedText = `${card.innerText || ''} ${titles}`;
    const codeMatch = combinedText.match(/\b(200|400|401|402|403|404|429|502|503|504)\b/);
    const httpCode = codeMatch ? parseInt(codeMatch[1], 10) : (rawResult === 'timeout' ? 504 : 0);

    if (
      rawResult === 'timeout' ||
      [429, 502, 503, 504].includes(httpCode) ||
      /\b(429|502|503|504)\b|timeout|timed out|rate\s*limit|too many requests|unavailable|overloaded/i.test(combinedText)
    ) {
      return { status: 'temp_error', httpCode: httpCode || 429 };
    }

    if (
      [400, 401, 402, 403, 404].includes(httpCode) ||
      /\b(400|401|402|403|404)\b|invalid|not\s*found|payment\s*required|unsupported|unauthorized|forbidden/i.test(combinedText)
    ) {
      return { status: 'perm_error', httpCode: httpCode || 400 };
    }

    const cardClass = card.className || '';
    if (cardClass.includes('border-amber') || cardClass.includes('border-yellow')) {
      return { status: 'temp_error', httpCode: httpCode || 429 };
    }

    return { status: 'perm_error', httpCode: httpCode || 400 };
  }

  // F1: Smart Filter Engine
  function parseKeywords(str) {
    return (str || '')
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
  }

  function matchesKeywordFilter(modelId, includeKeywords, excludeKeywords) {
    const idLower = (modelId || '').toLowerCase();
    const includes = parseKeywords(includeKeywords);
    const excludes = parseKeywords(excludeKeywords);

    if (includes.length > 0 && !includes.some(kw => idLower.includes(kw))) {
      return false;
    }
    if (excludes.length > 0 && excludes.some(kw => idLower.includes(kw))) {
      return false;
    }
    return true;
  }

  // Ambil Info Provider Saat Ini (Nama & Base URL)
  function getCurrentProviderInfo() {
    const titleEl = document.querySelector('h1.text-2xl, h1.truncate');
    const urlEl = document.querySelector('p.break-all');
    const providerName = titleEl ? titleEl.textContent.trim() : '';
    const baseUrl = urlEl ? urlEl.textContent.replace(/Chat Completions ·\s*/i, '').trim() : '';

    return { providerName, baseUrl };
  }

  // F3: DOM Re-Hydration + Visual Hide
  function applyFiltersAndRehydration() {
    const rows = getModelRows();
    if (rows.length === 0) return;

    const slug = getProviderSlug();
    const providerCache = state.modelCache[slug] || {};
    const cfg = state.effectiveSettings;

    for (const row of rows) {
      const modelId = row.getModelId();
      const keywordOk = matchesKeywordFilter(modelId, cfg.includeKeywords, cfg.excludeKeywords);

      if (cfg.hideNonMatching && !keywordOk) {
        row.card.classList.add('nr-card-hidden');
      } else {
        row.card.classList.remove('nr-card-hidden');
      }

      const entry = providerCache[modelId];
      row.card.classList.remove('nr-status-success', 'nr-status-temp_error', 'nr-status-perm_error');
      const oldBadge = row.card.querySelector('.nr-cache-badge');

      if (entry && entry.status) {
        row.card.classList.add(`nr-status-${entry.status}`);

        const iconChar = entry.status === 'success' ? '✓' : entry.status === 'temp_error' ? '⚠' : '✕';
        const latencyMs = typeof entry.latencyMs === 'number' ? entry.latencyMs : 0;
        const speed = getSpeedMeta(latencyMs);
        const relTime = formatRelativeTime(entry.testedAt);

        const badgeEl = oldBadge || document.createElement('span');
        badgeEl.className = `nr-cache-badge nr-badge-${entry.status}`;
        badgeEl.innerHTML = `
          <span>${iconChar}</span>
          <span class="${speed.cls}">${latencyMs}ms (${speed.label})</span>
          ${relTime ? `<span>• ${relTime}</span>` : ''}
        `;

        if (!oldBadge) {
          const textCol = row.card.querySelector('.flex.min-w-0.flex-1.flex-col') || row.card;
          textCol.appendChild(badgeEl);
        }
      } else if (oldBadge) {
        oldBadge.remove();
      }
    }
  }

  // F3: Passive Capture (Event Delegation pada kontainer daftar model)
  function bindPassiveCapture(rows) {
    const list = rows || getModelRows();
    if (list.length === 0) return;

    const container = list[0].card.parentElement;
    if (!container || container.dataset.nrPassiveBound === '1') return;
    container.dataset.nrPassiveBound = '1';

    container.addEventListener('click', (e) => {
      // Anti-Collision Lock: abaikan klik programatik dari Batch Test
      if (state.isRunning) return;

      const btn = e.target.closest('button');
      if (!btn) return;

      const text = btn.innerText || btn.textContent || '';
      const hasScienceIcon = text.includes('science') ||
        Boolean(btn.querySelector('.material-symbols-outlined')?.textContent?.includes('science'));
      const parentWrap = btn.closest('.group\\/btn') || btn.parentElement;
      const tooltip = parentWrap?.querySelector('span')?.textContent?.trim();
      if (!hasScienceIcon && tooltip !== 'Test') return;

      const card = btn.closest('.flex.items-center.gap-3.p-3.rounded-lg') ||
        btn.closest('[class*="rounded-lg"][class*="border"]') ||
        btn.parentElement?.parentElement?.parentElement?.parentElement;
      if (!card || passiveMonitoredCards.has(card)) return;

      const row = getModelRows().find(r => r.card === card);
      if (!row) return;

      passiveMonitoredCards.add(card);
      const startTime = performance.now();
      const slug = getProviderSlug();
      const modelId = row.getModelId();

      const pollId = setInterval(async () => {
        if (state.isRunning) {
          clearInterval(pollId);
          passiveMonitoredCards.delete(card);
          return;
        }

        const current = row.getStatus();
        const elapsed = performance.now() - startTime;

        if (current === 'passed' || current === 'failed' || elapsed >= 60000) {
          clearInterval(pollId);
          passiveMonitoredCards.delete(card);

          const rawResult = (current === 'passed' || current === 'failed') ? current : 'timeout';
          const latencyMs = Math.round(elapsed);
          const { status, httpCode } = classifyCardResult(card, rawResult);

          await saveModelCacheEntry(slug, {
            provider: slug,
            modelId,
            status,
            httpCode,
            latencyMs,
            testedAt: Date.now()
          });

          applyFiltersAndRehydration();
          refreshCounts();
        }
      }, 250);
    });
  }

  // Menguji satu model secara asynchronous & sekuensial (F2 + F3 + F4 + F5)
  async function testSingleModel(modelItem, isLastItem = false) {
    const { card, btn, getName, getCode, getModelId, getStatus } = modelItem;
    const modelName = getName();
    const modelId = getModelId();
    const slug = getProviderSlug();

    card.classList.add('nr-row-active-test');
    let badge = card.querySelector('.nr-active-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'nr-active-badge';
      badge.innerHTML = `<span class="material-symbols-outlined text-[10px]">science</span> UJI AKTIF`;
      card.appendChild(badge);
    }

    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    updateDockStatus(`Menguji: ${modelName}`);

    const startTime = performance.now();
    btn.click();

    const result = await new Promise(resolve => {
      let resolved = false;
      const startMs = Date.now();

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
        } else if (Date.now() - startMs >= state.timeoutMs) {
          finish('timeout');
        }
      }, 250);
    });

    card.classList.remove('nr-row-active-test');
    if (badge) badge.remove();
    if (result === 'stopped') return;

    const latencyMs = Math.round(performance.now() - startTime);
    const { status, httpCode } = classifyCardResult(card, result);

    // F3: Incremental Save segera setelah 1 model selesai
    await saveModelCacheEntry(slug, {
      provider: slug,
      modelId,
      status,
      httpCode,
      latencyMs,
      testedAt: Date.now()
    });

    state.resultsLog.push({
      name: modelName,
      code: getCode(),
      status: status === 'success' ? 'passed' : 'failed',
      classifiedStatus: status,
      httpCode,
      latencyMs,
      rawResult: result,
      time: new Date().toLocaleTimeString()
    });

    if (status === 'success') {
      state.stats.passed++;
      state.consecutive429 = 0;
    } else {
      state.stats.failed++;
      const is429 = httpCode === 429 || /429|rate\s*limit|too many requests/i.test(card.innerText || '');
      if (is429) {
        state.consecutive429++;
        const limit = state.effectiveSettings.circuitBreakerLimit || 2;
        if (state.consecutive429 >= limit) {
          state.isPaused = true;
          state.circuitBreakerTriggered = true;
          showCircuitBreakerBanner(limit);
          showToast(`Auto-Paused: Rate limit (429) terdeteksi ${limit}x beruntun.`, 'warning');
        }
      }
    }
    state.stats.tested++;

    applyFiltersAndRehydration();
    updateAllUI();
    refreshCounts();

    const delayMs = clampDelay(state.effectiveSettings.delayMs);
    if (!isLastItem && state.isRunning && delayMs > 0) {
      await new Promise(r => setTimeout(r, delayMs));
    }
  }

  function showCircuitBreakerBanner(limit = 2) {
    const banner = document.getElementById('nr-cb-banner');
    if (banner) {
      banner.classList.add('show');
      const textEl = banner.querySelector('.nr-cb-text');
      if (textEl) {
        textEl.textContent = `Auto-Paused: Rate limit (429) terdeteksi ${limit}x beruntun. Tunggu sejenak lalu lanjutkan manual.`;
      }
    }
  }

  function hideCircuitBreakerBanner() {
    const banner = document.getElementById('nr-cb-banner');
    if (banner) banner.classList.remove('show');
  }

  function getTargetRows({ retryYellowOnly = false } = {}) {
    const allRows = getModelRows();
    if (allRows.length === 0) return [];

    const slug = getProviderSlug();
    const providerCache = state.modelCache[slug] || {};
    const cfg = state.effectiveSettings;

    if (retryYellowOnly) {
      return allRows.filter(r => providerCache[r.getModelId()]?.status === 'temp_error');
    }

    return allRows.filter(r => {
      const modelId = r.getModelId();
      if (!matchesKeywordFilter(modelId, cfg.includeKeywords, cfg.excludeKeywords)) {
        return false;
      }

      const cached = providerCache[modelId];
      if (cfg.skipAlreadyGreen && cached?.status === 'success') return false;
      if (cfg.skipPermBlacklist && cached?.status === 'perm_error') return false;

      if (state.mode === 'untested') {
        return r.getStatus() === 'untested';
      } else if (state.mode === 'failed') {
        return r.getStatus() === 'failed' || cached?.status === 'temp_error' || cached?.status === 'perm_error';
      }
      return true;
    });
  }

  function initBatchState(targets) {
    state.queue = targets;
    state.currentIndex = 0;
    state.isRunning = true;
    state.isPaused = false;
    state.consecutive429 = 0;
    state.circuitBreakerTriggered = false;
    hideCircuitBreakerBanner();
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
    refreshCounts();
    updateDockStatus(wasRunning ? 'Batch test selesai' : 'Pengujian dihentikan');

    if (wasRunning) {
      showToast(`Selesai! Sukses: ${state.stats.passed}, Gagal: ${state.stats.failed}`, 'check_circle');
      autoSaveTestResults();
    }
  }

  // F2: Batch Test Loop (Strict Sequential — Maksimal 1 model dalam satu waktu)
  async function startAutoTest(options = {}) {
    if (state.isRunning) return;
    await loadV12Storage();

    const retryYellowOnly = Boolean(options && options.retryYellowOnly);
    const allRows = getModelRows();
    if (allRows.length === 0) {
      showToast('Tidak ada tombol test model di halaman ini', 'error');
      return;
    }

    const targets = getTargetRows({ retryYellowOnly });
    if (targets.length === 0) {
      showToast(
        retryYellowOnly ? 'Tidak ada model kuning (temp_error) untuk di-retry' : 'Tidak ada target model yang lolos filter',
        'info'
      );
      return;
    }

    initBatchState(targets);
    showToast(
      retryYellowOnly ? `Retry Kuning: ${targets.length} model` : `Memulai batch test: ${targets.length} model`,
      'play_arrow'
    );

    while (state.currentIndex < state.queue.length) {
      if (!state.isRunning) break;

      while (state.isPaused) {
        if (!state.isRunning) break;
        await new Promise(r => setTimeout(r, 200));
      }
      if (!state.isRunning) break;

      const item = state.queue[state.currentIndex];
      const isLast = state.currentIndex === state.queue.length - 1;
      try {
        await testSingleModel(item, isLast);
      } catch (err) {
        console.error('9ReLoad Error:', err);
      }

      state.currentIndex++;
    }

    finishBatchRun();
  }

  function pauseAutoTest() {
    if (!state.isRunning) return;
    state.isPaused = !state.isPaused;
    if (!state.isPaused) {
      state.consecutive429 = 0;
      state.circuitBreakerTriggered = false;
      hideCircuitBreakerBanner();
    }
    updateAllUI();
    showToast(state.isPaused ? 'Pengujian dijeda' : 'Melanjutkan pengujian', 'pause');
  }

  function stopAutoTest() {
    state.isRunning = false;
    state.isPaused = false;
    state.consecutive429 = 0;
    state.circuitBreakerTriggered = false;
    hideCircuitBreakerBanner();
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

  // Fitur 4: Bersihkan / Hapus Model Gagal Secara Aman (Hanya perm_error Merah; lindungi temp_error Kuning)
  async function cleanFailedModels() {
    await loadV12Storage();
    const slug = getProviderSlug();
    const providerCache = state.modelCache[slug] || {};
    const allRows = getModelRows();

    const permFailedRows = allRows.filter(r => {
      const modelId = r.getModelId();
      const cached = providerCache[modelId];
      if (cached) {
        return cached.status === 'perm_error';
      }
      if (r.getStatus() === 'failed') {
        return classifyCardResult(r.card, 'failed').status === 'perm_error';
      }
      return false;
    });

    if (permFailedRows.length === 0) {
      showToast('Tidak ada model merah (perm_error) untuk dihapus', 'info');
      return;
    }

    const { providerName, baseUrl } = getCurrentProviderInfo();

    // 1. Simpan ke Arsip Terlebih Dahulu (100% Backward Compatible v1.1.0)
    try {
      const { nine_reload_archive = [] } = await chrome.storage.local.get('nine_reload_archive');
      const failedData = permFailedRows.map(r => ({
        name: r.getName(),
        code: r.getCode(),
        status: 'failed',
        classifiedStatus: 'perm_error',
        provider: providerName,
        baseUrl: baseUrl,
        archivedAt: new Date().toLocaleString()
      }));

      const merged = [...failedData, ...nine_reload_archive.filter(old => !failedData.some(n => n.name === old.name))];
      await chrome.storage.local.set({ nine_reload_archive: merged });
    } catch (e) {
      console.error('Gagal mengarsipkan model gagal:', e);
    }

    showToast(`Mengarsipkan & menghapus ${permFailedRows.length} model merah (perm_error)...`, 'delete_sweep');

    // 2. Klik Tombol Hapus pada Setiap Baris perm_error
    let deletedCount = 0;
    for (const item of permFailedRows) {
      const delBtn = item.card.querySelector('button[title*="Remove"], button[title*="Disable"], button.text-red-500') ||
        Array.from(item.card.querySelectorAll('button')).find(b => {
          const iconTxt = b.querySelector('.material-symbols-outlined')?.textContent?.trim();
          return iconTxt === 'delete' || iconTxt === 'close';
        });

      if (delBtn) {
        delBtn.click();
        deletedCount++;

        // Cek jika ada dialog konfirmasi penghapusan dari 9Router
        await new Promise(r => setTimeout(r, 150));
        const confirmBtn = document.querySelector('[role="dialog"] button.bg-red-500') ||
          Array.from(document.querySelectorAll('[role="dialog"] button')).find(b => /delete|remove|confirm/i.test(b.textContent || ''));
        if (confirmBtn) confirmBtn.click();

        await new Promise(r => setTimeout(r, 150));
      }
    }

    showToast(`${deletedCount} model merah dihapus & diarsipkan (model kuning dilindungi)!`, 'check_circle');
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
    const cfg = state.effectiveSettings;
    bar.innerHTML = `
      <span class="nr-brand-badge">
        <span class="material-symbols-outlined text-[15px]">science</span>
        9ReLoad v1.3.1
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
        <button id="nr-in-retry-yellow" class="nr-btn nr-btn-warning" title="Uji ulang hanya model kuning (temp_error)">
          <span class="material-symbols-outlined text-[15px]">refresh</span>
          <span>Retry Kuning (<span id="nr-yellow-count">0</span>)</span>
        </button>
        <button id="nr-in-pause" class="nr-btn nr-btn-secondary" disabled>
          <span class="material-symbols-outlined text-[15px]">pause</span>
          <span>Jeda</span>
        </button>
        <button id="nr-in-stop" class="nr-btn nr-btn-danger" disabled>
          <span class="material-symbols-outlined text-[15px]">stop</span>
          <span>Stop</span>
        </button>
        <button id="nr-in-clean" class="nr-btn nr-btn-danger" style="display:none;" title="Simpan ke Arsip & Hapus Hanya Model Merah (perm_error)">
          <span class="material-symbols-outlined text-[15px]">delete_sweep</span>
          <span>Bersihkan Merah (<span id="nr-failed-count">0</span>)</span>
        </button>
        <button id="nr-in-reset-cache" class="nr-btn nr-btn-ghost" title="Hapus cache hasil tes untuk provider ini">
          <span class="material-symbols-outlined text-[14px]">restart_alt</span>
          <span>Reset Cache</span>
        </button>
        <button id="nr-in-copy" class="nr-btn-icon" title="Salin Rekap Markdown">
          <span class="material-symbols-outlined text-[16px]">content_copy</span>
        </button>
      </div>
      <div class="nr-filter-panel">
        <div class="nr-filter-row">
          <div class="nr-input-group">
            <label for="nr-filter-include">Include:</label>
            <input id="nr-filter-include" class="nr-input" type="text" placeholder="mis. :free, flash" value="${(cfg.includeKeywords || '').replace(/"/g, '&quot;')}">
          </div>
          <div class="nr-input-group">
            <label for="nr-filter-exclude">Exclude:</label>
            <input id="nr-filter-exclude" class="nr-input" type="text" placeholder="kata kunci blocklist" value="${(cfg.excludeKeywords || '').replace(/"/g, '&quot;')}">
          </div>
          <button id="nr-btn-preset-free" class="nr-btn nr-btn-secondary" title="Isi Exclude dengan preset Free-Tier Chat">
            Preset Free-Tier Chat
          </button>
          <div class="nr-input-group" style="flex:0 0 auto; min-width:auto;">
            <label for="nr-filter-delay">Delay (ms):</label>
            <input id="nr-filter-delay" class="nr-input nr-input-sm" type="number" min="1000" max="30000" step="500" value="${clampDelay(cfg.delayMs)}">
          </div>
        </div>
        <div class="nr-filter-row">
          <label class="nr-toggle-label">
            <input id="nr-toggle-hide" type="checkbox" ${cfg.hideNonMatching ? 'checked' : ''}>
            <span>Sembunyikan Non-Target</span>
          </label>
          <label class="nr-toggle-label">
            <input id="nr-toggle-skip-green" type="checkbox" ${cfg.skipAlreadyGreen ? 'checked' : ''}>
            <span>Skip Hijau</span>
          </label>
          <label class="nr-toggle-label">
            <input id="nr-toggle-skip-red" type="checkbox" ${cfg.skipPermBlacklist ? 'checked' : ''}>
            <span>Skip Blacklist Merah</span>
          </label>
          <span id="nr-dry-run-count" class="nr-dry-run-badge">Target: 0 / 0 model</span>
        </div>
      </div>
      <div id="nr-cb-banner" class="nr-cb-banner">
        <span class="material-symbols-outlined text-[16px]">warning</span>
        <span class="nr-cb-text">Auto-Paused: Rate limit (429) terdeteksi 2x beruntun. Tunggu sejenak lalu lanjutkan manual.</span>
      </div>
      <div id="nine-reload-progress-strip">
        <div class="nr-progress-fill-pass" id="nr-strip-pass"></div>
        <div class="nr-progress-fill-fail" id="nr-strip-fail"></div>
      </div>
    `;

    headerRow.parentElement.insertBefore(bar, headerRow.nextSibling);

    document.getElementById('nr-in-start').addEventListener('click', () => startAutoTest({ retryYellowOnly: false }));
    document.getElementById('nr-in-retry-yellow').addEventListener('click', () => startAutoTest({ retryYellowOnly: true }));
    document.getElementById('nr-in-pause').addEventListener('click', pauseAutoTest);
    document.getElementById('nr-in-stop').addEventListener('click', stopAutoTest);
    document.getElementById('nr-in-reset-cache').addEventListener('click', () => {
      if (confirm(`Reset cache hasil tes untuk provider "${getProviderSlug()}"?`)) {
        resetProviderCache();
      }
    });
    document.getElementById('nr-in-clean').addEventListener('click', () => {
      if (confirm('Simpan model merah (perm_error) ke Arsip dan hapus dari 9Router? Model kuning (temp_error) akan tetap dilindungi.')) {
        cleanFailedModels();
      }
    });
    document.getElementById('nr-in-copy').addEventListener('click', () => {
      if (state.resultsLog.length === 0) {
        showToast('Belum ada log pengujian', 'info');
        return;
      }
      let md = `### Rekap Pengujian Model 9Router (${new Date().toLocaleString()})\n\n`;
      md += `| No | Nama Model | Kode Endpoint | Status | Latensi |\n|---|---|---|---|---|\n`;
      state.resultsLog.forEach((item, idx) => {
        md += `| ${idx + 1} | ${item.name} | \`${item.code}\` | ${item.classifiedStatus || item.status} | ${item.latencyMs || 0}ms |\n`;
      });
      navigator.clipboard.writeText(md).then(() => {
        showToast('Laporan disalin ke clipboard!', 'content_copy');
      });
    });

    document.getElementById('nr-in-mode').addEventListener('change', e => {
      state.mode = e.target.value;
      refreshCounts();
    });

    // F1 & F2 Filter Listeners
    document.getElementById('nr-filter-include').addEventListener('input', e => {
      saveProviderSetting({ includeKeywords: e.target.value });
    });
    document.getElementById('nr-filter-exclude').addEventListener('input', e => {
      saveProviderSetting({ excludeKeywords: e.target.value });
    });
    document.getElementById('nr-btn-preset-free').addEventListener('click', () => {
      const exInput = document.getElementById('nr-filter-exclude');
      if (exInput) exInput.value = PRESET_FREE_TIER_EXCLUDE;
      saveProviderSetting({ excludeKeywords: PRESET_FREE_TIER_EXCLUDE });
      showToast('Preset Free-Tier Chat diterapkan', 'filter_alt');
    });
    document.getElementById('nr-filter-delay').addEventListener('change', e => {
      const clamped = clampDelay(e.target.value);
      e.target.value = clamped;
      saveProviderSetting({ delayMs: clamped });
    });
    document.getElementById('nr-toggle-hide').addEventListener('change', e => {
      saveProviderSetting({ hideNonMatching: e.target.checked });
    });
    document.getElementById('nr-toggle-skip-green').addEventListener('change', e => {
      saveProviderSetting({ skipAlreadyGreen: e.target.checked });
    });
    document.getElementById('nr-toggle-skip-red').addEventListener('change', e => {
      saveProviderSetting({ skipPermBlacklist: e.target.checked });
    });

    applyFiltersAndRehydration();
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

    document.getElementById('nr-dock-start').addEventListener('click', () => startAutoTest({ retryYellowOnly: false }));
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
    const inRetryYellow = document.getElementById('nr-in-retry-yellow');
    const inPause = document.getElementById('nr-in-pause');
    const inStop = document.getElementById('nr-in-stop');
    const inPass = document.getElementById('nr-in-pass');
    const inFail = document.getElementById('nr-in-fail');
    const stripPass = document.getElementById('nr-strip-pass');
    const stripFail = document.getElementById('nr-strip-fail');

    const dockStart = document.getElementById('nr-dock-start');
    const dockPause = document.getElementById('nr-dock-pause');
    const dockStop = document.getElementById('nr-dock-stop');

    if (inPass) inPass.textContent = state.stats.passed;
    if (inFail) inFail.textContent = state.stats.failed;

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
    if (inRetryYellow) {
      inRetryYellow.disabled = isRunning;
    }

    if (dockStart) {
      dockStart.disabled = isRunning;
      dockPause.disabled = !isRunning;
      dockStop.disabled = !isRunning;
    }
  }

  function refreshCounts() {
    const all = getModelRows();
    const slug = getProviderSlug();
    const providerCache = state.modelCache[slug] || {};
    const targets = getTargetRows({ retryYellowOnly: false });

    const inTotal = document.getElementById('nr-in-total');
    if (inTotal) inTotal.textContent = targets.length;

    const dryRunBadge = document.getElementById('nr-dry-run-count');
    if (dryRunBadge) dryRunBadge.textContent = `Target: ${targets.length} / ${all.length} model`;

    const yellowRows = all.filter(r => providerCache[r.getModelId()]?.status === 'temp_error');
    const yellowCountEl = document.getElementById('nr-yellow-count');
    if (yellowCountEl) yellowCountEl.textContent = yellowRows.length;

    const permRows = all.filter(r => {
      const cached = providerCache[r.getModelId()];
      if (cached) return cached.status === 'perm_error';
      if (r.getStatus() === 'failed') return classifyCardResult(r.card, 'failed').status === 'perm_error';
      return false;
    });
    const inClean = document.getElementById('nr-in-clean');
    const failedCount = document.getElementById('nr-failed-count');
    if (inClean && failedCount) {
      if (permRows.length > 0 && !state.isRunning) {
        inClean.style.display = 'inline-flex';
        failedCount.textContent = permRows.length;
      } else {
        inClean.style.display = 'none';
      }
    }

    const inStart = document.getElementById('nr-in-start');
    if (inStart) {
      const iconEl = inStart.querySelector('.material-symbols-outlined');
      const labelEl = inStart.querySelector('span:last-child');
      if (iconEl) iconEl.textContent = 'play_arrow';
      if (labelEl) labelEl.textContent = 'Mulai Auto-Test';
    }
  }

  // ============================================================================
  // v1.3.0: PROVIDERS OVERVIEW MANAGER (F7, F8, F11)
  // Isolasi Ketat: Hanya aktif pada route exact /dashboard/providers
  // ============================================================================
  const STORAGE_V13_PREFS_KEY = 'reload_v13_providers_prefs';
  const DEFAULT_V13_PREFS = {
    activeOnly: false,
    collapseEmptySections: true,
    pinnedProviders: [],
    guardTestAll: true
  };

  const v13State = {
    prefs: { ...DEFAULT_V13_PREFS },
    prefsLoaded: false,
    oneShotTestAllBypass: false,
    guardBound: false
  };

  function isProvidersOverviewRoute() {
    const path = window.location.pathname.replace(/\/+$/, '');
    return path === '/dashboard/providers';
  }

  async function loadV13Storage() {
    try {
      const data = await chrome.storage.local.get([STORAGE_V13_PREFS_KEY, STORAGE_CACHE_KEY]);
      if (data[STORAGE_CACHE_KEY]) {
        state.modelCache = data[STORAGE_CACHE_KEY];
      }
      const saved = data[STORAGE_V13_PREFS_KEY];
      if (!saved) {
        v13State.prefs = { ...DEFAULT_V13_PREFS, pinnedProviders: [] };
        await chrome.storage.local.set({ [STORAGE_V13_PREFS_KEY]: v13State.prefs });
      } else {
        v13State.prefs = {
          ...DEFAULT_V13_PREFS,
          ...saved,
          pinnedProviders: Array.isArray(saved.pinnedProviders) ? saved.pinnedProviders : []
        };
      }
      v13State.prefsLoaded = true;
    } catch (e) {
      console.error('9ReLoad v1.3.1 Storage Load Error:', e);
    }
  }

  async function saveV13Prefs(patch) {
    v13State.prefs = { ...v13State.prefs, ...patch };
    try {
      await chrome.storage.local.set({ [STORAGE_V13_PREFS_KEY]: v13State.prefs });
    } catch (e) {
      console.error('9ReLoad v1.3.1 Prefs Save Error:', e);
    }
    applyProvidersOverview();
  }

  function extractProviderSlugFromHref(href) {
    if (!href) return '';
    const parts = href.split('?')[0].split('/').filter(Boolean);
    return (parts[parts.length - 1] || '').toLowerCase();
  }

  function normalizeProviderNameToSlug(name) {
    const lower = (name || '').toLowerCase();
    if (lower.includes('gemini')) return 'gemini';
    if (lower.includes('opencode free')) return 'opencode-free';
    if (lower.includes('openrouter')) return 'openrouter';
    return lower.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  function getProviderHealthSummary(slug) {
    const cache = (state.modelCache && state.modelCache[slug]) || null;
    if (!cache) return null;
    const entries = Object.values(cache);
    if (entries.length === 0) return null;

    let green = 0;
    let yellow = 0;
    let red = 0;
    let lastTestedAt = 0;

    for (const item of entries) {
      if (item.status === 'success') green++;
      else if (item.status === 'temp_error') yellow++;
      else if (item.status === 'perm_error') red++;
      if (item.testedAt && item.testedAt > lastTestedAt) lastTestedAt = item.testedAt;
    }

    return { green, yellow, red, lastTestedAt };
  }

  const PIN_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`;

  function isProviderCardActive(cardLink) {
    const statusEl = cardLink.querySelector('.flex.min-w-0.items-center.gap-1\\.5.text-xs') || cardLink;
    const statusText = (statusEl.textContent || '').trim();
    if (/\bno\s+connections?\b/i.test(statusText)) return false;
    return /\bconnected\b/i.test(statusText) ||
      /\bready\b/i.test(statusText) ||
      Boolean(cardLink.querySelector('.bg-green-500'));
  }

  function bindTestAllGuard() {
    if (v13State.guardBound) return;
    v13State.guardBound = true;

    document.addEventListener('click', (e) => {
      if (!isProvidersOverviewRoute()) return;
      if (!v13State.prefs.guardTestAll || v13State.oneShotTestAllBypass) return;

      const btn = e.target.closest('button');
      if (!btn) return;

      const btnText = (btn.textContent || '').trim();
      const titleAttr = btn.getAttribute('title') || '';
      const ariaAttr = btn.getAttribute('aria-label') || '';
      const isTestAll = btnText.includes('Test All') ||
        /test\s+all/i.test(titleAttr) ||
        /test\s+all/i.test(ariaAttr);
      if (!isTestAll) return;

      e.preventDefault();
      e.stopImmediatePropagation();

      const ok = confirm(
        "⚠️ Safety Guard 9ReLoad: Menjalankan 'Test All' di semua provider sekaligus berisiko menghabiskan kuota RPM/RPD Free Tier dan memicu error 429. Tetap lanjutkan?"
      );
      if (ok) {
        v13State.oneShotTestAllBypass = true;
        try {
          btn.click();
        } finally {
          v13State.oneShotTestAllBypass = false;
        }
      }
    }, true);
  }

  function togglePinProvider(slug) {
    const current = v13State.prefs.pinnedProviders || [];
    const exists = current.includes(slug);
    const next = exists ? current.filter(s => s !== slug) : [...current, slug];
    saveV13Prefs({ pinnedProviders: next });
    showToast(exists ? `Pin "${slug}" dilepas` : `Provider "${slug}" di-pin`, 'push_pin');
  }

  function applyProvidersOverview() {
    if (!isProvidersOverviewRoute()) return;

    const cardLinks = Array.from(document.querySelectorAll('a[href^="/dashboard/providers/"]'));
    if (cardLinks.length === 0) return;

    // B4: Cari seluruh section kategori (termasuk Custom Providers yang mungkin kosong)
    const allSections = Array.from(document.querySelectorAll('.flex.flex-col.gap-4'))
      .filter(sec => Boolean(sec.querySelector('h2')));
    const cardMetaBySlug = new Map();

    let visibleCount = 0;

    for (const link of cardLinks) {
      const hrefSlug = extractProviderSlugFromHref(link.getAttribute('href'));
      const h3 = link.querySelector('h3');
      const displayName = h3 ? h3.textContent.trim() : hrefSlug;
      const slug = hrefSlug || normalizeProviderNameToSlug(displayName);
      const isActive = isProviderCardActive(link);
      const isPinned = v13State.prefs.pinnedProviders.includes(slug);

      cardMetaBySlug.set(slug, { link, displayName, isActive });

      // B3: Terapkan .nr-prov-hidden ke direct child grid agar tidak menyisakan celah horizontal
      const grid = link.closest('.grid');
      if (grid) grid.classList.add('nr-prov-grid');
      const gridChild = (grid && Array.from(grid.children).find(ch => ch === link || ch.contains(link))) || link;

      const shouldHide = v13State.prefs.activeOnly && !isActive && !isPinned;
      gridChild.classList.toggle('nr-prov-hidden', shouldHide);
      if (!shouldHide) visibleCount++;

      // B2 & B5: Tombol Pin inline SVG di sudut kanan atas kartu
      const cardInner = link.querySelector('.bg-surface') || link.firstElementChild;
      if (cardInner) {
        const computedPos = window.getComputedStyle(cardInner).position;
        if (computedPos !== 'absolute' && computedPos !== 'relative') {
          cardInner.classList.add('nr-prov-card-rel');
        } else {
          cardInner.classList.add('nr-prov-card-rel');
        }

        let pinBtn = cardInner.querySelector('.nr-pin-btn');
        if (!pinBtn) {
          pinBtn = document.createElement('button');
          pinBtn.type = 'button';
          pinBtn.className = 'nr-pin-btn';
          pinBtn.innerHTML = PIN_SVG;
          pinBtn.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            togglePinProvider(pinBtn.dataset.slug);
          });
          cardInner.appendChild(pinBtn);
        }
        pinBtn.dataset.slug = slug;
        pinBtn.classList.toggle('pinned', isPinned);
        pinBtn.title = isPinned ? 'Lepas Pin Provider' : 'Pin Provider ke Quick Access';

        // B5: Health Badge di baris terpisah bagian bawah cardInner agar tidak menekan judul/status
        const health = getProviderHealthSummary(slug);
        let badge = cardInner.querySelector('.nr-health-badge');
        if (health) {
          if (!badge) {
            badge = document.createElement('div');
            badge.className = 'nr-health-badge';
            cardInner.appendChild(badge);
          }
          badge.textContent = `🟢 ${health.green} • 🟡 ${health.yellow} • 🔴 ${health.red}`;
          badge.title = health.lastTestedAt ? `Terakhir dites: ${formatRelativeTime(health.lastTestedAt)}` : 'Hasil tes tersimpan';
        } else if (badge) {
          badge.remove();
        }
      }
    }

    // B3 & B4: Collapse Empty Sections & Empty Grid Notice (termasuk Custom Providers)
    for (const sec of allSections) {
      const secCards = Array.from(sec.querySelectorAll('a[href^="/dashboard/providers/"]'));
      const secVisible = secCards.some(c => {
        const g = c.closest('.grid');
        const ch = (g && Array.from(g.children).find(el => el === c || el.contains(c))) || c;
        return !ch.classList.contains('nr-prov-hidden');
      });

      const secGrid = sec.querySelector('.grid');
      const customEmptyBox = secCards.length === 0 && !secGrid
        ? Array.from(sec.children).find(el => !el.querySelector('h2') && !el.classList.contains('nr-empty-section-note'))
        : null;
      const contentBox = secGrid || customEmptyBox;

      const isSectionEmpty = v13State.prefs.activeOnly && !secVisible;
      const shouldCollapseSection = isSectionEmpty && v13State.prefs.collapseEmptySections;
      const shouldShowEmptyNote = isSectionEmpty && !v13State.prefs.collapseEmptySections;

      sec.classList.toggle('nr-prov-section-hidden', shouldCollapseSection);
      if (contentBox) {
        contentBox.classList.toggle('nr-prov-grid-empty', shouldShowEmptyNote);
      }

      let noteEl = sec.querySelector('.nr-empty-section-note');
      if (shouldShowEmptyNote) {
        if (!noteEl) {
          noteEl = document.createElement('div');
          noteEl.className = 'nr-empty-section-note';
          noteEl.textContent = 'Tidak ada provider aktif di kategori ini';
          sec.appendChild(noteEl);
        }
      } else if (noteEl) {
        noteEl.remove();
      }
    }

    // Update counter & checkbox state di toolbar
    const countEl = document.getElementById('nr-prov-count');
    if (countEl) countEl.textContent = `Tampil: ${visibleCount} / ${cardLinks.length} provider`;

    const chkActive = document.getElementById('nr-prov-active-only');
    if (chkActive) chkActive.checked = Boolean(v13State.prefs.activeOnly);
    const chkCollapse = document.getElementById('nr-prov-collapse-empty');
    if (chkCollapse) chkCollapse.checked = Boolean(v13State.prefs.collapseEmptySections);
    const chkGuard = document.getElementById('nr-prov-guard-testall');
    if (chkGuard) chkGuard.checked = Boolean(v13State.prefs.guardTestAll);

    // B2: Render Pinned Quick Access Bar dengan inline SVG
    const pinnedBar = document.getElementById('nr-pinned-bar');
    if (pinnedBar) {
      const pinned = v13State.prefs.pinnedProviders || [];
      if (pinned.length === 0) {
        pinnedBar.style.display = 'none';
        pinnedBar.innerHTML = '';
      } else {
        pinnedBar.style.display = 'flex';
        pinnedBar.innerHTML = `<span class="nr-pinned-label">${PIN_SVG}<span>Pinned Quick Access:</span></span>`;
        for (const slug of pinned) {
          const meta = cardMetaBySlug.get(slug);
          const health = getProviderHealthSummary(slug);
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'nr-pinned-chip';
          const healthTxt = health ? ` • 🟢${health.green} 🟡${health.yellow} 🔴${health.red}` : '';
          chip.textContent = `${meta ? meta.displayName : slug}${healthTxt}`;
          chip.title = health?.lastTestedAt ? `Terakhir dites: ${formatRelativeTime(health.lastTestedAt)}` : `Buka ${slug}`;
          chip.addEventListener('click', () => {
            const targetLink = cardMetaBySlug.get(slug)?.link || document.querySelector(`a[href="/dashboard/providers/${slug}"]`);
            if (targetLink) targetLink.click();
          });
          pinnedBar.appendChild(chip);
        }
      }
    }
  }

  async function injectProvidersOverview() {
    if (!isProvidersOverviewRoute()) return;

    await loadV13Storage();
    bindTestAllGuard();

    // B4: Sisipkan toolbar tepat di atas section pertama (Custom Providers)
    const firstSection = Array.from(document.querySelectorAll('.flex.flex-col.gap-4'))
      .find(sec => Boolean(sec.querySelector('h2')));
    if (!firstSection || !firstSection.parentElement) return;

    if (!document.getElementById('nr-providers-toolbar')) {
      const toolbar = document.createElement('div');
      toolbar.id = 'nr-providers-toolbar';
      toolbar.innerHTML = `
        <span class="nr-brand-badge">
          <span class="material-symbols-outlined text-[15px]">dns</span>
          9ReLoad v1.3.1
        </span>
        <label class="nr-toggle-label">
          <input id="nr-prov-active-only" type="checkbox">
          <span>Active Only</span>
        </label>
        <label class="nr-toggle-label">
          <input id="nr-prov-collapse-empty" type="checkbox">
          <span>Lipat Bagian Kosong</span>
        </label>
        <label class="nr-toggle-label" title="Cegah klik tidak sengaja pada tombol Test All">
          <input id="nr-prov-guard-testall" type="checkbox">
          <span>Guard Test All</span>
        </label>
        <span id="nr-prov-count" class="nr-dry-run-badge">Tampil: 0 / 0 provider</span>
      `;
      firstSection.parentElement.insertBefore(toolbar, firstSection);

      document.getElementById('nr-prov-active-only').addEventListener('change', (e) => {
        saveV13Prefs({ activeOnly: e.target.checked });
      });
      document.getElementById('nr-prov-collapse-empty').addEventListener('change', (e) => {
        saveV13Prefs({ collapseEmptySections: e.target.checked });
      });
      document.getElementById('nr-prov-guard-testall').addEventListener('change', (e) => {
        saveV13Prefs({ guardTestAll: e.target.checked });
      });
    }

    if (!document.getElementById('nr-pinned-bar')) {
      const pinnedBar = document.createElement('div');
      pinnedBar.id = 'nr-pinned-bar';
      pinnedBar.style.display = 'none';
      firstSection.parentElement.insertBefore(pinnedBar, firstSection);
    }

    applyProvidersOverview();
  }

  // ANTI-LAG CONTROLLER:
  // Gunakan throttled interval yang ringan, BUKAN MutationObserver global tanpa batas!
  async function throttledScan() {
    if (isProvidersOverviewRoute()) {
      await injectProvidersOverview();
      return;
    }

    await loadV12Storage();
    injectInlineToolbar();
    injectFloatingDock();
    checkAddKeyModal();

    const rows = getModelRows();
    if (rows.length > 0) {
      bindPassiveCapture(rows);
      applyFiltersAndRehydration();
      refreshCounts();
    }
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
