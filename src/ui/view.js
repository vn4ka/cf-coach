/*
 * Shared renderer for the popup and the in-page panel.
 * Everything is plain HTML + data-action attributes; both surfaces bind to it.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CFCoachView = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const C = root.CFCoach;
  if (!C) throw new Error('CFCoach core must be loaded before CFCoachView');

  const ICONS = {
    chart:
      '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    settings:
      '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.4"/><circle cx="7" cy="17" r="2.4"/>',
    refresh:
      '<path d="M20 11a8 8 0 1 0-1.6 5.4"/><path d="M20 5v6h-6"/>',
    target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
    trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    users:
      '<circle cx="9" cy="9" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M16 6.5a3 3 0 0 1 0 5.8M17.5 14.2A5.5 5.5 0 0 1 21 19"/>',
    retry:
      '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
    star:
      '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z"/>',
    lock:
      '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    check: '<path d="M4.5 12.5l5 5 10-11"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4L10 14"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    chevron: '<path d="M9 5l7 7-7 7"/>',
    spark: '<path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.5 2.5M16.5 16.5L19 19M19 5l-2.5 2.5M7.5 16.5L5 19"/>',
    alert: '<path d="M12 3l9 16H3L12 3z"/><path d="M12 9v5M12 17.2v.1"/>',
    code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16"/>',
    arrow: '<path d="M5 12h14M14 7l5 5-5 5"/>',
  };

  function icon(name, cls) {
    const body = ICONS[name] || ICONS.target;
    return (
      '<svg class="cfc-ico' +
      (cls ? ' ' + cls : '') +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      body +
      '</svg>'
    );
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function plural(count, one, few, many) {
    const n = Math.abs(Number(count) || 0) % 100;
    const n1 = n % 10;
    if (n > 10 && n < 20) return many;
    if (n1 === 1) return one;
    if (n1 >= 2 && n1 <= 4) return few;
    return many;
  }

  function avatarInitial(handle) {
    const text = String(handle || '').replace(/^[^a-z0-9]+/i, '');
    return (text || String(handle || '')).slice(0, 1).toUpperCase() || '?';
  }

  function safeUrl(url) {
    const s = String(url == null ? '' : url);
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function profileUrl(handle) {
    return 'https://codeforces.com/profile/' + encodeURIComponent(String(handle || ''));
  }

  function ratingHtml(rating, extraClass) {
    const color = C.ratingColor(rating);
    const text = Number(rating) || rating === 0 ? String(rating) : '—';
    return (
      '<span class="cfc-rating' +
      (extraClass ? ' ' + extraClass : '') +
      '" style="--rank-color:' +
      color +
      '">' +
      esc(text) +
      '</span>'
    );
  }

  function tagChips(tags, limit) {
    const list = Array.isArray(tags) ? tags : [];
    const shown = list.slice(0, limit || 4);
    let html = shown
      .map(
        (tag) =>
          '<span class="cfc-tag" title="' +
          esc(tag) +
          '">' +
          esc(C.translateTag(tag)) +
          '</span>'
      )
      .join('');
    if (list.length > shown.length) {
      html += '<span class="cfc-tag cfc-tag--more">+' + (list.length - shown.length) + '</span>';
    }
    return html;
  }

  function reasonIcon(kind) {
    if (kind === 'rating') return icon('trend');
    if (kind === 'social') return icon('users');
    if (kind === 'retry') return icon('retry');
    if (kind === 'focus') return icon('star');
    return icon('target');
  }

  function renderBrand() {
    return (
      '<div class="cfc-brand">' +
      '<div class="cfc-brand-mark">' +
      icon('chart') +
      '</div>' +
      '<div class="cfc-brand-text"><b>CF Skill Coach</b><span>тренируй слабые места</span></div>' +
      '</div>'
    );
  }

  function renderOnboarding(state, ui) {
    return (
      '<div class="cfc-onboard">' +
      '<div class="cfc-onboard-glow"></div>' +
      '<div class="cfc-onboard-icon">' +
      icon('chart') +
      '</div>' +
      '<h2>Прокачивай скилл осознанно</h2>' +
      '<p class="cfc-muted">Введи хэндл Codeforces. Coach разберёт посылки, найдёт слабые темы и предложит задачу, которая двигает навык, а не просто добивает счётчик.</p>' +
      '<form class="cfc-handle-form" data-cfc-form="handle">' +
      '<input class="cfc-input" name="handle" type="text" placeholder="например, tourist" autocomplete="off" spellcheck="false" maxlength="64" value="' +
      esc((ui && ui.draftHandle) || '') +
      '" aria-label="Хэндл Codeforces">' +
      '<button class="cfc-btn cfc-btn-primary" type="submit">Начать</button>' +
      '</form>' +
      (ui && ui.handleError
        ? '<div class="cfc-form-error">' + icon('alert') + '<span>' + esc(ui.handleError) + '</span></div>'
        : '') +
      '<div class="cfc-privacy">' +
      icon('lock') +
      '<span>Пароль не нужен. Используется официальный API Codeforces и публичная статистика.</span>' +
      '</div>' +
      '<div class="cfc-onboard-points">' +
      '<div>' + icon('target') + '<span>Слабые темы по тегам</span></div>' +
      '<div>' + icon('trend') + '<span>Задачи в зоне роста</span></div>' +
      '<div>' + icon('check') + '<span>Автопроверка вердикта</span></div>' +
      '</div>' +
      '</div>'
    );
  }

  function renderLoading(state) {
    const message = (state.loading && state.loading.message) || 'Загружаем данные…';
    return (
      '<div class="cfc-loading">' +
      '<div class="cfc-spinner" aria-hidden="true"></div>' +
      '<div class="cfc-loading-title">' + esc(message) + '</div>' +
      '<p class="cfc-muted">Первый запуск может занять до 10 секунд: Codeforces API ограничивает частоту запросов. Дальше данные берутся из кэша.</p>' +
      '<div class="cfc-skeleton">' +
      '<div class="cfc-skeleton-line cfc-skeleton-line--short"></div>' +
      '<div class="cfc-skeleton-line"></div>' +
      '<div class="cfc-skeleton-line"></div>' +
      '<div class="cfc-skeleton-card"></div>' +
      '</div>' +
      '</div>'
    );
  }

  function renderErrorState(state) {
    const message = (state.error && state.error.message) || 'Не удалось загрузить данные.';
    return (
      '<div class="cfc-error-card">' +
      '<div class="cfc-error-icon">' + icon('alert') + '</div>' +
      '<h3>Что-то пошло не так</h3>' +
      '<p>' + esc(message) + '</p>' +
      '<button class="cfc-btn cfc-btn-primary" data-cfc-action="refresh">Повторить</button>' +
      '<button class="cfc-btn cfc-btn-ghost" data-cfc-action="options">Настройки</button>' +
      '</div>'
    );
  }

  function renderProfile(state, now) {
    const profile = state.profile || {};
    const analysis = state.analysis || {};
    const handle = state.handle || profile.handle || '';
    const avatar = safeUrl(profile.titlePhoto || profile.avatar);
    const rating = Number(profile.rating) || analysis.rating || 0;
    const maxRating = Number(profile.maxRating) || analysis.maxRating || 0;
    const rank = C.rankLabel(profile.rank, rating);
    const solved = analysis.solvedCount != null ? analysis.solvedCount : '—';
    const accuracy = analysis.attemptedCount
      ? Math.round((analysis.solveRate || 0) * 100) + '%'
      : '—';
    const recent = analysis.solvedLast30 != null ? analysis.solvedLast30 : '—';

    return (
      '<div class="cfc-profile">' +
      '<span class="cfc-avatar-wrap">' +
      '<span class="cfc-avatar-initial">' + esc(avatarInitial(handle)) + '</span>' +
      (avatar
        ? '<img class="cfc-avatar" src="' + esc(avatar) + '" alt="" referrerpolicy="no-referrer" loading="lazy">'
        : '') +
      '</span>' +
      '<div class="cfc-profile-main">' +
      '<div class="cfc-profile-top">' +
      '<a class="cfc-handle" href="' + esc(profileUrl(handle)) + '" target="_blank" rel="noopener noreferrer">' + esc(handle) + '</a>' +
      ratingHtml(rating) +
      '</div>' +
      '<div class="cfc-profile-sub">' + esc(rank) + ' · макс. ' + esc(maxRating || '—') + '</div>' +
      '</div>' +
      '<button class="cfc-icon-btn" data-cfc-action="refresh" title="Обновить данные" aria-label="Обновить данные">' +
      icon('refresh') +
      '</button>' +
      '</div>' +
      '<div class="cfc-stats">' +
      '<span><b>' + esc(solved) + '</b> решено</span>' +
      '<span><b>' + esc(accuracy) + '</b> точность</span>' +
      '<span><b>' + esc(recent) + '</b> за 30 дней</span>' +
      '<span class="cfc-stats-time">' + icon('clock') + esc(C.timeAgo(state.lastSyncAt, now)) + '</span>' +
      '</div>'
    );
  }

  function verdictDetail(v) {
    if (!v) return '';
    if (v.verdict === 'OK') return 'решение зачтено';
    if (v.passedTestCount > 0) return 'тест ' + (v.passedTestCount + 1);
    if (v.verdict === 'COMPILATION_ERROR') return 'компиляция';
    return 'посылка #' + v.id;
  }

  function renderVerdicts(task, now) {
    const verdicts = (task.verdicts || []).slice(-3).reverse();
    if (!verdicts.length) {
      return (
        '<div class="cfc-empty-verdicts">' +
        '<div class="cfc-pulse-dot"></div>' +
        '<span>Ждём первую посылку по этой задаче. Вердикт подтянется автоматически.</span>' +
        '</div>'
      );
    }
    return (
      '<div class="cfc-verdicts">' +
      verdicts
        .map((v) => {
          const tone = C.verdictTone(v.verdict);
          return (
            '<div class="cfc-verdict cfc-verdict--' + tone + '">' +
            '<span class="cfc-verdict-dot"></span>' +
            '<span class="cfc-verdict-name">' + esc(C.translateVerdict(v.verdict)) + '</span>' +
            '<span class="cfc-verdict-meta">' + esc(verdictDetail(v)) + ' · ' + esc(C.timeAgo((v.timeSeconds || 0) * 1000, now)) + '</span>' +
            '</div>'
          );
        })
        .join('') +
      '</div>'
    );
  }

  function renderActiveTask(task, state, busy, now) {
    const p = task.problem || {};
    const solved = task.status === 'solved';
    if (solved) {
      return (
        '<section class="cfc-card cfc-solved">' +
        '<div class="cfc-solved-icon">' + icon('check') + '</div>' +
        '<div class="cfc-solved-body">' +
        '<div class="cfc-solved-title">Задача решена!</div>' +
        '<a class="cfc-solved-name" href="' + esc(task.url || C.problemUrl(p)) + '" target="_blank" rel="noopener noreferrer">' + esc(C.problemTitle(p)) + '</a>' +
        '<div class="cfc-solved-meta">' + ratingHtml(p.rating) + '<span>OK · ' + esc(C.timeAgo(task.solvedAt || now, now)) + '</span></div>' +
        '</div>' +
        '<button class="cfc-btn cfc-btn-primary cfc-btn-next" data-cfc-action="next" title="Следующая рекомендация">' + icon('arrow') + '</button>' +
        '</section>'
      );
    }

    const attempts = (task.verdicts || []).filter((v) => v.verdict !== 'OK').length;
    return (
      '<section class="cfc-card cfc-active">' +
      '<div class="cfc-eyebrow"><span class="cfc-live-dot"></span>В работе' +
      (attempts ? ' · ' + attempts + ' ' + plural(attempts, 'попытка', 'попытки', 'попыток') : '') +
      ratingHtml(p.rating) +
      '</div>' +
      '<a class="cfc-problem-name" href="' + esc(task.url || C.problemUrl(p)) + '" target="_blank" rel="noopener noreferrer">' + esc(C.problemTitle(p)) + '</a>' +
      '<div class="cfc-tags">' + tagChips(p.tags, 4) + '</div>' +
      renderVerdicts(task, now) +
      '<div class="cfc-autocheck">' + icon('refresh') + '<span>Автопроверка раз в минуту, пока браузер открыт</span></div>' +
      '<div class="cfc-actions">' +
      '<button class="cfc-btn cfc-btn-primary" data-cfc-action="check"' + (busy.check ? ' disabled' : '') + '>' +
      (busy.check ? '<span class="cfc-spinner cfc-spinner--sm"></span>' : icon('check')) +
      (busy.check ? 'Проверяем…' : 'Проверить вердикт') +
      '</button>' +
      '<a class="cfc-btn cfc-btn-ghost" href="' + esc(task.url || C.problemUrl(p)) + '" target="_blank" rel="noopener noreferrer">Открыть</a>' +
      '<button class="cfc-btn cfc-btn-danger-ghost" data-cfc-action="cancel">Убрать</button>' +
      '</div>' +
      '</section>'
    );
  }

  function renderRecommendation(rec, state, opts, heading) {
    if (!rec) return '';
    const p = rec.problem || {};
    const reasons = (rec.reasons || []).slice(0, opts.reasonLimit || 3);
    const busy = opts.busy || {};
    return (
      '<section class="cfc-card cfc-rec">' +
      '<div class="cfc-eyebrow"><span class="cfc-eyebrow-ico">' + icon('spark') + '</span>' + esc(heading || 'Рекомендация') + ratingHtml(p.rating) + '</div>' +
      '<a class="cfc-problem-name" href="' + esc(rec.url || C.problemUrl(p)) + '" target="_blank" rel="noopener noreferrer">' + esc(C.problemTitle(p)) + '</a>' +
      '<div class="cfc-problem-meta">#' + esc(String(p.contestId || '') + (p.index || '')) + ' · ' + esc(C.formatCount(p.solvedCount || 0)) + ' решений</div>' +
      '<div class="cfc-tags">' + tagChips(p.tags, 4) + '</div>' +
      '<ul class="cfc-reasons">' +
      reasons
        .map(
          (r) =>
            '<li><span class="cfc-reason-ico">' + reasonIcon(r.kind) + '</span><span>' + esc(r.text) + '</span></li>'
        )
        .join('') +
      '</ul>' +
      '<div class="cfc-actions">' +
      '<button class="cfc-btn cfc-btn-primary" data-cfc-action="accept"' + (busy.accept ? ' disabled' : '') + '>' +
      icon('target') + 'Решаю' +
      '</button>' +
      '<button class="cfc-btn" data-cfc-action="rotate"' + (busy.rotate ? ' disabled' : '') + '>' + icon('refresh') + 'Другая</button>' +
      '<a class="cfc-btn cfc-btn-ghost" href="' + esc(rec.url || C.problemUrl(p)) + '" target="_blank" rel="noopener noreferrer">' + icon('external') + 'Открыть</a>' +
      '</div>' +
      '</section>'
    );
  }

  function renderWeakTags(state, limit) {
    const weak = (state.analysis && state.analysis.weakTags) || [];
    if (!weak.length) return '';
    return (
      '<section class="cfc-weak">' +
      '<div class="cfc-section-title">' + icon('target') + 'Слабые темы</div>' +
      weak
        .slice(0, limit || 3)
        .map((st) => {
          const pct = Math.round((st.weakness || 0) * 100);
          const meta = st.solved
            ? 'решено ' + st.solved + ' · макс. ' + (st.maxSolvedRating || '—')
            : st.attempted
              ? st.attempted + ' ' + plural(st.attempted, 'попытка', 'попытки', 'попыток') + ' · 0 решено'
              : 'не решал';
          return (
            '<div class="cfc-weak-row">' +
            '<div class="cfc-weak-head"><span>' + esc(st.label) + '</span><span class="cfc-weak-meta">' + esc(meta) + '</span></div>' +
            '<div class="cfc-bar"><i style="width:' + Math.max(6, Math.min(100, pct)) + '%"></i></div>' +
            '</div>'
          );
        })
        .join('') +
      '</section>'
    );
  }

  function renderEmptyRecommendation(state, opts) {
    if (state.loading || !state.analysis) {
      const message = (state.loading && state.loading.message) || 'Считаем рекомендации…';
      return (
        '<div class="cfc-inline-loading"><div class="cfc-spinner cfc-spinner--sm"></div><span>' + esc(message) + '</span></div>'
      );
    }
    return (
      '<div class="cfc-empty">' +
      '<div class="cfc-empty-icon">' + icon('target') + '</div>' +
      '<h3>Пока нет подходящей задачи</h3>' +
      '<p>Попробуй ослабить фильтры: расширить зону сложности или убрать ограничение по популярности.</p>' +
      '<button class="cfc-btn cfc-btn-primary" data-cfc-action="options">Открыть настройки</button>' +
      '</div>'
    );
  }

  function renderFooter(state, busy, now) {
    return (
      '<footer class="cfc-footer">' +
      '<div class="cfc-footer-status">' +
      (state.loading
        ? '<span class="cfc-mini-spinner"></span><span>' + esc(state.loading.message || 'Обновляем…') + '</span>'
        : '<span>Обновлено ' + esc(C.timeAgo(state.lastSyncAt, now)) + '</span>') +
      '</div>' +
      '<div class="cfc-footer-actions">' +
      '<button class="cfc-icon-text" data-cfc-action="refresh"' + (busy.refresh ? ' disabled' : '') + '>' + icon('refresh') + 'Обновить</button>' +
      '<button class="cfc-icon-text" data-cfc-action="options">' + icon('settings') + 'Настройки</button>' +
      '</div>' +
      '<div class="cfc-footer-note">Официальный API Codeforces · пароль не нужен</div>' +
      '</footer>'
    );
  }

  function renderMain(state, opts) {
    const now = opts.now || Date.now();
    const busy = opts.busy || {};
    const active = state.activeTask;
    const recs = Array.isArray(state.recommendations) ? state.recommendations : [];
    const index = Number(state.recommendationIndex) || 0;
    const rec = recs[index] || recs[0] || null;
    let body = '';

    if (active && active.status !== 'solved') {
      body += renderActiveTask(active, state, busy, now);
    } else if (active && active.status === 'solved') {
      body += renderActiveTask(active, state, busy, now);
      body += rec
        ? renderRecommendation(rec, state, opts, 'Следующая рекомендация')
        : renderEmptyRecommendation(state, opts);
    } else {
      body += rec
        ? renderRecommendation(rec, state, opts, 'Рекомендация')
        : renderEmptyRecommendation(state, opts);
    }

    const weakLimit = opts.context === 'popup' ? 5 : 3;
    return (
      '<div class="cfc-main">' +
      (state.loading ? '<div class="cfc-progress"><i></i></div>' : '') +
      renderProfile(state, now) +
      (state.error
        ? '<div class="cfc-alert">' + icon('alert') + '<span>' + esc(state.error.message || 'Ошибка обновления.') + '</span><button class="cfc-alert-retry" data-cfc-action="refresh">Повторить</button></div>'
        : '') +
      body +
      renderWeakTags(state, weakLimit) +
      renderFooter(state, busy, now) +
      '</div>'
    );
  }

  function render(state, opts) {
    const options = opts || {};
    const ui = options.ui || {};
    if (!state) {
      return renderLoading({ loading: { message: 'Загружаем…' } });
    }
    if (!state.handle) return renderOnboarding(state, ui);
    if (!state.profile && !state.error) return renderLoading(state);
    if (!state.profile && state.error) return renderErrorState(state);
    return renderMain(state, options);
  }

  function actionFromEvent(event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return null;
    const el = target.closest('[data-cfc-action]');
    if (!el) return null;
    return { action: el.getAttribute('data-cfc-action'), el };
  }

  /**
   * Bind delegated events once per root.
   * handlers: { refresh, accept, rotate, check, cancel, next, options, retry, handle }
   */
  function bind(root, handlers) {
    const h = handlers || {};
    root.addEventListener('click', function (event) {
      const hit = actionFromEvent(event);
      if (!hit) return;
      const fn = h[hit.action];
      if (!fn) return;
      event.preventDefault();
      event.stopPropagation();
      fn(hit);
    });
    root.addEventListener('submit', function (event) {
      const form = event.target && event.target.closest
        ? event.target.closest('[data-cfc-form="handle"]')
        : null;
      if (!form) return;
      event.preventDefault();
      const input = form.querySelector('input[name="handle"]');
      if (h.handle) h.handle(input ? input.value : '');
    });
  }

  return {
    icon,
    esc,
    safeUrl,
    render,
    bind,
    renderBrand,
    ratingHtml,
    tagChips,
    profileUrl,
  };
});
