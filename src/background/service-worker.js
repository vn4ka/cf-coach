/*
 * CF Skill Coach — background service worker.
 *
 * Responsibilities:
 *  - talk to the Codeforces API (serialized, cached)
 *  - build the skill analysis and recommendations
 *  - track the accepted task and poll for its verdict once a minute
 *  - keep the toolbar badge and notifications in sync
 */
importScripts('../core/coach.js', '../core/cfapi.js');

const C = self.CFCoach;
const API = self.CFCoachApi;

const META_KEY = 'cfc_meta';
const PROBLEMS_KEY = 'cfc_problems';
const SUBMISSIONS_KEY = 'cfc_submissions';

const PROFILE_TTL_MS = 10 * 60 * 1000;
const STATUS_TTL_MS = 2 * 60 * 1000;
const PROBLEMS_TTL_MS = 24 * 60 * 60 * 1000;
const RETRY_BACKOFF_MS = 60 * 1000;
const MAX_SUBMISSIONS = 10000;

const POLL_ALARM = 'cfc-poll';
const SYNC_ALARM = 'cfc-sync';

const client = new API.CFClient({ minIntervalMs: 2100 });

let refreshPromise = null;
let pollPromise = null;
let writeChain = Promise.resolve();

/* ------------------------------------------------------------------ */
/* State helpers                                                       */
/* ------------------------------------------------------------------ */

function defaultMeta() {
  return {
    version: 1,
    handle: '',
    settings: Object.assign({}, C.DEFAULT_SETTINGS),
    profile: null,
    profileFetchedAt: 0,
    analysis: null,
    recommendations: [],
    recommendationIndex: 0,
    recommendationGeneratedAt: 0,
    activeTask: null,
    history: [],
    seenRecommendationKeys: [],
    loading: null,
    error: null,
    lastSyncAt: 0,
    lastRefreshAttemptAt: 0,
    problemsFetchedAt: 0,
    submissionsFetchedAt: 0,
    latestSubmissionId: 0,
    lastPollAt: 0,
  };
}

function normalizeMeta(raw) {
  const meta = Object.assign(defaultMeta(), raw || {});
  meta.settings = C.normalizeSettings(meta.settings);
  meta.handle = C.normalizeHandle(meta.handle);
  meta.recommendations = Array.isArray(meta.recommendations) ? meta.recommendations : [];
  meta.history = Array.isArray(meta.history) ? meta.history : [];
  meta.seenRecommendationKeys = Array.isArray(meta.seenRecommendationKeys)
    ? meta.seenRecommendationKeys
    : [];
  meta.recommendationIndex = Math.max(0, Number(meta.recommendationIndex) || 0);
  return meta;
}

async function readMeta() {
  const stored = await chrome.storage.local.get(META_KEY);
  return normalizeMeta(stored[META_KEY]);
}

async function readAll() {
  const stored = await chrome.storage.local.get([META_KEY, PROBLEMS_KEY, SUBMISSIONS_KEY]);
  return {
    meta: normalizeMeta(stored[META_KEY]),
    problems: Array.isArray(stored[PROBLEMS_KEY]) ? stored[PROBLEMS_KEY] : [],
    submissions: Array.isArray(stored[SUBMISSIONS_KEY]) ? stored[SUBMISSIONS_KEY] : [],
  };
}

function publicState(meta) {
  return Object.assign({}, meta, { refreshing: !!refreshPromise });
}

function updateBadge(meta) {
  try {
    const task = meta && meta.activeTask;
    if (!task) {
      chrome.action.setBadgeText({ text: '' });
      return;
    }
    if (task.status === 'solved') {
      chrome.action.setBadgeText({ text: '✓' });
      chrome.action.setBadgeBackgroundColor({ color: '#22c55e' });
    } else {
      chrome.action.setBadgeText({ text: '1' });
      chrome.action.setBadgeBackgroundColor({ color: '#5b8cff' });
    }
  } catch (e) {
    /* badge is cosmetic */
  }
}

/** Serialized quick metadata write. Never run slow network work inside. */
function mutateMeta(fn) {
  const op = writeChain.then(async () => {
    const meta = await readMeta();
    const result = await fn(meta);
    const next = result === undefined ? meta : result;
    await chrome.storage.local.set({ [META_KEY]: next });
    updateBadge(next);
    return next;
  });
  writeChain = op.catch(() => {});
  return op;
}

/** Write a fully prepared metadata object (used after verdict polling). */
function writeMeta(meta) {
  const op = writeChain.then(async () => {
    await chrome.storage.local.set({ [META_KEY]: meta });
    updateBadge(meta);
    return meta;
  });
  writeChain = op.catch(() => {});
  return op;
}

async function setLoading(stage, message) {
  await mutateMeta((meta) => {
    meta.loading = { stage, message, startedAt: Date.now() };
  });
}

function ensureAlarms() {
  chrome.alarms.create(POLL_ALARM, { periodInMinutes: 1 });
  chrome.alarms.create(SYNC_ALARM, { periodInMinutes: 60 });
}

function ensurePollAlarm() {
  chrome.alarms.get(POLL_ALARM, (alarm) => {
    if (!alarm) chrome.alarms.create(POLL_ALARM, { periodInMinutes: 1 });
  });
}

/* ------------------------------------------------------------------ */
/* Derived data                                                        */
/* ------------------------------------------------------------------ */

function pickProfile(info) {
  return {
    handle: String(info.handle || ''),
    rating: Number(info.rating) || 0,
    maxRating: Number(info.maxRating) || 0,
    rank: String(info.rank || ''),
    maxRank: String(info.maxRank || ''),
    titlePhoto: String(info.titlePhoto || ''),
    avatar: String(info.avatar || ''),
    organization: String(info.organization || ''),
    country: String(info.country || ''),
    friendOfCount: Number(info.friendOfCount) || 0,
  };
}

function buildDerived(all, options) {
  const opts = options || {};
  const meta = all.meta;
  if (!meta.profile || !all.problems.length) {
    return {
      analysis: null,
      recommendations: [],
      recommendationIndex: 0,
      recommendationGeneratedAt: Date.now(),
    };
  }

  const analysis = C.analyze({
    profile: meta.profile,
    submissions: all.submissions,
    problems: all.problems,
    settings: meta.settings,
  });

  function buildRecs(excludeKeys) {
    return C.buildRecommendations({
      profile: meta.profile,
      submissions: all.submissions,
      problems: all.problems,
      settings: meta.settings,
      analysis,
      excludeKeys,
      limit: 12,
    });
  }

  let exclude = new Set(meta.seenRecommendationKeys || []);
  if (meta.activeTask && meta.activeTask.status !== 'solved') {
    exclude.add(meta.activeTask.problemKey);
  }
  let recommendations = buildRecs(exclude);
  if (!recommendations.length) {
    exclude = new Set();
    if (meta.activeTask && meta.activeTask.status !== 'solved') {
      exclude.add(meta.activeTask.problemKey);
    }
    recommendations = buildRecs(exclude);
  }

  const maxIndex = Math.max(0, recommendations.length - 1);
  return {
    analysis,
    recommendations,
    recommendationIndex: opts.resetIndex
      ? 0
      : Math.min(meta.recommendationIndex || 0, maxIndex),
    recommendationGeneratedAt: Date.now(),
  };
}

function addSeen(meta, key) {
  if (!key) return;
  const list = meta.seenRecommendationKeys || [];
  const filtered = list.filter((k) => k !== key);
  filtered.push(key);
  meta.seenRecommendationKeys = filtered.slice(-60);
}

/* ------------------------------------------------------------------ */
/* Refresh                                                             */
/* ------------------------------------------------------------------ */

function refreshData(options) {
  if (refreshPromise) return refreshPromise;
  const opts = options || {};
  refreshPromise = (async () => {
    const initial = await readAll();
    const meta = initial.meta;
    if (!meta.handle) {
      await mutateMeta((m) => {
        m.loading = null;
        m.error = null;
      });
      return publicState(await readMeta());
    }

    const handle = meta.handle;
    await mutateMeta((m) => {
      m.loading = { stage: 'prepare', message: 'Готовим данные…', startedAt: Date.now() };
      m.error = null;
      m.lastRefreshAttemptAt = Date.now();
    });

    try {
      let all = initial;

      /* 1. Problem catalog (cached for a day) */
      const problemsStale =
        !all.problems.length || Date.now() - (meta.problemsFetchedAt || 0) > PROBLEMS_TTL_MS;
      if (problemsStale || opts.forceProblems) {
        await setLoading('problems', 'Загружаем каталог задач Codeforces…');
        const data = await client.problemsetProblems();
        const catalog = C.buildProblemCatalog(data);
        if (!catalog.length) throw new Error('Каталог задач Codeforces пришёл пустым.');
        await chrome.storage.local.set({ [PROBLEMS_KEY]: catalog });
        await mutateMeta((m) => {
          m.problemsFetchedAt = Date.now();
        });
        if ((await readMeta()).handle !== handle) return publicState(await readMeta());
        all = await readAll();
      }

      /* 2. Profile */
      const currentProfile = (await readMeta()).profile;
      const profileStale =
        !currentProfile ||
        String(currentProfile.handle || '').toLowerCase() !== handle.toLowerCase() ||
        Date.now() - ((await readMeta()).profileFetchedAt || 0) > PROFILE_TTL_MS;
      if (profileStale || opts.forceProfile) {
        await setLoading('profile', 'Получаем профиль и рейтинг…');
        const info = await client.userInfo(handle);
        if ((await readMeta()).handle !== handle) return publicState(await readMeta());
        await mutateMeta((m) => {
          m.profile = pickProfile(info);
          m.profileFetchedAt = Date.now();
        });
      }

      /* 3. Submissions */
      const currentMeta = await readMeta();
      const submissionsStale =
        Date.now() - (currentMeta.submissionsFetchedAt || 0) > STATUS_TTL_MS;
      if (submissionsStale || opts.forceStatus || !all.submissions.length) {
        await setLoading('submissions', 'Анализируем твои посылки…');
        const raw = await client.userStatus(handle, { count: MAX_SUBMISSIONS });
        if ((await readMeta()).handle !== handle) return publicState(await readMeta());
        const submissions = C.compactSubmissions(raw);
        await chrome.storage.local.set({ [SUBMISSIONS_KEY]: submissions });
        await mutateMeta((m) => {
          m.submissionsFetchedAt = Date.now();
          m.latestSubmissionId = submissions.length ? submissions[0].id : 0;
        });
      }

      /* 4. Analysis + recommendations */
      await setLoading('analysis', 'Считаем слабые темы…');
      all = await readAll();
      if (all.meta.handle !== handle) return publicState(all.meta);
      const derived = buildDerived(all, { resetIndex: true });
      await mutateMeta((m) => {
        Object.assign(m, derived);
        m.loading = null;
        m.error = null;
        m.lastSyncAt = Date.now();
      });
      return publicState(await readMeta());
    } catch (error) {
      console.warn('[CF Coach] refresh failed:', error);
      await mutateMeta((m) => {
        m.loading = null;
        m.error = {
          message: error.message || String(error),
          at: Date.now(),
        };
      });
      throw error;
    }
  })().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

/* ------------------------------------------------------------------ */
/* Handle / settings / actions                                         */
/* ------------------------------------------------------------------ */

async function setHandle(rawHandle) {
  const handle = C.normalizeHandle(rawHandle);
  if (!handle) {
    return { ok: false, error: 'Введи хэндл Codeforces.' };
  }
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(handle)) {
    return {
      ok: false,
      error: 'Хэндл может содержать латинские буквы, цифры, точку, дефис и подчёркивание.',
    };
  }

  let info;
  try {
    info = await client.userInfo(handle);
  } catch (error) {
    return { ok: false, error: error.message || String(error) };
  }

  // Wait for an in-flight refresh of the previous handle before replacing data.
  if (refreshPromise) {
    try {
      await refreshPromise;
    } catch (e) {
      /* ignore */
    }
  }

  const previous = await readMeta();
  const same = previous.handle.toLowerCase() === handle.toLowerCase();
  const profile = pickProfile(info);

  await mutateMeta((m) => {
    m.handle = handle;
    m.profile = profile;
    m.profileFetchedAt = Date.now();
    m.error = null;
    m.loading = null;
    if (!same) {
      m.analysis = null;
      m.recommendations = [];
      m.recommendationIndex = 0;
      m.recommendationGeneratedAt = 0;
      m.activeTask = null;
      m.history = [];
      m.seenRecommendationKeys = [];
      m.submissionsFetchedAt = 0;
      m.latestSubmissionId = 0;
      m.lastSyncAt = 0;
    }
  });

  refreshData({ forceStatus: true }).catch(() => {});
  return { ok: true, state: publicState(await readMeta()), refreshing: true };
}

async function saveSettings(rawSettings) {
  const settings = C.normalizeSettings(rawSettings);
  await mutateMeta((m) => {
    m.settings = settings;
  });
  const all = await readAll();
  if (all.meta.profile && all.problems.length) {
    const derived = buildDerived(all, { resetIndex: true });
    await mutateMeta((m) => {
      Object.assign(m, derived);
      m.error = null;
    });
  } else if (all.meta.handle) {
    refreshData({}).catch(() => {});
  }
  return { ok: true, state: publicState(await readMeta()) };
}

async function acceptRecommendation() {
  const all = await readAll();
  const meta = all.meta;
  const rec =
    meta.recommendations[meta.recommendationIndex] || meta.recommendations[0] || null;
  if (!rec) {
    return { ok: false, error: 'Сейчас нет активной рекомендации. Обнови данные.' };
  }

  const baseline = Math.max(
    Number(meta.latestSubmissionId) || 0,
    all.submissions.length ? Number(all.submissions[0].id) || 0 : 0
  );

  const task = {
    problemKey: rec.key,
    problem: rec.problem,
    reasons: rec.reasons || [],
    url: rec.url || C.problemUrl(rec.problem),
    acceptedAt: Date.now(),
    baselineSubmissionId: baseline,
    status: 'active',
    verdicts: [],
    lastVerdict: null,
    lastCheckedAt: 0,
    solvedAt: 0,
    acceptedRating: meta.profile ? meta.profile.rating : 0,
    source: 'recommendation',
  };

  await mutateMeta((m) => {
    m.activeTask = task;
    addSeen(m, rec.key);
    m.error = null;
  });
  ensurePollAlarm();
  return { ok: true, state: publicState(await readMeta()) };
}

async function rotateRecommendation() {
  const all = await readAll();
  const meta = all.meta;
  const recs = meta.recommendations || [];
  const index = Math.min(meta.recommendationIndex || 0, Math.max(0, recs.length - 1));
  const current = recs[index] || null;

  if (recs.length > 1 && index + 1 < recs.length) {
    // Prefer the next item of the already diversified list.
    await mutateMeta((m) => {
      if (current) addSeen(m, current.key);
      m.recommendationIndex = index + 1;
      m.error = null;
    });
    return { ok: true, state: publicState(await readMeta()) };
  }

  const analysis = meta.analysis
    ? meta.analysis
    : C.analyze({
        profile: meta.profile,
        submissions: all.submissions,
        problems: all.problems,
        settings: meta.settings,
      });

  // The current batch is exhausted. Ask for a new batch, excluding everything
  // the user has already seen. If the catalog is exhausted too, reset the cycle.
  const seen = new Set(meta.seenRecommendationKeys || []);
  for (const item of recs) seen.add(item.key);
  let fresh = C.buildRecommendations({
    profile: meta.profile,
    submissions: all.submissions,
    problems: all.problems,
    settings: meta.settings,
    analysis,
    excludeKeys: seen,
    limit: 12,
  });
  if (!fresh.length) {
    fresh = C.buildRecommendations({
      profile: meta.profile,
      submissions: all.submissions,
      problems: all.problems,
      settings: meta.settings,
      analysis,
      excludeKeys: current ? [current.key] : [],
      limit: 12,
    });
  }

  await mutateMeta((m) => {
    if (current) addSeen(m, current.key);
    if (fresh.length) {
      m.recommendations = fresh;
      m.recommendationIndex = 0;
      m.recommendationGeneratedAt = Date.now();
    } else if (recs.length) {
      m.recommendationIndex = (index + 1) % recs.length;
    }
    m.error = null;
  });
  return { ok: true, state: publicState(await readMeta()) };
}

async function cancelTask() {
  await mutateMeta((m) => {
    m.activeTask = null;
    m.error = null;
  });
  return { ok: true, state: publicState(await readMeta()) };
}

async function nextTask() {
  const meta = await readMeta();
  if (meta.activeTask) {
    await mutateMeta((m) => {
      m.activeTask = null;
    });
  }
  let state = await readMeta();
  if (!state.recommendations.length) {
    const result = await rotateRecommendation();
    if (result.ok) state = result.state;
  }
  return { ok: true, state: publicState(state) };
}

/* ------------------------------------------------------------------ */
/* Verdict polling                                                     */
/* ------------------------------------------------------------------ */

function mergeSubmissions(oldSubmissions, newSubmissions) {
  const byId = new Map();
  for (const s of oldSubmissions || []) byId.set(s.id, s);
  for (const s of newSubmissions || []) byId.set(s.id, s);
  return Array.from(byId.values())
    .sort((a, b) => b.id - a.id)
    .slice(0, MAX_SUBMISSIONS);
}

function notifySolved(task) {
  readMeta().then((meta) => {
    if (!meta.settings.notifications) return;
    const p = task.problem || {};
    chrome.notifications.create(
      'cfc-solved-' + Date.now(),
      {
        type: 'basic',
        iconUrl: 'icons/icon128.png',
        title: 'Задача решена! ✅',
        message:
          C.problemTitle(p) +
          (p.rating ? ' · ' + p.rating : '') +
          ' — вердикт OK. Следующая рекомендация уже готова.',
        priority: 2,
      },
      () => {
        void chrome.runtime.lastError;
      }
    );
  });
}

function pollActiveTask() {
  if (pollPromise) return pollPromise;
  pollPromise = (async () => {
    const all = await readAll();
    const meta = all.meta;
    if (!meta.handle || !meta.activeTask || meta.activeTask.status === 'solved') {
      return publicState(meta);
    }
    const handle = meta.handle;

    const raw = await client.userStatus(handle, { from: 1, count: 100 });
    if ((await readMeta()).handle !== handle) return publicState(await readMeta());

    const fresh = C.compactSubmissions(raw);
    const submissions = mergeSubmissions(all.submissions, fresh);
    const current = await readMeta();
    const task = current.activeTask;
    if (!task || task.status === 'solved') return publicState(current);

    const evaluation = C.evaluateVerdicts(submissions, task, Date.now());
    const hasNew = evaluation.newVerdicts.length > 0;

    if (hasNew) {
      task.verdicts = evaluation.verdicts;
      task.lastVerdict = evaluation.lastVerdict;
      task.lastCheckedAt = Date.now();
      if (evaluation.solved) {
        task.status = 'solved';
        task.solvedAt = evaluation.solvedAt || Date.now();
        const record = {
          problemKey: task.problemKey,
          problem: task.problem,
          rating: (task.problem && task.problem.rating) || 0,
          acceptedAt: task.acceptedAt,
          solvedAt: task.solvedAt,
          acceptedRating: task.acceptedRating || 0,
          attempts: (task.verdicts || []).length,
        };
        current.history = [record]
          .concat(current.history || [])
          .filter(
            (item, idx, arr) =>
              idx ===
              arr.findIndex(
                (x) => x.problemKey === item.problemKey && x.solvedAt === item.solvedAt
              )
          )
          .slice(0, 100);
      }
      current.activeTask = task;
      await chrome.storage.local.set({ [SUBMISSIONS_KEY]: submissions });
      current.latestSubmissionId = submissions.length ? submissions[0].id : 0;
      const derived = buildDerived(
        { meta: current, problems: all.problems, submissions },
        { resetIndex: !!evaluation.solved }
      );
      Object.assign(current, derived);
    }

    current.lastPollAt = Date.now();
    current.error = null;
    await writeMeta(current);
    if (hasNew && task.status === 'solved') notifySolved(task);
    return publicState(current);
  })().finally(() => {
    pollPromise = null;
  });
  return pollPromise;
}

async function checkNow() {
  try {
    return { ok: true, state: await pollActiveTask() };
  } catch (error) {
    await mutateMeta((m) => {
      m.error = {
        message: 'Не удалось проверить вердикт: ' + (error.message || String(error)),
        at: Date.now(),
      };
    });
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Messaging                                                           */
/* ------------------------------------------------------------------ */

async function getState() {
  const meta = await readMeta();
  const stale =
    meta.handle &&
    (!meta.analysis || Date.now() - (meta.submissionsFetchedAt || 0) > STATUS_TTL_MS);
  const canRetry =
    Date.now() - (meta.lastRefreshAttemptAt || 0) > RETRY_BACKOFF_MS || !meta.error;
  if (stale && !refreshPromise && canRetry) {
    refreshData({}).catch(() => {});
  }
  return { ok: true, state: publicState(meta), refreshing: !!refreshPromise };
}

async function resetAll() {
  await chrome.storage.local.remove([META_KEY, PROBLEMS_KEY, SUBMISSIONS_KEY]);
  const meta = defaultMeta();
  await chrome.storage.local.set({ [META_KEY]: meta });
  updateBadge(meta);
  return { ok: true, state: publicState(meta) };
}

async function handleMessage(message) {
  const type = message && message.type;
  switch (type) {
    case 'getState':
      return getState();
    case 'setHandle':
      return setHandle(message.handle);
    case 'refresh':
      refreshData({
        forceProfile: true,
        forceStatus: true,
        forceProblems: !!message.forceProblems,
      }).catch(() => {});
      return { ok: true, state: publicState(await readMeta()), refreshing: true };
    case 'accept':
      return acceptRecommendation();
    case 'rotate':
      return rotateRecommendation();
    case 'cancel':
      return cancelTask();
    case 'next':
      return nextTask();
    case 'checkNow':
      return checkNow();
    case 'saveSettings':
      return saveSettings(message.settings);
    case 'reset':
      return resetAll();
    case 'openOptions':
      chrome.runtime.openOptionsPage();
      return { ok: true };
    case 'ping':
      return { ok: true, pong: Date.now() };
    default:
      return { ok: false, error: 'Неизвестная команда: ' + type };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message)
    .then((result) => sendResponse(result))
    .catch((error) => {
      console.warn('[CF Coach] message failed:', message && message.type, error);
      sendResponse({ ok: false, error: error.message || String(error) });
    });
  return true;
});

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarms();
  readMeta()
    .then(updateBadge)
    .catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarms();
  readMeta()
    .then((meta) => {
      updateBadge(meta);
      if (
        meta.handle &&
        Date.now() - (meta.submissionsFetchedAt || 0) > STATUS_TTL_MS &&
        !meta.loading
      ) {
        refreshData({}).catch(() => {});
      }
    })
    .catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === POLL_ALARM) {
    pollActiveTask().catch((e) => console.warn('[CF Coach] poll failed:', e));
  } else if (alarm.name === SYNC_ALARM) {
    refreshData({}).catch((e) => console.warn('[CF Coach] sync failed:', e));
  }
});

chrome.notifications.onClicked.addListener((notificationId) => {
  if (!String(notificationId).startsWith('cfc-')) return;
  chrome.notifications.clear(notificationId);
  readMeta()
    .then((meta) => {
      const problem = meta.activeTask && meta.activeTask.problem;
      if (problem) {
        chrome.tabs.create({ url: C.problemUrl(problem) });
      }
    })
    .catch(() => {});
});

// Make the first load a little friendlier.
readMeta()
  .then(updateBadge)
  .catch(() => {});
