/* Options page controller. */
(function () {
  'use strict';

  const C = globalThis.CFCoach;
  const V = globalThis.CFCoachView;
  if (!C || !V) return;

  const $ = (id) => document.getElementById(id);

  const brandEl = $('brand');
  const profileCard = $('profile-card');
  const handleForm = $('handle-form');
  const handleInput = $('handle-input');
  const handleSaveBtn = $('handle-save');
  const handleError = $('handle-error');

  const growthMin = $('growth-min');
  const growthMax = $('growth-max');
  const growthMinOut = $('growth-min-out');
  const growthMaxOut = $('growth-max-out');
  const windowPreview = $('window-preview');

  const minSolved = $('min-solved');
  const minSolvedOut = $('min-solved-out');

  const tagSearch = $('tag-search');
  const tagGrid = $('tag-grid');
  const tagCount = $('tag-count');
  const onlyFocus = $('only-focus');

  const notifications = $('notifications');
  const showPanel = $('show-panel');
  const saveBtn = $('save-settings');
  const saveStatus = $('save-status');
  const resetBtn = $('reset');
  const toastEl = $('toast');

  brandEl.innerHTML = V.renderBrand();

  document.addEventListener(
    'error',
    (event) => {
      const target = event.target;
      if (target && target.tagName === 'IMG') target.style.display = 'none';
    },
    true
  );

  let state = null;
  let allTags = [];
  let tagModes = new Map();
  let busy = false;
  let statusTimer = null;
  let toastTimer = null;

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

  function setStatus(message, tone) {
    saveStatus.textContent = message || '';
    saveStatus.className = 'opt-save-status' + (tone ? ' is-' + tone : '');
    clearTimeout(statusTimer);
    if (message) {
      statusTimer = setTimeout(() => {
        saveStatus.textContent = '';
        saveStatus.className = 'opt-save-status';
      }, 5000);
    }
  }

  function setBusy(value) {
    busy = value;
    saveBtn.disabled = value;
    handleSaveBtn.disabled = value;
    resetBtn.disabled = value;
  }

  /* ---------------------------------------------------------------- */
  /* Profile                                                          */
  /* ---------------------------------------------------------------- */

  function renderProfile() {
    const profile = state && state.profile;
    if (!profile) {
      profileCard.innerHTML =
        '<div class="opt-profile-empty">' +
        V.icon('target') +
        '<div><b>Хэндл пока не выбран</b><div>Добавь аккаунт ниже — Coach разберёт посылки и предложит первую задачу.</div></div>' +
        '</div>';
      return;
    }
    const analysis = state.analysis || {};
    const avatar = V.safeUrl(profile.titlePhoto || profile.avatar);
    const rating = Number(profile.rating) || analysis.rating || 0;
    const maxRating = Number(profile.maxRating) || analysis.maxRating || 0;
    const rank = C.rankLabel(profile.rank, rating);
    const solved = analysis.solvedCount != null ? analysis.solvedCount : '—';
    const accuracy = analysis.attemptedCount
      ? Math.round((analysis.solveRate || 0) * 100) + '%'
      : '—';
    const recent = analysis.solvedLast30 != null ? analysis.solvedLast30 : '—';
    profileCard.innerHTML =
      '<span class="cfc-avatar-wrap cfc-avatar-wrap--lg">' +
      '<span class="cfc-avatar-initial">' +
      V.esc(
        (String(profile.handle || '').replace(/^[^a-z0-9]+/i, '').slice(0, 1) || '?').toUpperCase()
      ) +
      '</span>' +
      (avatar
        ? '<img class="cfc-avatar" src="' + V.esc(avatar) + '" alt="" referrerpolicy="no-referrer" loading="lazy">'
        : '') +
      '</span>' +
      '<div class="opt-profile-main">' +
      '<div class="opt-profile-name">' +
      '<a href="' + V.esc(V.profileUrl(profile.handle)) + '" target="_blank" rel="noopener noreferrer">' +
      V.esc(profile.handle) +
      '</a>' +
      V.ratingHtml(rating) +
      '</div>' +
      '<div class="opt-profile-sub">' +
      V.esc(rank) +
      ' · максимальный рейтинг ' +
      V.esc(maxRating || '—') +
      '</div>' +
      '<div class="opt-profile-stats">' +
      '<span><b>' + V.esc(solved) + '</b> решено</span>' +
      '<span><b>' + V.esc(accuracy) + '</b> точность</span>' +
      '<span><b>' + V.esc(recent) + '</b> за 30 дней</span>' +
      '</div>' +
      '</div>';
  }

  /* ---------------------------------------------------------------- */
  /* Sliders                                                          */
  /* ---------------------------------------------------------------- */

  function fmtDelta(value) {
    const n = Number(value) || 0;
    if (n > 0) return '+' + n;
    if (n < 0) return '−' + Math.abs(n);
    return '0';
  }

  function updateRangeUi() {
    let min = Number(growthMin.value) || 0;
    let max = Number(growthMax.value) || 0;
    if (max < min + 150) {
      max = min + 150;
      if (max > Number(growthMax.max)) {
        max = Number(growthMax.max);
        min = max - 150;
        growthMin.value = String(min);
      }
      growthMax.value = String(max);
    }
    growthMinOut.textContent = fmtDelta(min) + ' от рейтинга';
    growthMaxOut.textContent = fmtDelta(max) + ' от рейтинга';
    minSolvedOut.textContent = minSolved.value + ' решений';

    const rating = (state && state.profile && Number(state.profile.rating)) || 0;
    const base = rating || 800;
    const absMin = Math.max(800, base + min);
    const absMax = Math.max(absMin + 150, base + max);
    windowPreview.innerHTML =
      (rating
        ? 'При рейтинге <b>' + rating + '</b> Coach будет искать задачи с рейтингом <b>' +
          absMin + '–' + absMax + '</b>.'
        : 'Рейтинг ещё не известен. Для нового аккаунта Coach начнёт с диапазона <b>' +
          absMin + '–' + absMax + '</b> и обновит его после первых посылок.');
  }

  /* ---------------------------------------------------------------- */
  /* Tags                                                             */
  /* ---------------------------------------------------------------- */

  function collectTags() {
    const set = new Set(C.ALL_TAGS);
    const stats = (state && state.analysis && state.analysis.tagStats) || {};
    for (const tag of Object.keys(stats)) set.add(tag);
    const settings = (state && state.settings) || C.DEFAULT_SETTINGS;
    for (const tag of settings.focusTags || []) set.add(tag);
    for (const tag of settings.excludeTags || []) set.add(tag);
    allTags = Array.from(set).sort((a, b) =>
      C.translateTag(a).localeCompare(C.translateTag(b), 'ru')
    );
  }

  function updateTagCount() {
    let focus = 0;
    let excluded = 0;
    for (const mode of tagModes.values()) {
      if (mode === 'focus') focus += 1;
      else if (mode === 'exclude') excluded += 1;
    }
    tagCount.textContent = focus + ' в фокусе · ' + excluded + ' исключено';
  }

  function renderTags() {
    const query = tagSearch.value.trim().toLowerCase();
    const fragment = document.createDocumentFragment();
    let visible = 0;
    for (const tag of allTags) {
      const label = C.translateTag(tag);
      if (
        query &&
        !tag.toLowerCase().includes(query) &&
        !label.toLowerCase().includes(query)
      ) {
        continue;
      }
      const mode = tagModes.get(tag);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'opt-tag';
      btn.dataset.tag = tag;
      btn.title = tag;
      btn.textContent = label;
      if (mode === 'focus') btn.classList.add('is-focus');
      if (mode === 'exclude') btn.classList.add('is-excluded');
      fragment.appendChild(btn);
      visible += 1;
    }
    tagGrid.innerHTML = '';
    if (!visible) {
      const empty = document.createElement('div');
      empty.className = 'opt-tags-empty';
      empty.textContent = 'Ничего не найдено';
      tagGrid.appendChild(empty);
    } else {
      tagGrid.appendChild(fragment);
    }
    updateTagCount();
  }

  function toggleTag(tag) {
    const mode = tagModes.get(tag);
    if (!mode) tagModes.set(tag, 'focus');
    else if (mode === 'focus') tagModes.set(tag, 'exclude');
    else tagModes.delete(tag);
    renderTags();
  }

  /* ---------------------------------------------------------------- */
  /* Hydration                                                        */
  /* ---------------------------------------------------------------- */

  function hydrate() {
    if (!state) {
      state = { settings: Object.assign({}, C.DEFAULT_SETTINGS) };
    }
    const settings = C.normalizeSettings(state.settings);
    tagModes = new Map();
    for (const tag of settings.focusTags) tagModes.set(tag, 'focus');
    for (const tag of settings.excludeTags) tagModes.set(tag, 'exclude');

    handleInput.value = state.handle || '';
    growthMin.value = String(settings.growthMin);
    growthMax.value = String(settings.growthMax);
    minSolved.value = String(settings.minSolvedCount);
    onlyFocus.checked = !!settings.onlyFocus;
    notifications.checked = !!settings.notifications;
    showPanel.checked = !!settings.showPanel;

    collectTags();
    renderTags();
    renderProfile();
    updateRangeUi();
  }

  /* ---------------------------------------------------------------- */
  /* Actions                                                          */
  /* ---------------------------------------------------------------- */

  handleForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const handle = handleInput.value.trim();
    handleError.hidden = true;
    if (!handle) {
      handleError.textContent = 'Введи хэндл Codeforces.';
      handleError.hidden = false;
      return;
    }
    setBusy(true);
    setStatus('Проверяем хэндл…');
    const response = await send({ type: 'setHandle', handle: handle });
    setBusy(false);
    if (response && response.ok) {
      state = response.state || state;
      handleInput.value = (state && state.handle) || handle;
      renderProfile();
      updateRangeUi();
      setStatus('Хэндл сохранён', 'ok');
      toast('Аккаунт подключён. Считаем рекомендации…');
    } else {
      const message = (response && response.error) || 'Не удалось проверить хэндл.';
      handleError.textContent = message;
      handleError.hidden = false;
      setStatus('Не удалось сохранить', 'error');
    }
  });

  tagGrid.addEventListener('click', (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const btn = target.closest('.opt-tag');
    if (!btn || !btn.dataset.tag) return;
    toggleTag(btn.dataset.tag);
  });

  tagSearch.addEventListener('input', renderTags);

  growthMin.addEventListener('input', updateRangeUi);
  growthMax.addEventListener('input', updateRangeUi);
  minSolved.addEventListener('input', updateRangeUi);

  saveBtn.addEventListener('click', async () => {
    if (busy) return;
    const focusTags = [];
    const excludeTags = [];
    for (const [tag, mode] of tagModes.entries()) {
      if (mode === 'focus') focusTags.push(tag);
      else if (mode === 'exclude') excludeTags.push(tag);
    }
    const settings = {
      growthMin: Number(growthMin.value),
      growthMax: Number(growthMax.value),
      minSolvedCount: Number(minSolved.value),
      focusTags,
      excludeTags,
      onlyFocus: onlyFocus.checked,
      notifications: notifications.checked,
      showPanel: showPanel.checked,
    };
    setBusy(true);
    setStatus('Сохраняем…');
    const response = await send({ type: 'saveSettings', settings });
    setBusy(false);
    if (response && response.ok) {
      if (response.state) state = response.state;
      hydrate();
      setStatus('Настройки сохранены', 'ok');
    } else {
      setStatus('Не удалось сохранить настройки', 'error');
      toast((response && response.error) || 'Ошибка сохранения.');
    }
  });

  resetBtn.addEventListener('click', async () => {
    if (busy) return;
    if (!window.confirm('Удалить все локальные данные, историю и настройки?')) return;
    setBusy(true);
    const response = await send({ type: 'reset' });
    setBusy(false);
    if (response && response.ok) {
      state = response.state;
      hydrate();
      setStatus('Данные удалены', 'ok');
    } else {
      setStatus('Не удалось удалить данные', 'error');
      toast((response && response.error) || 'Ошибка.');
    }
  });

  (async function init() {
    const response = await send({ type: 'getState' });
    if (response && response.state) state = response.state;
    else if (response && response.error) toast(response.error);
    hydrate();
  })();
})();
