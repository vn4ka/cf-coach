'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core/coach.js');

function problem(contestId, index, rating, tags, solvedCount) {
  return {
    contestId,
    index,
    name: 'Problem ' + contestId + index,
    rating,
    tags,
    solvedCount: solvedCount || 0,
  };
}

function submission(id, problemObj, verdict, timeSeconds) {
  return {
    id,
    creationTimeSeconds: timeSeconds,
    verdict,
    programmingProblem: undefined,
    problem: problemObj,
  };
}

function profile(rating) {
  return { handle: 'tester', rating, maxRating: rating, rank: 'specialist' };
}

test('buildProblemCatalog merges statistics, filters unrated problems and *special tags', () => {
  const data = {
    problems: [
      {
        contestId: 1,
        index: 'A',
        name: 'Theatre Square',
        rating: 800,
        tags: ['math', '*special'],
      },
      { contestId: 1, index: 'B', name: 'Unrated', tags: ['math'] },
      { contestId: 2, index: 'C', name: 'Graphs', rating: 1500, tags: ['graphs'] },
    ],
    problemStatistics: [
      { contestId: 1, index: 'A', solvedCount: 12345 },
      { contestId: 2, index: 'C', solvedCount: 500 },
    ],
  };
  const catalog = C.buildProblemCatalog(data);
  assert.equal(catalog.length, 2);
  const a = catalog.find((p) => C.problemKey(p) === '1-A');
  assert.equal(a.solvedCount, 12345);
  assert.deepEqual(a.tags, ['math']);
  const c = catalog.find((p) => C.problemKey(p) === '2-C');
  assert.equal(c.solvedCount, 500);
});

test('analyze finds weak tags and overall stats', () => {
  const problems = [
    problem(1, 'A', 800, ['math'], 5000),
    problem(2, 'A', 1600, ['math'], 3000),
    problem(3, 'A', 1600, ['graphs'], 2000),
    problem(4, 'A', 1700, ['dp'], 1500),
    problem(30, 'A', 1100, ['math'], 1000),
    problem(31, 'A', 1200, ['math'], 1000),
    problem(32, 'A', 1300, ['graphs'], 1000),
    problem(33, 'A', 1400, ['graphs'], 1000),
    problem(34, 'A', 1500, ['graphs'], 1000),
    problem(35, 'A', 1700, ['graphs'], 1000),
    problem(36, 'A', 1300, ['dp'], 1000),
    problem(37, 'A', 1400, ['dp'], 1000),
    problem(38, 'A', 1500, ['dp'], 1000),
    problem(39, 'A', 1800, ['dp'], 1000),
  ];
  const submissions = [
    submission(1, problems[0], 'OK', 100),
    submission(2, problems[1], 'OK', 200),
    submission(3, problems[3], 'WRONG_ANSWER', 300),
    submission(4, problems[3], 'WRONG_ANSWER', 400),
  ];
  const analysis = C.analyze({
    profile: profile(1600),
    submissions,
    problems,
    now: 1000 * 1000,
  });

  assert.equal(analysis.solvedCount, 2);
  assert.equal(analysis.attemptedCount, 3);
  assert.equal(analysis.solveRate, 2 / 3);
  assert.equal(analysis.maxSolvedRating, 1600);

  const graphs = analysis.tagStats.graphs;
  const math = analysis.tagStats.math;
  const dp = analysis.tagStats.dp;
  assert.ok(graphs.weakness > math.weakness, 'unseen graphs should be weaker than solved math');
  assert.ok(dp.weakness > math.weakness, 'failed dp attempts should be weaker than solved math');
  assert.ok(analysis.weakTags.length > 0);
  assert.equal(analysis.weakTags[0].tag, 'graphs');
});

test('buildRecommendations filters solved, hard, excluded, recent and respects quality', () => {
  const rating = 1500;
  const problems = [
    problem(10, 'A', 1500, ['graphs'], 5000), // solved below
    problem(11, 'B', 900, ['graphs'], 5000), // too easy
    problem(12, 'C', 2600, ['graphs'], 5000), // too hard
    problem(13, 'D', 1600, ['graphs'], 500), // good
    problem(14, 'E', 1550, ['graphs'], 5), // low quality
    problem(15, 'F', 1550, ['trees'], 500), // excluded tag
    problem(16, 'G', 1550, ['graphs'], 500), // recent attempt
    problem(17, 'H', 1550, ['graphs'], 1000), // good, but excluded by key
    problem(18, 'I', 1400, ['dp'], 800), // good
    problem(19, 'J', 1750, ['math'], 900), // good
  ];
  const now = 100 * 86400 * 1000;
  const submissions = [
    submission(1, problems[0], 'OK', 10),
    submission(2, problems[6], 'WRONG_ANSWER', now / 1000 - 3600),
  ];
  const settings = Object.assign({}, C.DEFAULT_SETTINGS, {
    growthMin: -100,
    growthMax: 250,
    minSolvedCount: 200,
    excludeTags: ['trees'],
  });
  const analysis = C.analyze({
    profile: profile(rating),
    submissions,
    problems,
    settings,
    now,
  });
  const recs = C.buildRecommendations({
    profile: profile(rating),
    submissions,
    problems,
    settings,
    analysis,
    now,
    excludeKeys: ['17-H'],
    limit: 10,
  });

  const keys = recs.map((r) => r.key);
  assert.ok(keys.includes('13-D'));
  assert.ok(!keys.includes('10-A'), 'solved problem must be excluded');
  assert.ok(!keys.includes('11-B'), 'problem below the window must be excluded');
  assert.ok(!keys.includes('12-C'), 'problem above the window must be excluded');
  assert.ok(!keys.includes('15-F'), 'excluded tag must be filtered');
  assert.ok(!keys.includes('16-G'), 'recent attempt must cool down');
  assert.ok(!keys.includes('17-H'), 'explicit excludeKeys must be respected');
  assert.ok(keys.includes('18-I'));
  assert.ok(keys.includes('19-J'));

  const best = recs.find((r) => r.key === '13-D');
  assert.ok(best);
  assert.ok(best.reasons.some((r) => r.text.includes('Графы')));
  assert.ok(best.reasons.some((r) => r.text.includes('1600')));
  assert.ok(best.url.includes('/problemset/problem/13/D'));
});

test('buildRecommendations applies focus tags', () => {
  const problems = [
    problem(20, 'A', 1500, ['graphs'], 1000),
    problem(21, 'B', 1500, ['dp'], 1000),
    problem(22, 'C', 1500, ['math'], 1000),
  ];
  const settings = Object.assign({}, C.DEFAULT_SETTINGS, {
    focusTags: ['dp'],
    onlyFocus: true,
  });
  const analysis = C.analyze({
    profile: profile(1400),
    submissions: [],
    problems,
    settings,
    now: Date.now(),
  });
  const recs = C.buildRecommendations({
    profile: profile(1400),
    submissions: [],
    problems,
    settings,
    analysis,
    now: Date.now(),
  });
  assert.deepEqual(
    recs.map((r) => r.key),
    ['21-B']
  );
});

test('evaluateVerdicts ignores old submissions and detects a new OK', () => {
  const p = { contestId: 5, index: 'C', name: 'Test', rating: 1500, tags: ['graphs'] };
  const task = {
    problemKey: '5-C',
    problem: p,
    acceptedAt: 1000 * 1000,
    baselineSubmissionId: 10,
    verdicts: [{ id: 10, verdict: 'WRONG_ANSWER', timeSeconds: 999 }],
  };
  const submissions = [
    submission(9, p, 'OK', 900),
    submission(11, p, 'WRONG_ANSWER', 1010),
    submission(12, p, 'OK', 1020),
    submission(13, { contestId: 6, index: 'A', rating: 800 }, 'OK', 1030),
  ];
  const result = C.evaluateVerdicts(submissions, task, 1100 * 1000);
  assert.equal(result.solved, true);
  assert.deepEqual(
    result.newVerdicts.map((v) => v.id),
    [11, 12]
  );
  assert.deepEqual(
    result.verdicts.map((v) => v.id),
    [10, 11, 12]
  );
  assert.equal(result.lastVerdict, 'OK');
  assert.equal(result.solvedAt, 1020 * 1000);
});

test('normalizeSettings clamps values and removes contradictory tags', () => {
  const settings = C.normalizeSettings({
    growthMin: -999,
    growthMax: -500,
    minSolvedCount: 99999,
    focusTags: ['dp', 'graphs'],
    excludeTags: ['graphs'],
    onlyFocus: 1,
    notifications: false,
    showPanel: 0,
  });
  assert.equal(settings.growthMin, -400);
  assert.ok(settings.growthMax >= settings.growthMin + 150);
  assert.equal(settings.minSolvedCount, 5000);
  assert.deepEqual(settings.focusTags, ['dp']);
  assert.deepEqual(settings.excludeTags, ['graphs']);
  assert.equal(settings.onlyFocus, true);
  assert.equal(settings.notifications, false);
  assert.equal(settings.showPanel, false);
});

test('parseProblemUrl understands problemset, contest and gym URLs', () => {
  assert.deepEqual(C.parseProblemUrl('https://codeforces.com/problemset/problem/1845/C'), {
    contestId: 1845,
    index: 'C',
  });
  assert.deepEqual(C.parseProblemUrl('https://codeforces.com/contest/1845/problem/C'), {
    contestId: 1845,
    index: 'C',
  });
  assert.deepEqual(C.parseProblemUrl('https://codeforces.com/gym/104555/problem/A'), {
    contestId: 104555,
    index: 'A',
  });
  assert.equal(C.parseProblemUrl('https://example.com/problemset/problem/1/A'), null);
  assert.equal(C.isProblemsetPage('https://codeforces.com/problemset?order=BY_RATING_ASC'), true);
  assert.equal(C.isProblemsetPage('https://codeforces.com/problemset/problem/1/A'), false);
});

test('formatting helpers are human friendly', () => {
  assert.equal(C.formatCount(12345), '12\u2009345');
  assert.equal(C.translateTag('dp'), 'Динамическое программирование');
  assert.equal(C.translateVerdict('WRONG_ANSWER'), 'Неправильный ответ');
  assert.equal(C.verdictTone('OK'), 'ok');
  assert.equal(C.verdictTone('WRONG_ANSWER'), 'bad');
  assert.match(C.ratingColor(1600), /^#/);
});

test('unrated users get a sane beginner window', () => {
  const problems = [
    problem(40, 'A', 800, ['implementation'], 10000),
    problem(41, 'A', 1200, ['math'], 5000),
  ];
  const settings = Object.assign({}, C.DEFAULT_SETTINGS);
  const analysis = C.analyze({
    profile: { handle: 'newbie', rating: 0, maxRating: 0 },
    submissions: [],
    problems,
    settings,
    now: Date.now(),
  });
  const recs = C.buildRecommendations({
    profile: { handle: 'newbie', rating: 0, maxRating: 0 },
    submissions: [],
    problems,
    settings,
    analysis,
    now: Date.now(),
  });
  assert.deepEqual(
    recs.map((r) => r.key),
    ['40-A']
  );
});

test('empty account analysis does not crash', () => {
  const analysis = C.analyze({
    profile: { handle: 'empty', rating: 0 },
    submissions: [],
    problems: [],
    now: Date.now(),
  });
  assert.equal(analysis.solvedCount, 0);
  assert.equal(analysis.attemptedCount, 0);
  assert.equal(analysis.weakTags.length, 0);
});
