'use strict';

/*
 * Live smoke test against the real Codeforces API.
 * Usage: npm run test:live
 * Optional: LIVE_HANDLE=tourist npm run test:live
 */

const assert = require('node:assert/strict');
const C = require('../src/core/coach.js');
const { CFClient } = require('../src/core/cfapi.js');

const handle = process.env.LIVE_HANDLE || '.322';

(async function main() {
  const started = Date.now();
  const client = new CFClient({ minIntervalMs: 2100 });
  console.log('CF Skill Coach live smoke test — handle:', handle);

  const info = await client.userInfo(handle);
  console.log('profile:', info.handle, 'rating', info.rating, 'max', info.maxRating, 'rank', info.rank);

  const problemsData = await client.problemsetProblems();
  const catalog = C.buildProblemCatalog(problemsData);
  console.log('catalog:', catalog.length, 'rated problems');

  const rawSubmissions = await client.userStatus(handle, { count: 10000 });
  const submissions = C.compactSubmissions(rawSubmissions);
  console.log('submissions:', submissions.length);

  const analysis = C.analyze({
    profile: info,
    submissions,
    problems: catalog,
    settings: C.DEFAULT_SETTINGS,
  });
  console.log(
    'solved:',
    analysis.solvedCount,
    '· attempted:',
    analysis.attemptedCount,
    '· accuracy:',
    Math.round(analysis.solveRate * 100) + '%'
  );
  console.log(
    'weak tags:',
    analysis.weakTags.slice(0, 6).map((t) => t.label + ' (' + Math.round(t.weakness * 100) + '%)').join(', ')
  );

  const recommendations = C.buildRecommendations({
    profile: info,
    submissions,
    problems: catalog,
    settings: C.DEFAULT_SETTINGS,
    analysis,
    limit: 5,
  });
  console.log('\nrecommendations:');
  for (const rec of recommendations) {
    console.log(
      '  ' +
        rec.problem.rating +
        '  ' +
        C.problemKey(rec.problem) +
        '  ' +
        rec.problem.name +
        '  [' +
        rec.problem.tags.slice(0, 3).join(', ') +
        ']'
    );
    console.log('       ' + rec.reasons.map((r) => r.text).join(' '));
  }

  assert.ok(analysis.solvedCount >= 0);
  assert.ok(recommendations.length > 0, 'expected at least one recommendation');

  console.log('\nOK in', ((Date.now() - started) / 1000).toFixed(1) + 's');
})().catch((error) => {
  console.error('LIVE TEST FAILED:', error && error.message ? error.message : error);
  process.exitCode = 1;
});
