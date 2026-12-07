/*
 * In-page assistant: floating launcher, panel, contextual banner on problem
 * pages and a highlight for the recommended problem in the problemset table.
 */
(function () {
  'use strict';

  if (window.top !== window) return;
  if (document.getElementById('cf-coach-root')) return;
  if (/^\/api\//.test(location.pathname)) return;

  const C = globalThis.CFCoach;
  const V = globalThis.CFCoachView;
  if (!C || !V) {
    console.warn('[CF Coach] core scripts are missing');
    return;
  }

  const META_KEY = 'cfc_meta';
  const PANEL_CSS = chrome.runtime.getURL('src/ui/coach.css');

  const QUIET_PAGES = /^\/(enter|register|settings|api)(\/|$)/;

  const ui = {
    busy: {},
    handleError: null,
    draftHandle: '',
  };

  let state = null;
  let panelOpen = false;
  let toastTimer = null;
  let pollTimer = null;
  let observer = null;
  let highlightTimer = null;
  let bannerHtml = '';

  /* ---------------------------------------------------------------- */
  /* DOM roots                                                        */
  /* ---------------------------------------------------------------- */

  const host = document.createElement('div');
  host.id = 'cf-coach-root';
  host.style.cssText =
    'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483000;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.addEventListener(
    'error',
    (event) => {
      const target = event.target;
      if (target && target.tagName === 'IMG') target.style.display = 'none';
    },
    true
  );

  const styleLink = document.createElement('link');
  styleLink.rel = 'stylesheet';
  styleLink.href = PANEL_CSS;
  shadow.appendChild(styleLink);

  const shell = document.createElement('div');
  shell.className = 'cfc-app';
  shell.style.pointerEvents = 'none';
  shadow.appendChild(shell);

  const launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.className = 'cfc-launcher';
  launcher.setAttribute('aria-label', 'Открыть CF Skill Coach');
  launcher.setAttribute('aria-expanded', 'false');
  launcher.title = 'CF Skill Coach';
  launcher.style.pointerEvents = 'auto';
  launcher.innerHTML =
    V.icon('chart') + '<span class="cfc-launcher-dot" style="display:none"></span>';
  shell.appendChild(launcher);

  const panel = document.createElement('section');
  panel.className = 'cfc-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'CF Skill Coach');
  panel.style.pointerEvents = 'auto';
  panel.innerHTML =
    '<div class="cfc-panel-head">' +
    V.renderBrand() +
    '<button type="button" class="cfc-icon-btn" data-panel-close aria-label="Закрыть">' +
    V.icon('close') +
    '</button>' +
    '</div>' +
    '<div class="cfc-panel-body" data-panel-body></div>';
  shell.appendChild(panel);

  const panelBody = panel.querySelector('[data-panel-body]');

  const toastEl = document.createElement('div');
  toastEl.className = 'cfc-toast';
  toastEl.style.pointerEvents = 'auto';
  shell.appendChild(toastEl);

  (document.body || document.documentElement).appendChild(host);

  /* ---------------------------------------------------------------- */
  /* Messaging                                                        */
  /* ---------------------------------------------------------------- */

  function send(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(response || { ok: false, error: 'Нет ответа от расширения' });
          }
        });
      } catch (error) {
        resolve({ ok: false, error: error.message || String(error) });
      }
    });
  }

  function toast(message) {
    if (!message) return;
    toastEl.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 4200);
  }

  function applyResponse(response) {
    if (response && response.state) {
      state = response.state;
      renderAll();
    }
    if (response && response.ok === false && response.error) {
      toast(response.error);
    }
    return response;
  }

  /* ---------------------------------------------------------------- */
  /* Rendering                                                        */
  /* ---------------------------------------------------------------- */

  function inPageEnabled() {
    if (QUIET_PAGES.test(location.pathname)) return false;
    if (state && state.settings && state.settings.showPanel === false) return false;
    return true;
  }

  function currentRec() {
    if (!state) return null;
    const recs = state.recommendations || [];
    return recs[state.recommendationIndex] || recs[0] || null;
  }

  function renderPanel() {
    if (!panelOpen) return;
    const scrollTop = panelBody.scrollTop;
    panelBody.innerHTML = V.render(state, {
      context: 'panel',
      busy: ui.busy,
      ui: ui,
      now: Date.now(),
    });
    panelBody.scrollTop = scrollTop;
  }

  function renderLauncher() {
    const enabled = inPageEnabled();
    launcher.style.display = enabled ? 'grid' : 'none';
    if (!enabled) {
      if (panelOpen) togglePanel(false);
      return;
    }
    const dot = launcher.querySelector('.cfc-launcher-dot');
    const task = state && state.activeTask;
    let dotMode = '';
    if (task && task.status === 'solved') dotMode = 'active';
    else if (task) dotMode = 'active';
    else if (state && state.recommendations && state.recommendations.length) dotMode = 'new';
    else if (state && !state.handle) dotMode = 'new';

    dot.style.display = dotMode ? 'block' : 'none';
    dot.className = 'cfc-launcher-dot' + (dotMode === 'active' ? ' cfc-launcher-dot--active' : '');
    launcher.title = task
      ? 'CF Skill Coach · ' + C.problemTitle(task.problem)
      : state && state.handle
        ? 'CF Skill Coach · ' + state.handle
        : 'CF Skill Coach';
  }

  function renderAll() {
    renderLauncher();
    renderPanel();
    renderBanner();
    scheduleHighlights();
    updatePolling();
  }

  function togglePanel(force) {
    const next = typeof force === 'boolean' ? force : !panelOpen;
    if (next && !inPageEnabled()) return;
    panelOpen = next;
    panel.classList.toggle('open', panelOpen);
    launcher.setAttribute('aria-expanded', panelOpen ? 'true' : 'false');
    if (panelOpen) {
      renderPanel();
      const input = panelBody.querySelector('input[name="handle"]');
      if (input) input.focus({ preventScroll: true });
    }
  }

  /* ---------------------------------------------------------------- */
  /* Actions                                                          */
  /* ---------------------------------------------------------------- */

  const actions = {
    async refresh() {
      if (ui.busy.refresh) return;
      ui.busy.refresh = true;
      renderPanel();
      const response = await send({ type: 'refresh' });
      ui.busy.refresh = false;
      applyResponse(response);
    },

    async accept() {
      const rec = currentRec();
      if (!rec || ui.busy.accept) return;
      // Open synchronously while the click is still a user gesture.
      try {
        window.open(rec.url || C.problemUrl(rec.problem), '_blank', 'noopener,noreferrer');
      } catch (e) {
        /* ignore popup blockers */
      }
      ui.busy.accept = true;
      renderPanel();
      const response = await send({ type: 'accept' });
      ui.busy.accept = false;
      applyResponse(response);
    },

    async rotate() {
      if (ui.busy.rotate) return;
      ui.busy.rotate = true;
      renderPanel();
      const response = await send({ type: 'rotate' });
      ui.busy.rotate = false;
      applyResponse(response);
    },

    async check() {
      if (ui.busy.check) return;
      ui.busy.check = true;
      renderPanel();
      renderBanner();
      const response = await send({ type: 'checkNow' });
      ui.busy.check = false;
      applyResponse(response);
    },

    async cancel() {
      if (!state || !state.activeTask) return;
      if (!window.confirm('Убрать задачу из работы? Вердикт больше не будет отслеживаться.')) {
        return;
      }
      const response = await send({ type: 'cancel' });
      applyResponse(response);
    },

    async next() {
      const response = await send({ type: 'next' });
      applyResponse(response);
    },

    async options() {
      const response = await send({ type: 'openOptions' });
      if (response && response.ok === false) toast(response.error);
    },

    async retry() {
      return actions.refresh();
    },

    async handle(value) {
      const handle = String(value || '').trim();
      ui.draftHandle = handle;
      if (!handle) {
        ui.handleError = 'Введи хэндл Codeforces.';
        renderPanel();
        return;
      }
      if (ui.busy.handle) return;
      ui.busy.handle = true;
      ui.handleError = null;
      renderPanel();
      const response = await send({ type: 'setHandle', handle: handle });
      ui.busy.handle = false;
      if (response && response.ok) {
        ui.draftHandle = '';
        ui.handleError = null;
        state = response.state || state;
        renderPanel();
        if (response.refreshing) updatePolling();
      } else {
        ui.handleError = (response && response.error) || 'Не удалось проверить хэндл.';
        renderPanel();
      }
    },
  };

  V.bind(shadow, actions);

  shadow.addEventListener('input', (event) => {
    const target = event.target;
    if (target && target.name === 'handle') ui.draftHandle = target.value;
  });

  shadow.addEventListener('click', (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    if (target.closest('[data-panel-close]')) {
      event.preventDefault();
      togglePanel(false);
    }
  });

  launcher.addEventListener('click', () => togglePanel());
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && panelOpen) togglePanel(false);
  });

  /* ---------------------------------------------------------------- */
  /* Polling while data loads                                         */
  /* ---------------------------------------------------------------- */

  function updatePolling() {
    const needsPoll =
      state && state.handle && (state.loading || state.refreshing || !state.analysis);
    if (needsPoll && !pollTimer) {
      pollTimer = setInterval(async () => {
        const response = await send({ type: 'getState' });
        if (response && response.ok && response.state) {
          state = response.state;
          renderAll();
        }
      }, 1400);
    } else if (!needsPoll && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Contextual banner on a problem page                              */
  /* ---------------------------------------------------------------- */

  function bannerTarget() {
    return (
      document.querySelector('#pageContent .problemindexholder') ||
      document.querySelector('#pageContent') ||
      null
    );
  }

  function dismissedBannerKey() {
    try {
      return sessionStorage.getItem('cfc_banner_dismissed') || '';
    } catch (e) {
      return '';
    }
  }

  function dismissBanner(key) {
    try {
      sessionStorage.setItem('cfc_banner_dismissed', key || '');
    } catch (e) {
      /* ignore */
    }
    renderBanner();
  }

  function ensureBannerHost() {
    let bannerHost = document.getElementById('cf-coach-banner-root');
    if (bannerHost) return bannerHost;
    const target = bannerTarget();
    if (!target) return null;
    bannerHost = document.createElement('div');
    bannerHost.id = 'cf-coach-banner-root';
    bannerHost.className = 'cfc-banner-host';
    const bannerShadow = bannerHost.attachShadow({ mode: 'open' });
    bannerShadow.addEventListener(
      'error',
      (event) => {
        const target = event.target;
        if (target && target.tagName === 'IMG') target.style.display = 'none';
      },
      true
    );
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = PANEL_CSS;
    bannerShadow.appendChild(link);
    const wrap = document.createElement('div');
    wrap.className = 'cfc-app';
    bannerShadow.appendChild(wrap);
    if (target.id === 'pageContent') target.prepend(bannerHost);
    else target.parentNode.insertBefore(bannerHost, target);
    return bannerHost;
  }

  function bannerAction(action, key) {
    if (action === 'close') {
      dismissBanner(key);
    } else if (action === 'check') {
      actions.check();
    } else if (action === 'accept') {
      actions.accept();
    } else if (action === 'next') {
      actions.next();
    }
  }

  function renderBanner() {
    if (!inPageEnabled()) {
      const existing = document.getElementById('cf-coach-banner-root');
      if (existing) existing.remove();
      bannerHtml = '';
      return;
    }
    const problem = C.parseProblemUrl(location.href);
    if (!problem || !state || !state.handle) {
      const existing = document.getElementById('cf-coach-banner-root');
      if (existing) existing.remove();
      bannerHtml = '';
      return;
    }
    const key = C.problemKey(problem);
    if (dismissedBannerKey() === key) {
      const existing = document.getElementById('cf-coach-banner-root');
      if (existing) existing.remove();
      bannerHtml = '';
      return;
    }

    const task = state.activeTask;
    const rec = currentRec();
    let html = '';

    if (task && task.problemKey === key) {
      if (task.status === 'solved') {
        html =
          '<div class="cfc-banner cfc-banner--solved">' +
          '<div class="cfc-banner-icon">' + V.icon('check') + '</div>' +
          '<div class="cfc-banner-body">' +
          '<div class="cfc-banner-eyebrow">CF Skill Coach · готово</div>' +
          '<div class="cfc-banner-title">' + V.esc(C.problemTitle(task.problem)) + ' ' + V.ratingHtml(task.problem.rating) + '</div>' +
          '<div class="cfc-banner-text">Вердикт OK. Отличная работа — следующая рекомендация уже ждёт.</div>' +
          '</div>' +
          '<div class="cfc-banner-actions"><button type="button" class="cfc-btn cfc-btn-primary" data-banner-action="next">Дальше</button></div>' +
          '<button type="button" class="cfc-banner-close" data-banner-action="close" aria-label="Скрыть">' + V.icon('close') + '</button>' +
          '</div>';
      } else {
        const verdicts = task.verdicts || [];
        const last = verdicts[verdicts.length - 1];
        const lastText = last
          ? 'Последний вердикт: ' + C.translateVerdict(last.verdict) + ' · ' + C.timeAgo((last.timeSeconds || 0) * 1000)
          : 'Отправь решение — вердикт подтянется автоматически.';
        html =
          '<div class="cfc-banner">' +
          '<div class="cfc-banner-icon">' + V.icon('target') + '</div>' +
          '<div class="cfc-banner-body">' +
          '<div class="cfc-banner-eyebrow">CF Skill Coach · в работе</div>' +
          '<div class="cfc-banner-title">' + V.esc(C.problemTitle(task.problem)) + ' ' + V.ratingHtml(task.problem.rating) + '</div>' +
          '<div class="cfc-banner-text">' + V.esc(lastText) + '</div>' +
          '</div>' +
          '<div class="cfc-banner-actions"><button type="button" class="cfc-btn" data-banner-action="check"' + (ui.busy.check ? ' disabled' : '') + '>' + (ui.busy.check ? 'Проверяем…' : 'Проверить') + '</button></div>' +
          '<button type="button" class="cfc-banner-close" data-banner-action="close" aria-label="Скрыть">' + V.icon('close') + '</button>' +
          '</div>';
      }
    } else if (rec && rec.key === key) {
      const reason = (rec.reasons && rec.reasons[0] && rec.reasons[0].text) || 'Задача подобрана под твой уровень и слабые темы.';
      html =
        '<div class="cfc-banner">' +
        '<div class="cfc-banner-icon">' + V.icon('spark') + '</div>' +
        '<div class="cfc-banner-body">' +
        '<div class="cfc-banner-eyebrow">CF Skill Coach · рекомендует</div>' +
        '<div class="cfc-banner-title">' + V.esc(C.problemTitle(rec.problem)) + ' ' + V.ratingHtml(rec.problem.rating) + '</div>' +
        '<div class="cfc-banner-text">' + V.esc(reason) + '</div>' +
        '</div>' +
        '<div class="cfc-banner-actions"><button type="button" class="cfc-btn cfc-btn-primary" data-banner-action="accept">Решаю</button></div>' +
        '<button type="button" class="cfc-banner-close" data-banner-action="close" aria-label="Скрыть">' + V.icon('close') + '</button>' +
        '</div>';
    }

    if (!html) {
      const existing = document.getElementById('cf-coach-banner-root');
      if (existing) existing.remove();
      bannerHtml = '';
      return;
    }

    const bannerHost = ensureBannerHost();
    if (!bannerHost) return;
    const wrap = bannerHost.shadowRoot && bannerHost.shadowRoot.querySelector('.cfc-app');
    if (!wrap) return;
    if (html !== bannerHtml) {
      bannerHtml = html;
      wrap.dataset.bannerKey = key;
      wrap.innerHTML = html;
      if (!wrap.__cfcBound) {
        wrap.__cfcBound = true;
        wrap.addEventListener('click', (event) => {
          const target = event.target;
          if (!target || typeof target.closest !== 'function') return;
          const button = target.closest('[data-banner-action]');
          if (!button) return;
          event.preventDefault();
          bannerAction(button.getAttribute('data-banner-action'), wrap.dataset.bannerKey || key);
        });
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Problemset table highlight                                       */
  /* ---------------------------------------------------------------- */

  function scheduleHighlights() {
    if (!C.isProblemsetPage(location.href)) return;
    clearTimeout(highlightTimer);
    highlightTimer = setTimeout(applyHighlights, 120);
  }

  function applyHighlights() {
    if (!C.isProblemsetPage(location.href)) return;
    const pageContent = document.querySelector('#pageContent');
    if (!pageContent) return;
    if (!inPageEnabled() || !state || !state.handle) {
      cleanupHighlights();
      return;
    }
    const rec = currentRec();
    const task = state.activeTask;
    const recKey = rec ? rec.key : '';
    const activeKey = task ? task.problemKey : '';

    const desired = new Map();
    if (recKey) desired.set(recKey, 'rec');
    if (activeKey) desired.set(activeKey, 'active');

    // Clean up rows that no longer match.
    pageContent.querySelectorAll('tr.cfc-row-highlight, tr.cfc-row-active').forEach((row) => {
      const key = row.getAttribute('data-cfc-key') || '';
      if (!desired.has(key)) {
        row.classList.remove('cfc-row-highlight', 'cfc-row-active');
        row.removeAttribute('data-cfc-key');
        row.querySelectorAll('.cfc-row-chip').forEach((chip) => chip.remove());
      }
    });

    if (!desired.size) return;

    const rows = pageContent.querySelectorAll('table.problems tr');
    rows.forEach((row) => {
      const anchors = row.querySelectorAll('a[href*="/problemset/problem/"]');
      if (!anchors.length) return;
      const anchor = anchors[anchors.length - 1];
      const parsed = C.parseProblemUrl(anchor.href);
      if (!parsed) return;
      const key = C.problemKey(parsed);
      const kind = desired.get(key);
      if (!kind) return;

      const currentKey = row.getAttribute('data-cfc-key');
      if (currentKey !== key) row.setAttribute('data-cfc-key', key);
      const isActive = kind === 'active';
      if (row.classList.contains('cfc-row-active') !== isActive) {
        row.classList.toggle('cfc-row-active', isActive);
      }
      if (row.classList.contains('cfc-row-highlight') !== !isActive) {
        row.classList.toggle('cfc-row-highlight', !isActive);
      }

      let chip = row.querySelector('.cfc-row-chip');
      const label = isActive ? 'Твоя задача' : 'Рекомендовано';
      if (!chip) {
        chip = document.createElement('span');
        chip.className = 'cfc-row-chip' + (isActive ? ' cfc-row-chip--active' : '');
        chip.textContent = label;
        anchor.insertAdjacentElement('afterend', chip);
      } else {
        const nextClass = 'cfc-row-chip' + (isActive ? ' cfc-row-chip--active' : '');
        if (chip.className !== nextClass) chip.className = nextClass;
        if (chip.textContent !== label) chip.textContent = label;
        if (chip.previousElementSibling !== anchor) {
          anchor.insertAdjacentElement('afterend', chip);
        }
      }
    });
  }

  function cleanupHighlights() {
    const pageContent = document.querySelector('#pageContent');
    if (!pageContent) return;
    pageContent.querySelectorAll('tr.cfc-row-highlight, tr.cfc-row-active').forEach((row) => {
      row.classList.remove('cfc-row-highlight', 'cfc-row-active');
      row.removeAttribute('data-cfc-key');
      row.querySelectorAll('.cfc-row-chip').forEach((chip) => chip.remove());
    });
  }

  function setupObserver() {
    if (observer || !C.isProblemsetPage(location.href)) return;
    const target = document.querySelector('#pageContent');
    if (!target) return;
    observer = new MutationObserver(() => {
      clearTimeout(highlightTimer);
      highlightTimer = setTimeout(applyHighlights, 250);
    });
    observer.observe(target, { childList: true, subtree: true });
  }

  /* ---------------------------------------------------------------- */
  /* Boot                                                             */
  /* ---------------------------------------------------------------- */

  async function init() {
    const response = await send({ type: 'getState' });
    if (response && response.state) {
      state = response.state;
    } else if (response && response.error) {
      toast(response.error);
    }
    renderAll();
    setupObserver();
    if (C.isProblemsetPage(location.href)) applyHighlights();

    // Show onboarding once per tab session if no handle yet.
    if (inPageEnabled() && state && !state.handle) {
      let already = false;
      try {
        already = sessionStorage.getItem('cfc_onboarding_shown') === '1';
        sessionStorage.setItem('cfc_onboarding_shown', '1');
      } catch (e) {
        /* ignore */
      }
      if (!already) setTimeout(() => togglePanel(true), 1100);
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[META_KEY]) return;
    state = changes[META_KEY].newValue || null;
    renderAll();
  });

  init();
})();
