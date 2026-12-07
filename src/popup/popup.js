/* Popup controller. */
(function () {
  'use strict';

  const C = globalThis.CFCoach;
  const V = globalThis.CFCoachView;
  const appEl = document.getElementById('app');
  const brandEl = document.getElementById('brand');
  const settingsTop = document.getElementById('settings-top');
  const toastEl = document.getElementById('toast');

  if (!C || !V || !appEl) return;

  brandEl.innerHTML = V.renderBrand();
  settingsTop.innerHTML = V.icon('settings');

  document.addEventListener(
    'error',
    (event) => {
      const target = event.target;
      if (target && target.tagName === 'IMG') target.style.display = 'none';
    },
    true
  );

  const ui = {
    busy: {},
    handleError: null,
    draftHandle: '',
  };

  let state = null;
  let toastTimer = null;
  let pollTimer = null;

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

  function render() {
    const scrollTop = appEl.scrollTop;
    appEl.innerHTML = V.render(state, {
      context: 'popup',
      busy: ui.busy,
      ui: ui,
      now: Date.now(),
    });
    appEl.scrollTop = scrollTop;
  }

  function applyResponse(response) {
    if (response && response.state) state = response.state;
    if (response && response.ok === false && response.error && !ui.handleError) {
      toast(response.error);
    }
    render();
    updatePolling();
    return response;
  }

  function currentRec() {
    if (!state) return null;
    const recs = state.recommendations || [];
    return recs[state.recommendationIndex] || recs[0] || null;
  }

  const actions = {
    async refresh() {
      if (ui.busy.refresh) return;
      ui.busy.refresh = true;
      render();
      const response = await send({ type: 'refresh' });
      ui.busy.refresh = false;
      applyResponse(response);
    },

    async accept() {
      const rec = currentRec();
      if (!rec || ui.busy.accept) return;
      ui.busy.accept = true;
      render();
      const response = await send({ type: 'accept' });
      ui.busy.accept = false;
      applyResponse(response);
      if (response && response.ok) {
        chrome.tabs.create({ url: rec.url || C.problemUrl(rec.problem) });
      }
    },

    async rotate() {
      if (ui.busy.rotate) return;
      ui.busy.rotate = true;
      render();
      const response = await send({ type: 'rotate' });
      ui.busy.rotate = false;
      applyResponse(response);
    },

    async check() {
      if (ui.busy.check) return;
      ui.busy.check = true;
      render();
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
      chrome.runtime.openOptionsPage();
    },

    async retry() {
      return actions.refresh();
    },

    async handle(value) {
      const handle = String(value || '').trim();
      ui.draftHandle = handle;
      if (!handle) {
        ui.handleError = 'Введи хэндл Codeforces.';
        render();
        return;
      }
      if (ui.busy.handle) return;
      ui.busy.handle = true;
      ui.handleError = null;
      render();
      const response = await send({ type: 'setHandle', handle: handle });
      ui.busy.handle = false;
      if (response && response.ok) {
        ui.draftHandle = '';
        ui.handleError = null;
        state = response.state || state;
        render();
        updatePolling();
      } else {
        ui.handleError = (response && response.error) || 'Не удалось проверить хэндл.';
        render();
      }
    },
  };

  V.bind(appEl, actions);

  appEl.addEventListener('input', (event) => {
    const target = event.target;
    if (target && target.name === 'handle') ui.draftHandle = target.value;
  });

  settingsTop.addEventListener('click', () => actions.options());

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.cfc_meta) return;
    state = changes.cfc_meta.newValue || null;
    render();
    updatePolling();
  });

  function updatePolling() {
    const needsPoll =
      state && state.handle && (state.loading || state.refreshing || !state.analysis);
    if (needsPoll && !pollTimer) {
      pollTimer = setInterval(async () => {
        const response = await send({ type: 'getState' });
        if (response && response.state) {
          state = response.state;
          render();
          if (!state.loading && !state.refreshing && state.analysis) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
        }
      }, 1400);
    } else if (!needsPoll && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  (async function init() {
    const response = await send({ type: 'getState' });
    if (response && response.state) state = response.state;
    else if (response && response.error) toast(response.error);
    render();
    updatePolling();
  })();
})();
