/*
 * CF Skill Coach — core recommendation engine.
 *
 * Pure functions, no browser APIs. Runs both in the extension (content script,
 * service worker, popup) and in Node for tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CFCoach = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DAY_MS = 86400000;
  const DAY_SEC = 86400;
  const RECENT_ATTEMPT_COOLDOWN_DAYS = 14;

  const DEFAULT_SETTINGS = {
    growthMin: -100,
    growthMax: 250,
    minSolvedCount: 200,
    focusTags: [],
    excludeTags: [],
    onlyFocus: false,
    notifications: true,
    showPanel: true,
  };

  /**
   * Tags used by Codeforces. Kept here so the options page can render a full
   * list even before the problemset catalog is downloaded.
   */
  const ALL_TAGS = [
    '2-sat',
    'binary search',
    'bitmasks',
    'brute force',
    'chinese remainder theorem',
    'combinatorics',
    'communication',
    'constructive algorithms',
    'data structures',
    'dfs and similar',
    'divide and conquer',
    'dp',
    'dsu',
    'expression parsing',
    'fft',
    'flows',
    'games',
    'geometry',
    'graph matchings',
    'graphs',
    'greedy',
    'hashing',
    'implementation',
    'interactive',
    'math',
    'matrices',
    'meet-in-the-middle',
    'number theory',
    'probabilities',
    'schedules',
    'shortest paths',
    'sortings',
    'sqrt decomposition',
    'string suffix structures',
    'strings',
    'ternary search',
    'trees',
    'two pointers',
  ];

  const TAG_LABELS = {
    '2-sat': '2-SAT',
    'binary search': 'Бинарный поиск',
    bitmasks: 'Битмаски',
    'brute force': 'Перебор',
    'chinese remainder theorem': 'Китайская теорема об остатках',
    combinatorics: 'Комбинаторика',
    communication: 'Коммуникация',
    'constructive algorithms': 'Конструктив',
    'data structures': 'Структуры данных',
    'dfs and similar': 'DFS и обходы',
    'divide and conquer': 'Разделяй и властвуй',
    dp: 'Динамическое программирование',
    dsu: 'СНМ (DSU)',
    'expression parsing': 'Разбор выражений',
    fft: 'FFT',
    flows: 'Потоки',
    games: 'Игры',
    geometry: 'Геометрия',
    'graph matchings': 'Паросочетания',
    graphs: 'Графы',
    greedy: 'Жадные алгоритмы',
    hashing: 'Хеширование',
    implementation: 'Реализация',
    interactive: 'Интерактивные задачи',
    math: 'Математика',
    matrices: 'Матрицы',
    'meet-in-the-middle': 'Meet-in-the-middle',
    'number theory': 'Теория чисел',
    probabilities: 'Вероятности',
    probabilistic: 'Вероятности',
    schedules: 'Расписания',
    'shortest paths': 'Кратчайшие пути',
    sortings: 'Сортировки',
    'sqrt decomposition': 'Корневая декомпозиция',
    'string suffix structures': 'Суффиксные структуры',
    strings: 'Строки',
    'ternary search': 'Тернарный поиск',
    trees: 'Деревья',
    'two pointers': 'Два указателя',
  };

  const RANK_LABELS = {
    newbie: 'Новичок',
    pupil: 'Ученик',
    specialist: 'Специалист',
    expert: 'Эксперт',
    'candidate master': 'Кандидат в мастера',
    master: 'Мастер',
    'international master': 'Международный мастер',
    grandmaster: 'Гроссмейстер',
    'international grandmaster': 'Международный гроссмейстер',
    'legendary grandmaster': 'Легендарный гроссмейстер',
  };

  const VERDICT_LABELS = {
    OK: 'Принято',
    WRONG_ANSWER: 'Неправильный ответ',
    TIME_LIMIT_EXCEEDED: 'Превышено время',
    MEMORY_LIMIT_EXCEEDED: 'Превышена память',
    RUNTIME_ERROR: 'Ошибка выполнения',
    COMPILATION_ERROR: 'Ошибка компиляции',
    IDLENESS_LIMIT_EXCEEDED: 'Простой',
    SECURITY_VIOLATED: 'Нарушение безопасности',
    CRASHED: 'Крах',
    CHALLENGED: 'Оспорено',
    SKIPPED: 'Пропущено',
    TESTING: 'Тестируется',
    REJECTED: 'Отклонено',
    PARTIAL: 'Частично',
    FAILED: 'Провал',
    UNKNOWN: 'Неизвестно',
  };

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function round(value, digits) {
    const p = Math.pow(10, digits || 0);
    return Math.round(value * p) / p;
  }

  function clampInt(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(clamp(n, min, max));
  }

  function uniqStrings(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const out = [];
    for (const item of value) {
      const s = String(item == null ? '' : item).trim();
      if (!s || s.length > 64 || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
    return out;
  }

  function normalizeHandle(handle) {
    return String(handle == null ? '' : handle).trim().replace(/^@+/, '').slice(0, 64);
  }

  function normalizeSettings(raw) {
    const s = Object.assign({}, DEFAULT_SETTINGS, raw || {});
    const out = {
      growthMin: clampInt(s.growthMin, -400, 300, DEFAULT_SETTINGS.growthMin),
      growthMax: clampInt(s.growthMax, 50, 700, DEFAULT_SETTINGS.growthMax),
      minSolvedCount: clampInt(s.minSolvedCount, 0, 5000, DEFAULT_SETTINGS.minSolvedCount),
      focusTags: uniqStrings(s.focusTags),
      excludeTags: uniqStrings(s.excludeTags),
      onlyFocus: !!s.onlyFocus,
      notifications: s.notifications !== false && s.notifications !== 0,
      showPanel: s.showPanel !== false && s.showPanel !== 0,
    };
    if (out.growthMax < out.growthMin + 150) out.growthMax = out.growthMin + 150;
    const excluded = new Set(out.excludeTags);
    out.focusTags = out.focusTags.filter((t) => !excluded.has(t));
    return out;
  }

  function normalizeProblem(raw) {
    if (!raw) return null;
    const contestId = Number(raw.contestId);
    const index = raw.index == null ? '' : String(raw.index);
    if (!Number.isFinite(contestId) || contestId <= 0 || !index) return null;
    const rating = Number(raw.rating);
    return {
      contestId,
      index,
      name: String(raw.name == null ? '' : raw.name),
      rating: Number.isFinite(rating) && rating > 0 ? rating : null,
      tags: Array.isArray(raw.tags)
        ? raw.tags.filter((t) => typeof t === 'string' && t !== '*special')
        : [],
      solvedCount: Number(raw.solvedCount) || 0,
    };
  }

  function problemKey(problem) {
    if (!problem) return '';
    const contestId = Number(problem.contestId);
    const index = problem.index == null ? '' : String(problem.index);
    if (!Number.isFinite(contestId) || !index) return '';
    return contestId + '-' + index;
  }

  function problemUrl(problem) {
    if (!problem) return 'https://codeforces.com/problemset';
    return (
      'https://codeforces.com/problemset/problem/' +
      encodeURIComponent(String(problem.contestId)) +
      '/' +
      encodeURIComponent(String(problem.index))
    );
  }

  function problemTitle(problem) {
    if (!problem) return '';
    return problem.index + '. ' + (problem.name || '');
  }

  function parseProblemUrl(url) {
    try {
      const u = new URL(String(url));
      if (!/(^|\.)codeforces\.com$/i.test(u.hostname)) return null;
      const m =
        u.pathname.match(/^\/problemset\/problem\/(\d+)\/([^/?#]+)/) ||
        u.pathname.match(/^\/(?:contest|gym)\/(\d+)\/problem\/([^/?#]+)/);
      if (!m) return null;
      return { contestId: Number(m[1]), index: decodeURIComponent(m[2]) };
    } catch (e) {
      return null;
    }
  }

  function isProblemsetPage(url) {
    try {
      const u = new URL(String(url));
      return /^\/problemset\/?$/.test(u.pathname);
    } catch (e) {
      return false;
    }
  }

  function translateTag(tag) {
    return TAG_LABELS[tag] || String(tag || '').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function translateVerdict(verdict) {
    return VERDICT_LABELS[verdict] || String(verdict || 'Неизвестно');
  }

  function verdictTone(verdict) {
    if (verdict === 'OK') return 'ok';
    if (verdict === 'TESTING') return 'testing';
    if (verdict === 'COMPILATION_ERROR' || verdict === 'SKIPPED') return 'muted';
    return 'bad';
  }

  function rankLabel(rank, rating) {
    const key = String(rank || '').toLowerCase();
    if (RANK_LABELS[key]) return RANK_LABELS[key];
    const r = Number(rating) || 0;
    if (r >= 3000) return RANK_LABELS['legendary grandmaster'];
    if (r >= 2600) return RANK_LABELS['international grandmaster'];
    if (r >= 2400) return RANK_LABELS.grandmaster;
    if (r >= 2300) return RANK_LABELS['international master'];
    if (r >= 2100) return RANK_LABELS.master;
    if (r >= 1900) return RANK_LABELS['candidate master'];
    if (r >= 1600) return RANK_LABELS.expert;
    if (r >= 1400) return RANK_LABELS.specialist;
    if (r >= 1200) return RANK_LABELS.pupil;
    return RANK_LABELS.newbie;
  }

  function ratingColor(rating) {
    const r = Number(rating) || 0;
    if (r >= 3000) return '#ff2d2d';
    if (r >= 2400) return '#ff4d4d';
    if (r >= 2300) return '#ff9a2e';
    if (r >= 2100) return '#ffb020';
    if (r >= 1900) return '#c46bff';
    if (r >= 1600) return '#5c8dff';
    if (r >= 1400) return '#22c1b8';
    if (r >= 1200) return '#2fbf71';
    return '#8b96a8';
  }

  function formatCount(n) {
    const v = Math.round(Number(n) || 0);
    return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009');
  }

  function timeAgo(ts, now) {
    const t = Number(ts) || 0;
    if (!t) return '—';
    const current = Number(now) || Date.now();
    const ms = t > 1e12 ? t : t * 1000;
    const diff = Math.max(0, current - ms);
    if (diff < 45000) return 'только что';
    if (diff < 90 * 1000) return '1 мин назад';
    if (diff < 60 * 60 * 1000) return Math.round(diff / 60000) + ' мин назад';
    if (diff < 24 * 60 * 60 * 1000) return Math.round(diff / 3600000) + ' ч назад';
    if (diff < 30 * DAY_MS) return Math.round(diff / DAY_MS) + ' дн назад';
    const d = new Date(ms);
    const pad = (x) => String(x).padStart(2, '0');
    return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear();
  }

  function normalizeSubmission(raw) {
    if (!raw) return null;
    const problem = normalizeProblem(raw.problem);
    if (!problem) return null;
    return {
      id: Number(raw.id) || 0,
      creationTimeSeconds: Number(raw.creationTimeSeconds) || 0,
      verdict: String(raw.verdict || 'UNKNOWN'),
      programmingLanguage: String(raw.programmingLanguage || ''),
      passedTestCount: Number(raw.passedTestCount) || 0,
      timeConsumedMillis: Number(raw.timeConsumedMillis) || 0,
      memoryConsumedBytes: Number(raw.memoryConsumedBytes) || 0,
      problem,
    };
  }

  /** Compact submissions and sort newest first. */
  function compactSubmissions(rawSubmissions) {
    const out = [];
    const seen = new Set();
    for (const raw of rawSubmissions || []) {
      const s = normalizeSubmission(raw);
      if (!s || seen.has(s.id)) continue;
      seen.add(s.id);
      out.push(s);
    }
    out.sort((a, b) => b.id - a.id);
    return out;
  }

  /**
   * Merge the full problemset list with problemStatistics.
   * Returns a deduplicated, compact catalog (rated problems only).
   */
  function buildProblemCatalog(data) {
    const stats = new Map();
    for (const item of (data && data.problemStatistics) || []) {
      if (!item) continue;
      const key = problemKey(item);
      if (key) stats.set(key, Number(item.solvedCount) || 0);
    }
    const byKey = new Map();
    for (const raw of (data && data.problems) || []) {
      const p = normalizeProblem(raw);
      if (!p || !p.rating) continue;
      const key = problemKey(p);
      if (!key || byKey.has(key)) continue;
      p.solvedCount = stats.get(key) || 0;
      byKey.set(key, p);
    }
    return Array.from(byKey.values());
  }

  /**
   * Build a skill profile from submissions and the problem catalog.
   *
   * For every tag we estimate:
   *  - coverage gap: highest rated solved problem in the tag vs. current rating
   *  - volume gap: how many near-level problems were solved in the tag
   *  - accuracy: unique solved / unique attempted
   * and combine them into a 0..1 weakness score.
   */
  function analyze(options) {
    const opts = options || {};
    const info = opts.profile || opts.userInfo || {};
    const submissions = opts.submissions || [];
    const problems = opts.problems || [];
    const settings = normalizeSettings(opts.settings);
    const now = Number(opts.now) || Date.now();

    const rating = Number(info.rating) || 0;
    const level = rating || 800;

    const attempted = new Map();
    for (const s of submissions) {
      if (!s || !s.problem) continue;
      const key = problemKey(s.problem);
      if (!key) continue;
      let rec = attempted.get(key);
      if (!rec) {
        rec = {
          key,
          problem: s.problem,
          solved: false,
          solvedAt: 0,
          attempts: 0,
          lastAt: 0,
          lastVerdict: null,
        };
        attempted.set(key, rec);
      }
      rec.attempts += 1;
      const t = Number(s.creationTimeSeconds) || 0;
      if (t >= rec.lastAt) {
        rec.lastAt = t;
        rec.lastVerdict = s.verdict || null;
      }
      if (s.verdict === 'OK' && (!rec.solvedAt || t < rec.solvedAt)) {
        rec.solved = true;
        rec.solvedAt = t;
      }
    }

    const solvedProblems = [];
    for (const rec of attempted.values()) if (rec.solved) solvedProblems.push(rec);
    const solvedCount = solvedProblems.length;
    const attemptCount = attempted.size;
    const globalAccuracy = attemptCount ? solvedCount / attemptCount : 0;
    const prior = attemptCount >= 5 ? clamp(globalAccuracy, 0.15, 0.85) : 0.35;

    const tagStats = Object.create(null);
    function ensureTag(tag) {
      if (!tag) return null;
      let st = tagStats[tag];
      if (!st) {
        st = {
          tag,
          label: translateTag(tag),
          problemCount: 0,
          attempted: 0,
          solved: 0,
          maxSolvedRating: 0,
          nearSolved: 0,
          lastSolvedAt: 0,
          lastAttemptAt: 0,
          accuracy: prior,
          rawAccuracy: 0,
          seen: false,
          weakness: 0,
          coverageGap: 0,
          volumeGap: 0,
          accuracyGap: 0,
        };
        tagStats[tag] = st;
      }
      return st;
    }

    for (const tag of ALL_TAGS) ensureTag(tag);
    for (const p of problems) {
      for (const tag of p.tags || []) {
        const st = ensureTag(tag);
        if (st) st.problemCount += 1;
      }
    }

    for (const rec of attempted.values()) {
      const tags = rec.problem.tags || [];
      for (const tag of tags) {
        const st = ensureTag(tag);
        if (!st) continue;
        st.attempted += 1;
        st.lastAttemptAt = Math.max(st.lastAttemptAt, rec.lastAt);
        if (rec.solved) {
          st.solved += 1;
          const pr = Number(rec.problem.rating) || 0;
          st.maxSolvedRating = Math.max(st.maxSolvedRating, pr);
          if (pr >= level - 250) st.nearSolved += 1;
          st.lastSolvedAt = Math.max(st.lastSolvedAt, rec.solvedAt);
        }
      }
    }

    const weakTags = [];
    for (const st of Object.values(tagStats)) {
      st.seen = st.attempted > 0;
      st.rawAccuracy = st.attempted ? st.solved / st.attempted : 0;
      st.accuracy = (st.solved + prior * 4) / (st.attempted + 4);
      st.coverageGap = clamp((level + 100 - st.maxSolvedRating) / 600, 0, 1);
      st.volumeGap = clamp(1 - st.nearSolved / 5, 0, 1);
      st.accuracyGap = clamp((0.7 - st.accuracy) / 0.5, 0, 1);
      const unfamiliar = st.seen ? 0 : 1;
      st.weakness = clamp(
        0.42 * st.coverageGap + 0.28 * st.volumeGap + 0.25 * st.accuracyGap + 0.05 * unfamiliar,
        0,
        1
      );
      if (st.problemCount >= 5 && st.weakness >= 0.2) weakTags.push(st);
    }
    weakTags.sort(
      (a, b) =>
        b.weakness - a.weakness ||
        Number(b.seen) - Number(a.seen) ||
        b.problemCount - a.problemCount ||
        a.solved - b.solved
    );

    const solvedByRating = {};
    let maxSolvedRating = 0;
    let solvedLast30 = 0;
    for (const rec of solvedProblems) {
      const pr = Number(rec.problem.rating) || 0;
      if (pr) {
        maxSolvedRating = Math.max(maxSolvedRating, pr);
        const bucket = Math.min(3500, Math.max(800, Math.floor(pr / 100) * 100));
        solvedByRating[bucket] = (solvedByRating[bucket] || 0) + 1;
      }
      if (rec.solvedAt * 1000 >= now - 30 * DAY_MS) solvedLast30 += 1;
    }

    const strongTags = Object.values(tagStats)
      .filter((st) => st.seen && st.solved > 0 && st.problemCount >= 5)
      .sort((a, b) => a.weakness - b.weakness || b.solved - a.solved)
      .slice(0, 6);

    return {
      rating,
      level,
      maxRating: Number(info.maxRating) || rating,
      handle: String(info.handle || ''),
      solvedCount,
      attemptedCount: attemptCount,
      solveRate: attemptCount ? solvedCount / attemptCount : 0,
      solvedLast30,
      maxSolvedRating,
      solvedByRating,
      lastSubmissionAt: submissions.length
        ? submissions.reduce((m, s) => Math.max(m, s.creationTimeSeconds || 0), 0)
        : 0,
      tagStats,
      weakTags: weakTags.slice(0, 12),
      strongTags,
      settings,
      generatedAt: now,
      submissionsCount: submissions.length,
    };
  }

  function reason(kind, text) {
    return { kind, text };
  }

  /**
   * Score and rank unsolved problems for the user.
   * Returns up to `limit` recommendations with human-readable reasons.
   */
  function buildRecommendations(options) {
    const opts = options || {};
    const info = opts.profile || opts.userInfo || {};
    const submissions = opts.submissions || [];
    const problems = opts.problems || [];
    const settings = normalizeSettings(opts.settings);
    const analysis = opts.analysis || null;
    const now = Number(opts.now) || Date.now();
    const limit = Math.max(1, Math.min(30, Number(opts.limit) || 10));
    const excludeSet = new Set(
      Array.from(opts.excludeKeys || []).map((k) => String(k)).filter(Boolean)
    );

    const rating = Number(info.rating) || 0;
    const level = rating || 800;
    const minR = Math.max(800, Math.round(level + settings.growthMin));
    const maxRBase = Math.max(minR + 150, Math.round(level + settings.growthMax));
    const idealBase = clamp(level + 100, minR, maxRBase);

    const solved = new Set();
    const attempted = new Map();
    for (const s of submissions) {
      const key = problemKey(s.problem);
      if (!key) continue;
      if (s.verdict === 'OK') solved.add(key);
      const prev = attempted.get(key) || { lastAt: 0, attempts: 0 };
      prev.attempts += 1;
      prev.lastAt = Math.max(prev.lastAt, Number(s.creationTimeSeconds) || 0);
      attempted.set(key, prev);
    }

    const tagStats = (analysis && analysis.tagStats) || {};
    function weaknessOf(tag) {
      const st = tagStats[tag];
      return st ? st.weakness : 0.45;
    }

    const focusSet = new Set(settings.focusTags);
    const excludeTags = new Set(settings.excludeTags);
    const nowSec = now / 1000;

    function collect(windowMin, windowMax, minQuality) {
      const pool = [];
      for (const p of problems) {
        if (!p || !p.rating) continue;
        if (p.rating < windowMin || p.rating > windowMax) continue;
        const key = problemKey(p);
        if (!key || solved.has(key) || excludeSet.has(key)) continue;
        const tags = p.tags || [];
        if (tags.some((t) => excludeTags.has(t))) continue;
        if (settings.onlyFocus && focusSet.size && !tags.some((t) => focusSet.has(t))) continue;
        const att = attempted.get(key);
        if (att && nowSec - att.lastAt < RECENT_ATTEMPT_COOLDOWN_DAYS * DAY_SEC) continue;
        if (minQuality > 0 && (p.solvedCount || 0) < minQuality) continue;
        pool.push(p);
      }
      return pool;
    }

    // Try the configured window first, then gently widen it for very high or
    // very low rated accounts that have few problems around them.
    let pool = [];
    let minR2 = minR;
    let maxR2 = maxRBase;
    let ideal = idealBase;
    for (let i = 0; i < 4; i++) {
      const wMin = Math.max(800, minR - i * 100);
      const wMax = Math.min(4800, maxRBase + i * 150);
      let candidate = collect(wMin, wMax, settings.minSolvedCount);
      if (!candidate.length) {
        candidate = collect(wMin, wMax, Math.floor(settings.minSolvedCount / 4));
      }
      if (!candidate.length) {
        candidate = collect(wMin, wMax, 0);
      }
      if (candidate.length || i === 3) {
        pool = candidate;
        minR2 = wMin;
        maxR2 = wMax;
        ideal = clamp(level + 100, wMin, wMax);
        break;
      }
    }
    if (!pool.length) return [];

    const scored = [];
    for (const p of pool) {
      const tags = p.tags || [];
      const weaknesses = tags.map(weaknessOf).sort((a, b) => b - a);
      const tagScore = weaknesses.length
        ? weaknesses[0] * 0.7 + (weaknesses[1] || 0) * 0.3
        : 0.3;
      const topTag = tags.slice().sort((a, b) => weaknessOf(b) - weaknessOf(a))[0] || null;
      const topStat = topTag ? tagStats[topTag] || null : null;
      const ratingFit = clamp(1 - Math.abs(p.rating - ideal) / Math.max(180, maxR2 - minR2), 0, 1);
      const popularity = clamp(Math.log10(1 + (p.solvedCount || 0)) / 4, 0, 1);
      const key = problemKey(p);
      const att = attempted.get(key);
      const novelty = att ? 0.35 : 1;
      const focus = focusSet.size > 0 && tags.some((t) => focusSet.has(t));

      let score =
        0.46 * tagScore +
        0.3 * ratingFit +
        0.16 * popularity +
        0.08 * novelty +
        (focus ? 0.07 : 0);

      const reasons = [];
      if (topStat) {
        const pct = Math.round((topStat.rawAccuracy || 0) * 100);
        if (topStat.solved === 0 && topStat.attempted > 0) {
          reasons.push(
            reason(
              'tag',
              '«' +
                topStat.label +
                '» — пока 0 решённых из ' +
                topStat.attempted +
                ' попыток: хороший момент закрыть пробел.'
            )
          );
        } else if (topStat.solved === 0) {
          reasons.push(
            reason('tag', 'Тема «' + topStat.label + '» пока не закрыта: ты почти не решал такие задачи.')
          );
        } else if (topStat.weakness >= 0.35) {
          reasons.push(
            reason(
              'tag',
              '«' +
                topStat.label +
                '» — слабое место: решено ' +
                topStat.solved +
                ', максимум ' +
                (topStat.maxSolvedRating || '—') +
                ', точность ' +
                pct +
                '%.'
            )
          );
        } else {
          reasons.push(
            reason('tag', 'Закрепим «' + topStat.label + '»: тема уже знакома, но пока не сильнейшая.')
          );
        }
      }

      const diff = p.rating - level;
      if (diff > 0) {
        reasons.push(
          reason('rating', 'Сложность ' + p.rating + ' — на ' + diff + ' выше твоего рейтинга: зона роста.')
        );
      } else if (diff >= -120) {
        reasons.push(
          reason('rating', 'Сложность ' + p.rating + ' — рядом с твоим уровнем, хорошая тренировка.')
        );
      } else {
        reasons.push(
          reason('rating', 'Сложность ' + p.rating + ' — ниже рейтинга: отработка базы в слабой теме.')
        );
      }

      if ((p.solvedCount || 0) >= 1000) {
        reasons.push(
          reason(
            'social',
            'У задачи ' + formatCount(p.solvedCount) + ' успешных решений — легко найти разбор.'
          )
        );
      }
      if (att) {
        reasons.push(reason('retry', 'Ты уже открывал её раньше — второй заход часто получается.'));
      }
      if (focus) {
        reasons.push(reason('focus', 'Тема «' + translateTag(tags.find((t) => focusSet.has(t))) + '» — в твоём фокусе.'));
      }

      scored.push({
        key,
        problem: {
          contestId: p.contestId,
          index: p.index,
          name: p.name,
          rating: p.rating,
          tags: tags.slice(),
          solvedCount: p.solvedCount || 0,
        },
        score: round(score, 4),
        reasons: reasons.slice(0, 4),
        topTag,
        tagLabel: topTag ? translateTag(topTag) : '',
        url: problemUrl(p),
      });
    }

    scored.sort((a, b) => b.score - a.score);

    // Greedy diversification: avoid filling the whole list with one tag.
    const selected = [];
    const tagUse = new Map();
    const remaining = scored.slice(0, Math.min(scored.length, 400));
    while (selected.length < limit && remaining.length) {
      let bestIndex = 0;
      let bestAdjusted = -Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const item = remaining[i];
        let overlap = 0;
        for (const tag of item.problem.tags) overlap += tagUse.get(tag) || 0;
        const adjusted = item.score - 0.055 * overlap;
        if (adjusted > bestAdjusted) {
          bestAdjusted = adjusted;
          bestIndex = i;
        }
      }
      const pick = remaining.splice(bestIndex, 1)[0];
      pick.finalScore = round(bestAdjusted, 4);
      selected.push(pick);
      for (const tag of pick.problem.tags) tagUse.set(tag, (tagUse.get(tag) || 0) + 1);
    }

    return selected;
  }

  function mergeVerdicts(existing, incoming, cap) {
    const byId = new Map();
    for (const v of existing || []) {
      const id = Number(v && v.id) || 0;
      if (!id) continue;
      byId.set(id, v);
    }
    for (const v of incoming || []) {
      const id = Number(v && v.id) || 0;
      if (!id) continue;
      byId.set(id, v);
    }
    const list = Array.from(byId.values()).sort((a, b) => a.id - b.id);
    const max = Math.max(1, Number(cap) || 30);
    return list.slice(Math.max(0, list.length - max));
  }

  /**
   * Find submissions that belong to the active task and appeared after it was
   * accepted. Uses both submission id and timestamp so it still works if the
   * cached baseline is slightly stale.
   */
  function evaluateVerdicts(submissions, task, now) {
    const key = (task && (task.problemKey || problemKey(task.problem))) || '';
    if (!key) {
      return { newVerdicts: [], verdicts: (task && task.verdicts) || [], solved: false, lastVerdict: null, solvedAt: 0 };
    }
    const baselineId = Number(task && task.baselineSubmissionId) || 0;
    const acceptedAtSec = Math.floor((Number(task && task.acceptedAt) || 0) / 1000);
    const existingIds = new Set(
      ((task && task.verdicts) || []).map((v) => Number(v && v.id) || 0)
    );

    const found = [];
    for (const s of submissions || []) {
      if (!s || !s.problem) continue;
      if (problemKey(s.problem) !== key) continue;
      const id = Number(s.id) || 0;
      if (!id || existingIds.has(id)) continue;
      const time = Number(s.creationTimeSeconds) || 0;
      const afterAccept =
        (baselineId > 0 && id > baselineId) ||
        (acceptedAtSec > 0 && time >= acceptedAtSec - 5);
      if (!afterAccept) continue;
      found.push({
        id,
        verdict: String(s.verdict || 'UNKNOWN'),
        timeSeconds: time,
        passedTestCount: Number(s.passedTestCount) || 0,
        programmingLanguage: String(s.programmingLanguage || ''),
        timeConsumedMillis: Number(s.timeConsumedMillis) || 0,
        memoryConsumedBytes: Number(s.memoryConsumedBytes) || 0,
      });
    }
    found.sort((a, b) => a.id - b.id);
    const verdicts = mergeVerdicts((task && task.verdicts) || [], found, 30);
    const ok = verdicts.filter((v) => v.verdict === 'OK');
    const solved = ok.length > 0;
    const solvedAt = solved
      ? Math.min.apply(
          null,
          ok.map((v) => (Number(v.timeSeconds) || 0) * 1000)
        )
      : 0;
    return {
      newVerdicts: found,
      verdicts,
      solved,
      lastVerdict: verdicts.length ? verdicts[verdicts.length - 1].verdict : null,
      solvedAt,
    };
  }

  function matchesProblem(problem, other) {
    if (!problem || !other) return false;
    return problemKey(problem) === problemKey(other);
  }

  return {
    DAY_MS,
    DEFAULT_SETTINGS,
    ALL_TAGS,
    TAG_LABELS,
    RANK_LABELS,
    VERDICT_LABELS,
    clamp,
    round,
    normalizeHandle,
    normalizeSettings,
    normalizeProblem,
    problemKey,
    problemUrl,
    problemTitle,
    parseProblemUrl,
    isProblemsetPage,
    translateTag,
    translateVerdict,
    verdictTone,
    rankLabel,
    ratingColor,
    formatCount,
    timeAgo,
    normalizeSubmission,
    compactSubmissions,
    buildProblemCatalog,
    analyze,
    buildRecommendations,
    mergeVerdicts,
    evaluateVerdicts,
    matchesProblem,
  };
});
