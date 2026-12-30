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
    contextInvalidated: false,
    mode: 'untested', // 'untested' | 'failed' | 'all'
    timeoutMs: 65000,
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
  const activePassiveIntervals = new Set();
  let scanIntervalId = null;

  // Fix 2 (Putaran 4): Lifecycle Guard untuk Extension context invalidated
  function isExtensionContextValid() {
    if (state.contextInvalidated) return false;
    try {
      return typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  function showContextInvalidatedBanner() {
    if (document.getElementById('nr-context-invalid-banner')) return;

    const banner = document.createElement('div');
    banner.id = 'nr-context-invalid-banner';
    banner.className = 'nr-context-banner';
    banner.innerHTML = `${NR_ICONS.warning}<span>9ReLoad baru diperbarui. Tekan F5 untuk menyegarkan halaman agar penyimpanan cache aktif kembali.</span>`;

    const host = document.getElementById('nine-reload-inline-bar') || document.getElementById('nr-providers-toolbar');
    if (host) {
      host.appendChild(banner);
    } else {
      banner.classList.add('nr-context-banner-floating');
      document.body.appendChild(banner);
    }
  }

  function handleContextInvalidated(err) {
    const msg = String((err && err.message) || err || '');
    const isInvalid = !isExtensionContextValid() || /Extension context invalidated/i.test(msg);
    if (!isInvalid) return false;

    state.contextInvalidated = true;
    state.isRunning = false;
    state.isPaused = false;

    if (scanIntervalId !== null) {
      clearInterval(scanIntervalId);
      scanIntervalId = null;
    }
    for (const id of activePassiveIntervals) {
      clearInterval(id);
    }
    activePassiveIntervals.clear();

    showContextInvalidatedBanner();
    return true;
  }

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
    if (!isExtensionContextValid()) {
      handleContextInvalidated();
      return;
    }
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
      if (handleContextInvalidated(e)) return;
      console.error('9ReLoad Storage Load Error:', e);
    }
  }

  async function saveProviderSetting(patch) {
    if (!isExtensionContextValid()) {
      handleContextInvalidated();
      return;
    }
    await loadV12Storage();
    if (state.contextInvalidated || !state.settings) return;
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
      if (handleContextInvalidated(e)) return;
      console.error('9ReLoad Settings Save Error:', e);
    }
    applyFiltersAndRehydration();
    refreshCounts();
  }

  async function saveModelCacheEntry(providerSlug, entry) {
    if (!isExtensionContextValid()) {
      handleContextInvalidated();
      return;
    }
    try {
      const data = await chrome.storage.local.get(STORAGE_CACHE_KEY);
      const cache = data[STORAGE_CACHE_KEY] || {};
      if (!cache[providerSlug]) cache[providerSlug] = {};
      cache[providerSlug][entry.modelId] = entry;
      state.modelCache = cache;
      await chrome.storage.local.set({ [STORAGE_CACHE_KEY]: cache });
    } catch (e) {
      if (handleContextInvalidated(e)) return;
      console.error('9ReLoad Cache Save Error:', e);
    }
  }

  async function resetProviderCache() {
    if (!isExtensionContextValid()) {
      handleContextInvalidated();
      return;
    }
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

      state.stats.passed = 0;
      state.stats.failed = 0;
      state.stats.tested = 0;

      applyFiltersAndRehydration();
      updateAllUI();
      refreshCounts();
      showToast(`Cache provider "${slug}" berhasil direset`, 'reset');
    } catch (e) {
      if (handleContextInvalidated(e)) return;
      console.error('9ReLoad Cache Reset Error:', e);
    }
  }

  // Inline SVG Icons (B2 & B6: Zero external font ligatures)
  const NR_ICONS = {
    pin: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`,
    trash: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`,
    science: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6"/><path d="M10 3v6.5L4.5 18.5A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-2.5L14 9.5V3"/></svg>`,
    play: `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>`,
    refresh: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>`,
    pause: `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>`,
    stop: `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>`,
    reset: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>`,
    copy: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
    warning: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`,
    dns: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><line x1="6" y1="6.5" x2="6.01" y2="6.5"/><line x1="6" y1="17.5" x2="6.01" y2="17.5"/></svg>`,
    input: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>`,
    check: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`,
    error: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
    info: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`,
    layers: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`,
    search: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
    close: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
    code: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/><line x1="14" y1="4" x2="10" y2="20"/></svg>`
  };

  function resolveToastIcon(iconKey) {
    if (NR_ICONS[iconKey]) return NR_ICONS[iconKey];
    if (iconKey === 'check_circle') return NR_ICONS.check;
    if (iconKey === 'play_arrow') return NR_ICONS.play;
    if (iconKey === 'delete_history') return NR_ICONS.reset;
    if (iconKey === 'content_copy') return NR_ICONS.copy;
    if (iconKey === 'filter_alt') return NR_ICONS.check;
    return NR_ICONS.info;
  }

  // Toast System (Tema Oranye + Inline SVG)
  let toastEl = null;
  function showToast(message, iconKey = 'info') {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'nine-reload-toast';
      document.body.appendChild(toastEl);
    }
    toastEl.innerHTML = `
      <span class="nr-toast-icon">${resolveToastIcon(iconKey)}</span>
      <span>${message}</span>
    `;
    toastEl.classList.add('show');
    clearTimeout(toastEl._timer);
    toastEl._timer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, 3200);
  }

  // Fix 2 (Putaran 5): Deteksi state loading pada kontainer aksi kanan kartu (SEBELUM cek ikon kiri)
  function isCardLoading(card) {
    if (!card) return false;
    const rightArea = card.querySelector('.flex.shrink-0.items-center') || card;
    if (rightArea.querySelector('.animate-spin') || card.querySelector('.animate-spin')) return true;
    if (rightArea.querySelector('button:disabled')) return true;

    const rightIcons = rightArea.querySelectorAll('.material-symbols-outlined, span, svg');
    for (const el of rightIcons) {
      const txt = (el.textContent || '').trim();
      if (/^(progress_activity|sync|hourglass_top|autorenew)$/i.test(txt)) return true;
      const cls = typeof el.className === 'string' ? el.className : (el.getAttribute('class') || '');
      if (cls.includes('animate-spin')) return true;
      const st = el.getAttribute('style') || '';
      if (/animation.*spin/i.test(st)) return true;
    }
    return false;
  }

  // Deteksi Seluruh Baris Model di Bagian "Available Models"
  function getModelRows() {
    const buttons = Array.from(document.querySelectorAll('button')).filter(btn => {
      const text = btn.innerText || btn.textContent || '';
      const hasScienceIcon = text.includes('science') ||
        Boolean(btn.querySelector('.material-symbols-outlined')?.textContent?.includes('science'));

      const parentWrap = btn.closest('.group\\/btn') || btn.parentElement;
      const tooltip = parentWrap?.querySelector('span')?.textContent?.trim();
      const hasTestTooltip = tooltip === 'Test' || tooltip === 'Testing' || tooltip === 'Testing...';
      // Fix 3: Tetap deteksi tombol Test saat berubah menjadi spinner loading
      const isLoadingTestBtn = Boolean(btn.closest('.group\\/btn')) &&
        (btn.disabled || Boolean(btn.querySelector('.animate-spin')) || /sync|hourglass_top|progress_activity/.test(text));

      return hasScienceIcon || hasTestTooltip || isLoadingTestBtn;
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
            // Fix 2 (Putaran 5): Prioritas 1 — selalu cek loading di kontainer aksi kanan lebih dulu!
            if (isCardLoading(card)) {
              return 'running';
            }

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

            return 'untested';
          }
        });
      }
    }

    return rows;
  }

  // Fix 1 (Putaran 5): Baca snapshot banner error aktif 9Router di section Available Models (.lg-surface)
  function get9RouterErrorBannerSnapshot() {
    const inlineBar = document.getElementById('nine-reload-inline-bar');
    const modelsHeading = Array.from(document.querySelectorAll('h2')).find(h => h.textContent.trim().includes('Available Models'));
    const cardsContainer = document.querySelector('[data-nr-passive-bound="1"]');
    const section = inlineBar?.parentElement ||
      modelsHeading?.closest('.lg-surface') ||
      cardsContainer?.parentElement ||
      modelsHeading?.parentElement?.parentElement;
    if (!section) return { text: '', element: null };

    const headerRow = modelsHeading ? (modelsHeading.closest('.flex-col, .sm\\:flex-row') || modelsHeading.parentElement) : null;
    const isExcluded = (el) => {
      if (!el) return true;
      if (el === headerRow || (headerRow && headerRow.contains(el))) return true;
      if (el.closest('#nine-reload-inline-bar') || el.closest('#nr-context-invalid-banner')) return true;
      if (el.closest('.flex.flex-wrap > div')) return true;
      if (el.classList?.contains('flex-wrap')) return true;
      if (el.tagName === 'BUTTON' || el.closest('button')) return true;
      return false;
    };

    const selectorCandidates = Array.from(section.querySelectorAll(
      'div.mb-3 > p.text-red-500, p[class*="text-red-"], [role="alert"], [class*="red"], [class*="rose"], [class*="error"], [class*="danger"], [class*="destructive"]'
    )).filter(el => !isExcluded(el));

    // Fallback: cek direct child section di antara toolbar & grid kartu yang mengandung kata kunci error
    const errorPattern = /timeout|timed out|aborted|HTTP\s+\d|error|quota|429|502|503|504|failed|limit/i;
    const directCandidates = Array.from(section.children).filter(el => {
      if (isExcluded(el)) return false;
      if (el.querySelector('a[href], code')) return false;
      const txt = (el.innerText || el.textContent || '').trim();
      return Boolean(txt && txt.length < 1500 && errorPattern.test(txt));
    });

    const allCandidates = [...selectorCandidates, ...directCandidates];
    const texts = [];
    const seen = new Set();
    let primaryEl = null;

    for (const el of allCandidates) {
      const txt = (el.innerText || el.textContent || '').trim();
      if (txt && !seen.has(txt)) {
        seen.add(txt);
        texts.push(txt);
        if (!primaryEl) primaryEl = el;
      }
    }

    return { text: texts.join(' '), element: primaryEl };
  }

  // Fix 1b & 1c (Putaran 4): Tunggu singkat React flush banner + logika anti-stale yang tidak membuang timeout generik
  async function waitFor9RouterErrorBanner(prevSnapshot, modelId, sawCleared, latencyMs) {
    const isFreshOrApplicable = (snap) => {
      if (!snap.text) return false;
      if (snap.text !== prevSnapshot.text) return true;
      if (sawCleared) return true;
      if (snap.element && prevSnapshot.element && snap.element !== prevSnapshot.element) return true;
      if (modelId && snap.text.toLowerCase().includes(modelId.toLowerCase())) return true;
      if (latencyMs >= 10000 && /timeout|timed out|aborted/i.test(snap.text)) return true;
      return false;
    };

    let snap = get9RouterErrorBannerSnapshot();
    if (isFreshOrApplicable(snap)) return snap.text;

    // Tunggu 3 x 100ms agar React selesai merender banner error setelah ikon kartu berubah
    for (let i = 0; i < 3; i++) {
      await new Promise(r => setTimeout(r, 100));
      snap = get9RouterErrorBannerSnapshot();
      if (isFreshOrApplicable(snap)) return snap.text;
    }

    if (snap.text && latencyMs >= 10000 && /timeout|timed out|aborted/i.test(snap.text)) {
      return snap.text;
    }
    return '';
  }

  // F4 & B9.3 & Putaran 3 Fix 1: Klasifikasi Error (success | temp_error | perm_error)
  function classifyCardResult(card, rawResult, extraErrorText = '') {
    if (rawResult === 'passed') {
      return { status: 'success', httpCode: 200 };
    }

    const titles = Array.from(card.querySelectorAll('[title]')).map(el => el.getAttribute('title') || '').join(' ');
    const combinedText = `${card.innerText || ''} ${card.textContent || ''} ${titles} ${extraErrorText || ''}`;
    const codeMatch = combinedText.match(/\b(200|400|401|402|403|404|429|502|503|504)\b/);

    // Prioritas 1: Kuota 0 permanen (mis. Gemini Free Tier limit: 0) -> selalu perm_error (Merah)
    if (/\blimit\s*:\s*0\b/i.test(combinedText)) {
      return { status: 'perm_error', httpCode: codeMatch ? parseInt(codeMatch[1], 10) : 429 };
    }

    // Prioritas 2: Error sementara -> temp_error (Kuning)
    const hasNested429 = /"code"\s*:\s*429|\b429\b|rate[- ]?limit(?:ed)?|too many requests/i.test(combinedText);
    const hasTransientMsg = /timeout|timed out|aborted|etimedout|econnreset|upstream did not send response headers|service unavailable|overloaded|temporarily|rate[- ]?limit(?:ed)?|too many requests/i.test(combinedText);
    const parsedCode = codeMatch ? parseInt(codeMatch[1], 10) : 0;

    if (
      rawResult === 'timeout' ||
      hasNested429 ||
      hasTransientMsg ||
      [429, 502, 503, 504].includes(parsedCode)
    ) {
      const httpCode = hasNested429 ? 429 : (parsedCode || 504);
      return { status: 'temp_error', httpCode };
    }

    // Prioritas 3: Error permanen lainnya -> perm_error (Merah)
    if (
      [400, 401, 402, 403, 404].includes(parsedCode) ||
      /\b(400|401|402|403|404)\b|invalid|not\s*found|payment\s*required|unsupported|unauthorized|forbidden/i.test(combinedText)
    ) {
      return { status: 'perm_error', httpCode: parsedCode || 400 };
    }

    const cardClass = card.className || '';
    if (cardClass.includes('border-amber') || cardClass.includes('border-yellow')) {
      return { status: 'temp_error', httpCode: parsedCode || 429 };
    }

    return { status: 'perm_error', httpCode: parsedCode || 400 };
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

  // v1.4.0 Putaran 2: Ekstraksi Kapabilitas DOM Asli 9Router ('visibility' -> 'vision', 'neurology' -> 'reasoning')
  function extractCardCapabilities(card) {
    const textCol = card?.querySelector('.flex.min-w-0.flex-1.flex-col') || card;
    if (!textCol) return [];
    const caps = new Set();
    const icons = textCol.querySelectorAll('.material-symbols-outlined');
    for (const el of icons) {
      const name = (el.textContent || '').trim().toLowerCase();
      if (name === 'visibility') caps.add('vision');
      else if (name === 'neurology') caps.add('reasoning');
    }
    return Array.from(caps).sort();
  }

  // F3: DOM Re-Hydration + Visual Hide + Auto-Enrichment Kapabilitas (single batched write)
  function applyFiltersAndRehydration() {
    const rows = getModelRows();
    if (rows.length === 0) return;

    const slug = getProviderSlug();
    const providerCache = state.modelCache[slug] || {};
    const cfg = state.effectiveSettings;
    let dirty = false;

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
        const domCaps = extractCardCapabilities(row.card);
        const existingCapsKey = Array.isArray(entry.capabilities) ? [...entry.capabilities].sort().join(',') : null;
        if (existingCapsKey !== domCaps.join(',')) {
          entry.capabilities = domCaps;
          dirty = true;
        }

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

        const textCol = row.card.querySelector('.flex.min-w-0.flex-1.flex-col') || row.card;
        if (!badgeEl.parentElement || badgeEl.parentElement !== textCol) {
          textCol.appendChild(badgeEl);
        }
      } else if (oldBadge) {
        oldBadge.remove();
      }
    }

    // Single batched write jika ada auto-enrichment capabilities
    if (dirty && isExtensionContextValid()) {
      chrome.storage.local.set({ [STORAGE_CACHE_KEY]: state.modelCache }).catch(e => {
        if (!handleContextInvalidated(e)) {
          console.error('9ReLoad Auto-Enrich Save Error:', e);
        }
      });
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
      // Anti-Collision Lock: abaikan klik programatik dari Batch Test atau saat konteks invalidated
      if (state.isRunning || state.contextInvalidated) return;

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
      const initialStatus = row.getStatus();
      const prevBannerSnap = get9RouterErrorBannerSnapshot();
      let sawRunning = false;
      let sawBannerCleared = false;

      const pollId = setInterval(async () => {
        if (state.isRunning || !isExtensionContextValid()) {
          clearInterval(pollId);
          activePassiveIntervals.delete(pollId);
          passiveMonitoredCards.delete(card);
          if (!isExtensionContextValid()) handleContextInvalidated();
          return;
        }

        const loading = isCardLoading(card);
        const current = row.getStatus();
        const elapsed = performance.now() - startTime;
        if (loading || current === 'running') sawRunning = true;

        const liveBanner = get9RouterErrorBannerSnapshot();
        if (!liveBanner.text || (prevBannerSnap.element && !prevBannerSnap.element.isConnected)) {
          sawBannerCleared = true;
        }

        // Fix 2 (Putaran 5): DILARANG selesai selama isCardLoading(card) === true; hapus pemotong dini 1200ms
        const hasNewBanner = Boolean(
          liveBanner.text && (
            liveBanner.text !== prevBannerSnap.text ||
            sawBannerCleared ||
            (prevBannerSnap.element && liveBanner.element && liveBanner.element !== prevBannerSnap.element)
          )
        );
        const isRetest = initialStatus === 'passed' || initialStatus === 'failed';
        const statusChanged = isRetest && (current === 'passed' || current === 'failed') && current !== initialStatus;
        const readyForTerminal = !loading && (!isRetest || sawRunning || statusChanged || hasNewBanner);

        if ((readyForTerminal && (current === 'passed' || current === 'failed')) || elapsed >= 75000) {
          clearInterval(pollId);
          activePassiveIntervals.delete(pollId);
          passiveMonitoredCards.delete(card);

          const rawResult = (!loading && (current === 'passed' || current === 'failed')) ? current : 'timeout';
          const latencyMs = Math.round(elapsed);
          const extraErrorText = rawResult === 'passed'
            ? ''
            : await waitFor9RouterErrorBanner(prevBannerSnap, modelId, sawBannerCleared, latencyMs);
          const { status, httpCode } = classifyCardResult(card, rawResult, extraErrorText);

          await saveModelCacheEntry(slug, {
            provider: slug,
            modelId,
            status,
            httpCode,
            latencyMs,
            capabilities: extractCardCapabilities(card),
            testedAt: Date.now()
          });

          applyFiltersAndRehydration();
          updateAllUI();
          refreshCounts();
        }
      }, 250);
      activePassiveIntervals.add(pollId);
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
      badge.innerHTML = `${NR_ICONS.science} UJI AKTIF`;
      const textCol = card.querySelector('.flex.min-w-0.flex-1.flex-col') || card;
      textCol.appendChild(badge);
    }

    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    updateDockStatus(`Menguji: ${modelName}`);

    const initialStatus = getStatus();
    const prevBannerSnap = get9RouterErrorBannerSnapshot();
    let sawRunning = false;
    let sawBannerCleared = false;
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

      const checkCard = () => {
        if (!state.isRunning || !isExtensionContextValid()) {
          if (!isExtensionContextValid()) handleContextInvalidated();
          return finish('stopped');
        }
        const loading = isCardLoading(card);
        const current = getStatus();
        const elapsed = Date.now() - startMs;
        if (loading || current === 'running') sawRunning = true;

        const liveBanner = get9RouterErrorBannerSnapshot();
        if (!liveBanner.text || (prevBannerSnap.element && !prevBannerSnap.element.isConnected)) {
          sawBannerCleared = true;
        }

        // Fix 2 (Putaran 5): DILARANG selesai selama isCardLoading(card) === true; hapus pemotong dini 1200ms
        const hasNewBanner = Boolean(
          liveBanner.text && (
            liveBanner.text !== prevBannerSnap.text ||
            sawBannerCleared ||
            (prevBannerSnap.element && liveBanner.element && liveBanner.element !== prevBannerSnap.element)
          )
        );
        const isRetest = initialStatus === 'passed' || initialStatus === 'failed';
        const statusChanged = isRetest && (current === 'passed' || current === 'failed') && current !== initialStatus;
        const readyForTerminal = !loading && (!isRetest || sawRunning || statusChanged || hasNewBanner);

        if (readyForTerminal && (current === 'passed' || current === 'failed')) {
          return finish(current);
        }
        if (elapsed >= state.timeoutMs) {
          return finish('timeout');
        }
      };

      const observer = new MutationObserver(checkCard);

      observer.observe(card, {
        attributes: true,
        subtree: true,
        childList: true,
        attributeFilter: ['class', 'style', 'disabled']
      });

      const pollTimer = setInterval(checkCard, 250);
    });

    card.classList.remove('nr-row-active-test');
    if (badge) badge.remove();
    if (result === 'stopped') return;

    const latencyMs = Math.round(performance.now() - startTime);
    const extraErrorText = result === 'passed'
      ? ''
      : await waitFor9RouterErrorBanner(prevBannerSnap, modelId, sawBannerCleared, latencyMs);
    const { status, httpCode } = classifyCardResult(card, result, extraErrorText);

    // F3: Incremental Save segera setelah 1 model selesai
    await saveModelCacheEntry(slug, {
      provider: slug,
      modelId,
      status,
      httpCode,
      latencyMs,
      capabilities: extractCardCapabilities(card),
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
      const is429 = status === 'temp_error' && (httpCode === 429 || /429|rate[- ]?limit(?:ed)?|too many requests/i.test(`${card.innerText || ''} ${extraErrorText}`));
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
    if (state.isRunning || !isExtensionContextValid()) {
      if (!isExtensionContextValid()) handleContextInvalidated();
      return;
    }
    await loadV12Storage();
    if (state.contextInvalidated) return;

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
        if (handleContextInvalidated(err)) break;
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
    if (state.resultsLog.length === 0 || !isExtensionContextValid()) return;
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
      if (handleContextInvalidated(e)) return;
      console.error('Gagal menyimpan hasil tes:', e);
    }
  }

  // Fitur 4: Bersihkan / Hapus Model Gagal Secara Aman (Hanya perm_error Merah; lindungi temp_error Kuning)
  async function cleanFailedModels() {
    if (!isExtensionContextValid()) {
      handleContextInvalidated();
      return;
    }
    await loadV12Storage();
    if (state.contextInvalidated) return;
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
      if (handleContextInvalidated(e)) return;
      console.error('Gagal mengarsipkan model gagal:', e);
    }

    showToast(`Mengarsipkan & menghapus ${permFailedRows.length} model merah (perm_error)...`, 'trash');

    // 2. Klik Tombol Hapus pada Setiap Baris perm_error
    let deletedCount = 0;
    const deletedModelIds = [];
    for (const item of permFailedRows) {
      const delBtn = item.card.querySelector('button[title*="Remove"], button[title*="Disable"], button.text-red-500') ||
        Array.from(item.card.querySelectorAll('button')).find(b => {
          const iconTxt = b.querySelector('.material-symbols-outlined')?.textContent?.trim();
          return iconTxt === 'delete' || iconTxt === 'close';
        });

      if (delBtn) {
        delBtn.click();
        deletedCount++;
        deletedModelIds.push(item.getModelId());

        // Cek jika ada dialog konfirmasi penghapusan dari 9Router
        await new Promise(r => setTimeout(r, 150));
        const confirmBtn = document.querySelector('[role="dialog"] button.bg-red-500') ||
          Array.from(document.querySelectorAll('[role="dialog"] button')).find(b => /delete|remove|confirm/i.test(b.textContent || ''));
        if (confirmBtn) confirmBtn.click();

        await new Promise(r => setTimeout(r, 150));
      }
    }

    // B9.2: Rekonsiliasi cache — hapus model yang dinonaktifkan dari reload_v12_model_cache[slug]
    if (deletedModelIds.length > 0) {
      try {
        const data = await chrome.storage.local.get(STORAGE_CACHE_KEY);
        const cache = data[STORAGE_CACHE_KEY] || {};
        if (cache[slug]) {
          for (const id of deletedModelIds) {
            delete cache[slug][id];
          }
          state.modelCache = cache;
          await chrome.storage.local.set({ [STORAGE_CACHE_KEY]: cache });
        }
      } catch (e) {
        if (handleContextInvalidated(e)) return;
        console.error('Gagal merekonsiliasi cache model disabled:', e);
      }
    }

    showToast(`${deletedCount} model merah dihapus & diarsipkan (model kuning dilindungi)!`, 'check');
    applyFiltersAndRehydration();
    updateAllUI();
    refreshCounts();
  }

  // Fitur 2: Auto-Fill Modal "Add API Key"
  function handleAutoFillModal(data) {
    // Cari modal aktif
    const modal = document.querySelector('[role="dialog"]') ||
      document.querySelector('.fixed.inset-0') ||
      document.querySelector('.lg-surface') ||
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

    const modalBody = modalHeading.closest('[role="dialog"], .lg-surface') || modalHeading.parentElement?.parentElement;
    if (!modalBody || modalBody.querySelector('.nr-modal-autofill-bar')) return;

    const bar = document.createElement('div');
    bar.className = 'nr-modal-autofill-bar';
    bar.innerHTML = `
      <span>Punya key di Vault 9ReLoad?</span>
      <button class="nr-modal-autofill-btn" id="btn-quick-autofill">
        ${NR_ICONS.input}
        <span>Auto-Fill Vault</span>
      </button>
    `;

    modalHeading.parentElement.appendChild(bar);

    document.getElementById('btn-quick-autofill')?.addEventListener('click', async () => {
      if (!isExtensionContextValid()) {
        handleContextInvalidated();
        return;
      }
      try {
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
      } catch (e) {
        if (handleContextInvalidated(e)) return;
        console.error('9ReLoad Vault Auto-Fill Error:', e);
      }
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
        ${NR_ICONS.science}
        9ReLoad v1.4.0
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
          <span class="nr-btn-icon-slot">${NR_ICONS.play}</span>
          <span>Mulai Auto-Test</span>
        </button>
        <button id="nr-in-retry-yellow" class="nr-btn nr-btn-warning" title="Uji ulang hanya model kuning (temp_error)">
          ${NR_ICONS.refresh}
          <span>Retry Kuning (<span id="nr-yellow-count">0</span>)</span>
        </button>
        <button id="nr-in-pause" class="nr-btn nr-btn-secondary" disabled>
          ${NR_ICONS.pause}
          <span>Jeda</span>
        </button>
        <button id="nr-in-stop" class="nr-btn nr-btn-danger" disabled>
          ${NR_ICONS.stop}
          <span>Stop</span>
        </button>
        <button id="nr-in-clean" class="nr-btn nr-btn-danger" style="display:none;" title="Simpan ke Arsip & Hapus Hanya Model Merah (perm_error)">
          ${NR_ICONS.trash}
          <span>Bersihkan Merah (<span id="nr-failed-count">0</span>)</span>
        </button>
        <button id="nr-in-reset-cache" class="nr-btn nr-btn-ghost" title="Hapus cache hasil tes untuk provider ini">
          ${NR_ICONS.reset}
          <span>Reset Cache</span>
        </button>
        <button id="nr-in-copy" class="nr-btn-icon" title="Salin Rekap Markdown">
          ${NR_ICONS.copy}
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
        ${NR_ICONS.warning}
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
          ${NR_ICONS.science}
          <span>9ReLoad</span>
        </div>
        <div class="nr-dock-sub" id="nr-dock-sub">Siap menguji</div>
      </div>
      <div class="nr-actions-group">
        <button id="nr-dock-start" class="nr-btn nr-btn-primary">
          ${NR_ICONS.play}
          <span>Mulai</span>
        </button>
        <button id="nr-dock-pause" class="nr-btn nr-btn-secondary" disabled>
          ${NR_ICONS.pause}
        </button>
        <button id="nr-dock-stop" class="nr-btn nr-btn-danger" disabled>
          ${NR_ICONS.stop}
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

    const inPass = document.getElementById('nr-in-pass');
    const inFail = document.getElementById('nr-in-fail');
    const inTotal = document.getElementById('nr-in-total');
    if (inTotal) inTotal.textContent = targets.length;

    // B9.1: Sinkronkan ringkasan Sukses/Gagal dari cache aktif provider saat tidak sedang batch
    if (!state.isRunning) {
      let cachedPass = 0;
      let cachedFail = 0;
      for (const r of all) {
        const st = providerCache[r.getModelId()]?.status;
        if (st === 'success') cachedPass++;
        else if (st === 'temp_error' || st === 'perm_error') cachedFail++;
      }
      if (inPass) inPass.textContent = cachedPass;
      if (inFail) inFail.textContent = cachedFail;
    }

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
      const iconSlot = inStart.querySelector('.nr-btn-icon-slot');
      const labelEl = inStart.querySelector('span:last-child');
      if (iconSlot) iconSlot.innerHTML = NR_ICONS.play;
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
    if (!isExtensionContextValid()) {
      handleContextInvalidated();
      return;
    }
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
      if (handleContextInvalidated(e)) return;
      console.error('9ReLoad v1.4. Storage Load Error:', e);
    }
  }

  async function saveV13Prefs(patch) {
    v13State.prefs = { ...v13State.prefs, ...patch };
    if (!isExtensionContextValid()) {
      handleContextInvalidated();
      return;
    }
    try {
      await chrome.storage.local.set({ [STORAGE_V13_PREFS_KEY]: v13State.prefs });
    } catch (e) {
      if (handleContextInvalidated(e)) return;
      console.error('9ReLoad v1.4. Prefs Save Error:', e);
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

  const PIN_SVG = NR_ICONS.pin;

  // Fix 3 (Putaran 5): Tetap anggap aktif bila tidak memuat "no connections" (termasuk "1 Error (503)", "Ready", "Connected")
  function isProviderCardActive(cardLink) {
    const text = (cardLink.textContent || '').trim();
    if (/\bno\s+connections?\b/i.test(text)) return false;
    const spans = Array.from(cardLink.querySelectorAll('span'));
    const hasActiveStatus = spans.some(s => /\b(connected|ready|error|rate\s*limit)\b|\b[1-9]\d*\b/i.test((s.textContent || '').trim()));
    return hasActiveStatus || Boolean(cardLink.querySelector('.bg-green-500, .bg-red-500, .bg-amber-500, .bg-yellow-500'));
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

  function togglePinProvider(slug, displayName) {
    const current = v13State.prefs.pinnedProviders || [];
    const exists = current.includes(slug);
    const next = exists ? current.filter(s => s !== slug) : [...current, slug];
    saveV13Prefs({ pinnedProviders: next });
    const label = displayName || slug;
    showToast(exists ? `Pin "${label}" dilepas` : `Provider "${label}" di-pin`, 'pin');
  }

  function applyProvidersOverview() {
    if (!isProvidersOverviewRoute()) return;

    // Fix 2: Hanya hitung kartu provider asli di dalam .grid yang memiliki <h3> (cegah lonjakan counter)
    const rawLinks = Array.from(document.querySelectorAll('.grid a[href^="/dashboard/providers/"]'))
      .filter(a => Boolean(a.querySelector('h3')));
    const cardLinks = Array.from(new Set(rawLinks));
    if (cardLinks.length === 0) return;

    // B4: Cari seluruh section kategori (termasuk Custom Providers yang mungkin tidak memakai .flex.flex-col.gap-4)
    const sectionSet = new Set();
    for (const h2 of document.querySelectorAll('h2')) {
      if (h2.closest('#nr-providers-toolbar') || h2.closest('#nr-pinned-bar')) continue;
      const sec = h2.closest('.flex.flex-col.gap-4') || h2.parentElement?.parentElement;
      if (sec) sectionSet.add(sec);
    }
    const allSections = Array.from(sectionSet);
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
      const cardInner = link.firstElementChild;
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
            togglePinProvider(pinBtn.dataset.slug, pinBtn.dataset.displayName);
          });
          cardInner.appendChild(pinBtn);
        }
        pinBtn.dataset.slug = slug;
        pinBtn.dataset.displayName = displayName;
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

    // B3 & B4 & Fix 2: Collapse Empty Sections & Empty Grid Notice (tanpa sembunyikan tombol + Add di Custom Providers)
    for (const sec of allSections) {
      const secCards = Array.from(sec.querySelectorAll('.grid a[href^="/dashboard/providers/"]'))
        .filter(a => Boolean(a.querySelector('h3')));
      const secVisible = secCards.some(c => {
        const g = c.closest('.grid');
        const ch = (g && Array.from(g.children).find(el => el === c || el.contains(c))) || c;
        return !ch.classList.contains('nr-prov-hidden');
      });

      // Hanya targetkan .grid yang benar-benar berisi kartu provider (BUKAN .grid tombol + Add di header)
      const secCardGrid = Array.from(sec.querySelectorAll('.grid'))
        .find(g => Boolean(g.querySelector('a[href^="/dashboard/providers/"]'))) || null;

      const isSectionEmpty = v13State.prefs.activeOnly && !secVisible;
      const shouldCollapseSection = isSectionEmpty && v13State.prefs.collapseEmptySections;
      // Untuk section yang memang belum punya kartu (Custom Providers bawaan), jangan sembunyikan isi/tombol atau tambah note ganda
      const shouldShowEmptyNote = isSectionEmpty && !v13State.prefs.collapseEmptySections && secCards.length > 0;

      sec.classList.toggle('nr-prov-section-hidden', shouldCollapseSection);
      if (secCardGrid) {
        secCardGrid.classList.toggle('nr-prov-grid-empty', shouldShowEmptyNote);
      }

      // Fix 2 (Putaran 3): Sembunyikan tombol "Show all ... providers" saat kategori kosong & Lipat Bagian Kosong mati
      const showAllBtns = Array.from(sec.querySelectorAll('button')).filter(b =>
        /show\s+(all|less)\s+.*\s+providers/i.test((b.textContent || '').trim())
      );
      for (const showBtn of showAllBtns) {
        showBtn.classList.toggle('nr-prov-grid-empty', shouldShowEmptyNote);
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
    const firstH2 = Array.from(document.querySelectorAll('h2'))
      .find(h => !h.closest('#nr-providers-toolbar') && !h.closest('#nr-pinned-bar'));
    const firstSection = firstH2 ? (firstH2.closest('.flex.flex-col.gap-4') || firstH2.parentElement?.parentElement) : null;
    if (!firstSection || !firstSection.parentElement) return;

    if (!document.getElementById('nr-providers-toolbar')) {
      const toolbar = document.createElement('div');
      toolbar.id = 'nr-providers-toolbar';
      toolbar.innerHTML = `
        <span class="nr-brand-badge">
          ${NR_ICONS.dns}
          9ReLoad v1.4.0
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
        <button id="nr-prov-reset-all-cache" class="nr-btn nr-btn-ghost" title="Kosongkan seluruh cache model (reload_v12_model_cache)">
          ${NR_ICONS.reset}
          <span>Reset Semua Cache</span>
        </button>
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
      document.getElementById('nr-prov-reset-all-cache').addEventListener('click', async () => {
        if (!isExtensionContextValid()) {
          handleContextInvalidated();
          return;
        }
        if (!confirm('Hapus seluruh cache hasil tes model (reload_v12_model_cache) untuk semua provider? Vault API Key, Arsip, dan daftar Pin tetap aman.')) return;
        try {
          await chrome.storage.local.remove(STORAGE_CACHE_KEY);
          state.modelCache = {};
          applyProvidersOverview();
          showToast('Semua cache model berhasil direset', 'reset');
        } catch (err) {
          if (handleContextInvalidated(err)) return;
          console.error('Gagal reset semua cache:', err);
        }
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

  // ============================================================================
  // v1.4.0 (Putaran 2): COMBO BRIDGE — GREEN VAULT (F6) & HYBRID OBJECTIVE TAGGING
  // Isolasi Ketat: Hanya aktif pada route /^\/dashboard\/combos(\/|$)/
  // ============================================================================
  const STORAGE_COMBO_PREFS_KEY = 'reload_v14_combo_prefs';

  const comboState = {
    isOpen: false,
    items: [],
    codingModels: [],
    search: '',
    provider: 'all',
    sort: 'latency', // 'latency' | 'recent' | 'name'
    category: 'Semua' // 'Semua' | 'Fast' | 'Vision' | 'Reasoning' | 'Coding'
  };

  function isCombosRoute() {
    return /^\/dashboard\/combos(\/|$)/.test(window.location.pathname);
  }

  // Hybrid Objective Tagging (Nol regex tebakan nama model, tanpa kategori General)
  function computeObjectiveTags(entry, codingSet) {
    const tags = [];
    if (typeof entry.latencyMs === 'number' && entry.latencyMs > 0 && entry.latencyMs < 1500) {
      tags.push('Fast');
    }
    if (Array.isArray(entry.capabilities) && entry.capabilities.includes('vision')) {
      tags.push('Vision');
    }
    if (Array.isArray(entry.capabilities) && entry.capabilities.includes('reasoning')) {
      tags.push('Reasoning');
    }
    if (codingSet && codingSet.has(entry.modelId)) {
      tags.push('Coding');
    }
    return tags;
  }

  function cleanupComboBridge() {
    const fab = document.getElementById('nr-combo-fab');
    const drawer = document.getElementById('nr-combo-drawer');
    if (fab) fab.remove();
    if (drawer) drawer.remove();
    comboState.isOpen = false;
  }

  async function loadComboGreenVault() {
    if (!isExtensionContextValid()) {
      handleContextInvalidated();
      return [];
    }
    try {
      const data = await chrome.storage.local.get([STORAGE_CACHE_KEY, STORAGE_COMBO_PREFS_KEY]);
      const cache = data[STORAGE_CACHE_KEY] || {};
      state.modelCache = cache;

      const comboPrefs = data[STORAGE_COMBO_PREFS_KEY] || {};
      comboState.codingModels = Array.isArray(comboPrefs.codingModels) ? comboPrefs.codingModels : [];
      const codingSet = new Set(comboState.codingModels);

      const greenItems = [];
      for (const [providerSlug, modelsMap] of Object.entries(cache)) {
        if (!modelsMap || typeof modelsMap !== 'object') continue;
        for (const [modelKey, entry] of Object.entries(modelsMap)) {
          if (!entry || entry.status !== 'success') continue;
          const modelId = entry.modelId || modelKey;
          const latencyMs = typeof entry.latencyMs === 'number' ? entry.latencyMs : 0;
          const capabilities = Array.isArray(entry.capabilities) ? entry.capabilities : [];
          greenItems.push({
            provider: entry.provider || providerSlug,
            modelId,
            latencyMs,
            capabilities,
            testedAt: entry.testedAt || 0,
            tags: computeObjectiveTags({ modelId, latencyMs, capabilities }, codingSet)
          });
        }
      }
      comboState.items = greenItems;
      return greenItems;
    } catch (e) {
      if (handleContextInvalidated(e)) return [];
      console.error('9ReLoad Combo Vault Load Error:', e);
      return [];
    }
  }

  async function toggleCodingModel(modelId) {
    if (!isExtensionContextValid()) {
      handleContextInvalidated();
      return;
    }
    const codingSet = new Set(comboState.codingModels || []);
    if (codingSet.has(modelId)) {
      codingSet.delete(modelId);
    } else {
      codingSet.add(modelId);
    }
    comboState.codingModels = Array.from(codingSet);

    for (const item of comboState.items) {
      item.tags = computeObjectiveTags(item, codingSet);
    }

    try {
      await chrome.storage.local.set({
        [STORAGE_COMBO_PREFS_KEY]: { codingModels: comboState.codingModels }
      });
    } catch (e) {
      if (handleContextInvalidated(e)) return;
      console.error('9ReLoad Combo Prefs Save Error:', e);
    }

    renderComboDrawerContent();
  }

  function getFilteredComboItems() {
    const q = (comboState.search || '').trim().toLowerCase();
    const prov = comboState.provider || 'all';
    const cat = comboState.category || 'Semua';

    const filtered = comboState.items.filter(item => {
      if (prov !== 'all' && item.provider !== prov) return false;
      if (cat !== 'Semua' && !item.tags.includes(cat)) return false;
      if (q && !item.modelId.toLowerCase().includes(q) && !item.provider.toLowerCase().includes(q)) return false;
      return true;
    });

    if (comboState.sort === 'recent') {
      filtered.sort((a, b) => (b.testedAt || 0) - (a.testedAt || 0));
    } else if (comboState.sort === 'name') {
      filtered.sort((a, b) => a.modelId.localeCompare(b.modelId));
    } else {
      filtered.sort((a, b) => (a.latencyMs || 999999) - (b.latencyMs || 999999));
    }

    return filtered;
  }

  function quickFillComboSearch(modelId) {
    const searchInput = document.querySelector('input[placeholder*="Search models"]');
    if (searchInput) {
      const cleanQuery = modelId.includes('/') ? modelId.split('/').slice(1).join('/') : modelId;
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      if (nativeSetter) {
        nativeSetter.call(searchInput, cleanQuery);
      } else {
        searchInput.value = cleanQuery;
      }
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      searchInput.dispatchEvent(new Event('change', { bubbles: true }));
      searchInput.focus();
      showToast('Model diisikan ke pencarian Combo', 'check');
      return;
    }

    navigator.clipboard.writeText(modelId).then(() => {
      showToast('Modal belum terbuka — ID model disalin ke clipboard', 'copy');
    }).catch(() => {
      showToast('Gagal menyalin ID model', 'error');
    });
  }

  function renderComboDrawerContent() {
    const fabCount = document.getElementById('nr-combo-fab-count');
    if (fabCount) fabCount.textContent = comboState.items.length;

    const drawer = document.getElementById('nr-combo-drawer');
    if (!drawer) return;

    // Update dropdown provider
    const provSelect = document.getElementById('nr-combo-provider');
    if (provSelect) {
      const providers = Array.from(new Set(comboState.items.map(i => i.provider))).sort();
      const prevVal = comboState.provider;
      provSelect.innerHTML = `<option value="all">Semua Provider (${providers.length})</option>` +
        providers.map(p => `<option value="${p}">${p}</option>`).join('');
      provSelect.value = providers.includes(prevVal) ? prevVal : 'all';
      comboState.provider = provSelect.value;
    }

    // Update category chips F10 (hitung berdasarkan search + provider aktif)
    const chipsWrap = document.getElementById('nr-combo-chips');
    if (chipsWrap) {
      const q = (comboState.search || '').trim().toLowerCase();
      const baseItems = comboState.items.filter(item => {
        if (comboState.provider !== 'all' && item.provider !== comboState.provider) return false;
        if (q && !item.modelId.toLowerCase().includes(q) && !item.provider.toLowerCase().includes(q)) return false;
        return true;
      });
      const categories = ['Semua', 'Fast', 'Vision', 'Reasoning', 'Coding'];
      if (!categories.includes(comboState.category)) comboState.category = 'Semua';
      chipsWrap.innerHTML = '';
      for (const cat of categories) {
        const count = cat === 'Semua'
          ? baseItems.length
          : baseItems.filter(i => i.tags.includes(cat)).length;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `nr-combo-chip${comboState.category === cat ? ' active' : ''}`;
        chip.textContent = `${cat} (${count})`;
        chip.addEventListener('click', () => {
          comboState.category = cat;
          renderComboDrawerContent();
        });
        chipsWrap.appendChild(chip);
      }
    }

    // Render list items
    const listEl = document.getElementById('nr-combo-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    if (comboState.items.length === 0) {
      listEl.innerHTML = `
        <div class="nr-combo-empty">
          <div>Belum ada model hijau (<b>success</b>) di cache 9ReLoad.</div>
          <div>Jalankan Auto-Test di halaman Provider terlebih dahulu.</div>
          <a href="/dashboard/providers" class="nr-btn nr-btn-primary" style="text-decoration:none;">Buka Halaman Providers</a>
        </div>
      `;
      return;
    }

    const filtered = getFilteredComboItems();
    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="nr-combo-empty">
          <div>Tidak ada model hijau yang cocok dengan filter saat ini.</div>
        </div>
      `;
      return;
    }

    const codingSet = new Set(comboState.codingModels || []);
    for (const item of filtered) {
      const speed = getSpeedMeta(item.latencyMs);
      const relTime = formatRelativeTime(item.testedAt);
      const isCoding = codingSet.has(item.modelId);
      const card = document.createElement('div');
      card.className = 'nr-combo-item';

      const tagsHtml = item.tags.map(t =>
        `<span class="nr-tag nr-tag-${t.toLowerCase()}">${t}</span>`
      ).join('');

      card.innerHTML = `
        <div class="nr-combo-item-top">
          <span class="nr-combo-model-id"></span>
          <span class="nr-combo-provider-pill"></span>
        </div>
        <div class="nr-combo-meta-row">
          <span class="${speed.cls}">✓ ${item.latencyMs}ms • ${speed.label}</span>
          ${relTime ? `<span>• ${relTime}</span>` : ''}
        </div>
        ${tagsHtml ? `<div class="nr-combo-tags">${tagsHtml}</div>` : ''}
        <div class="nr-combo-item-actions">
          <button type="button" class="nr-btn nr-btn-secondary nr-combo-btn-copy">${NR_ICONS.copy}<span>Salin</span></button>
          <button type="button" class="nr-btn nr-btn-primary nr-combo-btn-fill">${NR_ICONS.search}<span>Cari</span></button>
          <button type="button" class="nr-btn nr-combo-btn-coding${isCoding ? ' active' : ''}" title="Tandai model untuk Coding">${NR_ICONS.code}<span>Coding</span></button>
        </div>
      `;

      card.querySelector('.nr-combo-model-id').textContent = item.modelId;
      card.querySelector('.nr-combo-provider-pill').textContent = item.provider;

      card.querySelector('.nr-combo-btn-copy').addEventListener('click', () => {
        navigator.clipboard.writeText(item.modelId).then(() => {
          showToast(`Disalin: ${item.modelId}`, 'copy');
        }).catch(() => {
          showToast('Gagal menyalin ke clipboard', 'error');
        });
      });

      card.querySelector('.nr-combo-btn-fill').addEventListener('click', () => {
        quickFillComboSearch(item.modelId);
      });

      card.querySelector('.nr-combo-btn-coding').addEventListener('click', () => {
        toggleCodingModel(item.modelId);
      });

      listEl.appendChild(card);
    }
  }

  async function injectComboBridge() {
    if (!isCombosRoute()) return;

    await loadComboGreenVault();
    if (state.contextInvalidated) return;

    if (!document.getElementById('nr-combo-fab')) {
      const fab = document.createElement('button');
      fab.id = 'nr-combo-fab';
      fab.type = 'button';
      fab.innerHTML = `${NR_ICONS.layers}<span>Green Vault (<span id="nr-combo-fab-count">0</span>)</span>`;
      fab.addEventListener('click', async () => {
        comboState.isOpen = !comboState.isOpen;
        const drawer = document.getElementById('nr-combo-drawer');
        if (drawer) drawer.classList.toggle('open', comboState.isOpen);
        if (comboState.isOpen) {
          await loadComboGreenVault();
          renderComboDrawerContent();
        }
      });
      document.body.appendChild(fab);
    }

    if (!document.getElementById('nr-combo-drawer')) {
      const drawer = document.createElement('aside');
      drawer.id = 'nr-combo-drawer';
      drawer.innerHTML = `
        <div class="nr-combo-header">
          <div class="nr-combo-title">
            ${NR_ICONS.layers}
            <span>Green Vault</span>
          </div>
          <div class="nr-combo-header-actions">
            <button id="nr-combo-refresh" type="button" class="nr-btn-icon" title="Refresh Cache">${NR_ICONS.refresh}</button>
            <button id="nr-combo-copy-all" type="button" class="nr-btn nr-btn-secondary" title="Salin semua model tampil">${NR_ICONS.copy}<span>Salin Semua</span></button>
            <button id="nr-combo-close" type="button" class="nr-btn-icon" title="Tutup Drawer">${NR_ICONS.close}</button>
          </div>
        </div>
        <div class="nr-combo-controls">
          <input id="nr-combo-search" class="nr-input" type="text" placeholder="Cari modelId atau provider..." />
          <div class="nr-combo-select-row">
            <select id="nr-combo-provider" class="nr-select">
              <option value="all">Semua Provider</option>
            </select>
            <select id="nr-combo-sort" class="nr-select">
              <option value="latency">Tercepat (Latency ↑)</option>
              <option value="recent">Terbaru Dites</option>
              <option value="name">Nama A–Z</option>
            </select>
          </div>
          <div id="nr-combo-chips" class="nr-combo-chips"></div>
        </div>
        <div id="nr-combo-list" class="nr-combo-list"></div>
      `;
      document.body.appendChild(drawer);

      document.getElementById('nr-combo-close').addEventListener('click', () => {
        comboState.isOpen = false;
        drawer.classList.remove('open');
      });

      document.getElementById('nr-combo-refresh').addEventListener('click', async () => {
        await loadComboGreenVault();
        renderComboDrawerContent();
        showToast('Green Vault disegarkan', 'refresh');
      });

      document.getElementById('nr-combo-copy-all').addEventListener('click', () => {
        const list = getFilteredComboItems().map(i => i.modelId);
        if (list.length === 0) {
          showToast('Tidak ada model untuk disalin', 'info');
          return;
        }
        navigator.clipboard.writeText(list.join('\n')).then(() => {
          showToast(`${list.length} model ID disalin ke clipboard`, 'copy');
        }).catch(() => {
          showToast('Gagal menyalin daftar model', 'error');
        });
      });

      document.getElementById('nr-combo-search').addEventListener('input', (e) => {
        comboState.search = e.target.value;
        renderComboDrawerContent();
      });

      document.getElementById('nr-combo-provider').addEventListener('change', (e) => {
        comboState.provider = e.target.value;
        renderComboDrawerContent();
      });

      document.getElementById('nr-combo-sort').addEventListener('change', (e) => {
        comboState.sort = e.target.value;
        renderComboDrawerContent();
      });
    }

    const fabCount = document.getElementById('nr-combo-fab-count');
    if (fabCount) fabCount.textContent = comboState.items.length;
    if (comboState.isOpen) {
      renderComboDrawerContent();
    }
  }

  // ANTI-LAG CONTROLLER:
  // Gunakan throttled interval yang ringan, BUKAN MutationObserver global tanpa batas!
  async function throttledScan() {
    if (!isExtensionContextValid()) {
      handleContextInvalidated();
      return;
    }

    if (isCombosRoute()) {
      const dock = document.getElementById('nine-reload-floating-dock');
      if (dock) dock.classList.add('hidden');
      await injectComboBridge();
      return;
    }

    cleanupComboBridge();

    if (isProvidersOverviewRoute()) {
      const dock = document.getElementById('nine-reload-floating-dock');
      if (dock) dock.classList.add('hidden');
      await injectProvidersOverview();
      return;
    }

    await loadV12Storage();
    if (state.contextInvalidated) return;

    injectInlineToolbar();
    injectFloatingDock();
    checkAddKeyModal();

    if (!document.getElementById('nine-reload-inline-bar')) {
      const dock = document.getElementById('nine-reload-floating-dock');
      if (dock) dock.classList.add('hidden');
    }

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
    if (!state.contextInvalidated) setTimeout(throttledScan, 300);
  };

  const originalReplaceState = history.replaceState;
  history.replaceState = function () {
    originalReplaceState.apply(this, arguments);
    if (!state.contextInvalidated) setTimeout(throttledScan, 300);
  };

  window.addEventListener('popstate', () => {
    if (!state.contextInvalidated) setTimeout(throttledScan, 300);
  });

  // Loop santai setiap 1.5 detik (sangat ringan, bebas freeze/lag)
  scanIntervalId = setInterval(throttledScan, 1500);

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
