'use strict';

/*
 * End-to-end browser test (Playwright + Chromium).
 *
 * Run with:
 *   NODE_PATH=/home/vn4k/node_modules node test/e2e.js
 *
 * The test uses the public Codeforces account ".322" and simulates submissions
 * to verify that the extension detects verdicts. It never submits code and
 * never needs a password.
 */

const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const SCREENSHOTS = path.join(ROOT, 'screenshots');
const USER_DATA = '/tmp/opencode/cf-coach-e2e-profile';
const HANDLE = process.env.E2E_HANDLE || '.322';
const CHROME = process.env.CHROME_PATH || '/usr/bin/chromium';

function log(...args) {
  console.log('[e2e]', ...args);
}

let context = null;

async function main() {
  fs.mkdirSync(SCREENSHOTS, { recursive: true });
  fs.rmSync(USER_DATA, { recursive: true, force: true });

  context = await chromium.launchPersistentContext(USER_DATA, {
    headless: false,
    executablePath: CHROME,
    args: [
      `--disable-extensions-except=${ROOT}`,
      `--load-extension=${ROOT}`,
      '--no-sandbox',
      '--disable-blink-features=AutomationControlled',
    ],
    viewport: { width: 1440, height: 1000 },
  });

  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
  const extensionId = new URL(worker.url()).host;
  const extensionErrors = [];
  worker.on('console', (message) => {
    if (message.type() === 'error') extensionErrors.push('service worker: ' + message.text());
  });
  log('extension id', extensionId);

  const popup = await context.newPage();
  popup.on('pageerror', (error) => extensionErrors.push('popup: ' + error.message));
  await popup.setViewportSize({ width: 400, height: 600 });
  const popupUrl = `chrome-extension://${extensionId}/src/popup/popup.html`;
  await popup.goto(popupUrl);
  await popup.waitForSelector('input[name="handle"]');
  await popup.setViewportSize({ width: 400, height: 460 });
  await popup.waitForTimeout(250);
  await popup.screenshot({ path: path.join(SCREENSHOTS, 'onboarding.png') });
  await popup.setViewportSize({ width: 400, height: 600 });

  await popup.fill('input[name="handle"]', HANDLE);
  await popup.click('button[type="submit"]');
  log('handle submitted, waiting for analysis…');
  await popup.waitForSelector('.cfc-rec', { timeout: 40000 });
  await popup.screenshot({ path: path.join(SCREENSHOTS, 'popup-recommendation.png') });
  await popup.emulateMedia({ colorScheme: 'dark' });
  await popup.waitForTimeout(400);
  await popup.screenshot({ path: path.join(SCREENSHOTS, 'popup-dark.png') });
  await popup.emulateMedia({ colorScheme: 'light' });

  const firstName = await popup.locator('.cfc-rec .cfc-problem-name').innerText();
  await popup.click('[data-cfc-action="rotate"]');
  await popup.waitForFunction(
    (previous) => {
      const el = document.querySelector('.cfc-rec .cfc-problem-name');
      return el && el.textContent.trim() !== previous;
    },
    firstName,
    { timeout: 15000 }
  );
  log('rotate works:', firstName, '→', await popup.locator('.cfc-rec .cfc-problem-name').innerText());
  const recUrl = await popup.locator('.cfc-rec .cfc-problem-name').getAttribute('href');
  log('recommendation:', await popup.locator('.cfc-rec .cfc-problem-name').innerText(), recUrl);

  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('https://codeforces.com/problemset?order=BY_SOLVED_DESC', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  await page.waitForSelector('#cf-coach-root', { state: 'attached', timeout: 20000 });
  await page.waitForTimeout(1600);
  const highlights = await page.locator('tr.cfc-row-highlight').count();
  log('problemset highlights:', highlights);
  await page.screenshot({ path: path.join(SCREENSHOTS, 'problemset-highlight.png') });

  await page.locator('.cfc-launcher').click();
  await page.waitForSelector('.cfc-panel.open');
  await page.waitForTimeout(350);
  const panelText = await page.locator('.cfc-panel').innerText();
  if (!panelText.includes('РЕКОМЕНДАЦИЯ')) throw new Error('panel does not show a recommendation');
  await page.screenshot({ path: path.join(SCREENSHOTS, 'panel.png') });
  log('panel recommendation rendered');

  const pagePromise = context.waitForEvent('page', { timeout: 12000 }).catch(() => null);
  await page.locator('.cfc-panel [data-cfc-action="accept"]').click();
  const openedPage = await pagePromise;
  if (openedPage) {
    await openedPage.waitForLoadState('domcontentloaded').catch(() => {});
    await openedPage.close();
  }
  await page.waitForSelector('.cfc-active', { timeout: 15000 });
  log('task accepted');

  const stateResponse = await popup.evaluate(
    () => new Promise((resolve) => chrome.runtime.sendMessage({ type: 'getState' }, resolve))
  );
  const task = stateResponse.state.activeTask;
  if (!task) throw new Error('no active task after accept');
  log('active task:', task.problemKey, task.baselineSubmissionId);

  async function injectVerdict(verdict, passedTestCount, viaAlarm) {
    return popup.evaluate(
      async ({ task, verdict, passedTestCount, viaAlarm }) => {
        const key = 'cfc_submissions';
        const stored = await chrome.storage.local.get(key);
        const subs = stored[key] || [];
        const maxId = Math.max(
          Number(task.baselineSubmissionId) || 0,
          ...subs.map((s) => Number(s.id) || 0)
        );
        subs.unshift({
          id: maxId + 1,
          creationTimeSeconds: Math.floor(Date.now() / 1000),
          verdict,
          programmingLanguage: 'GNU C++20',
          passedTestCount,
          problem: task.problem,
        });
        await chrome.storage.local.set({ [key]: subs });
        if (viaAlarm) {
          await chrome.alarms.create('cfc-poll', { when: Date.now() + 400 });
          return { viaAlarm: true, storedCount: subs.length, fakeId: subs[0].id };
        }
        const result = await new Promise((resolve) =>
          chrome.runtime.sendMessage({ type: 'checkNow' }, resolve)
        );
        return {
          result,
          state: result && result.state,
          storedCount: subs.length,
          fakeId: subs[0].id,
        };
      },
      { task, verdict, passedTestCount, viaAlarm }
    );
  }

  log('injecting WA verdict and firing the poll alarm…');
  const waResult = await injectVerdict('WRONG_ANSWER', 2, true);
  log('alarm test data:', JSON.stringify(waResult));
  try {
    await page.waitForSelector('.cfc-verdict--bad', { timeout: 25000 });
  } catch (e) {
    log('PANEL AFTER WA:', (await page.locator('.cfc-panel').innerText()).replace(/\n/g, ' | '));
    throw e;
  }
  log('WA detected automatically via alarm');
  await page.screenshot({ path: path.join(SCREENSHOTS, 'panel-verdict.png') });

  log('injecting OK verdict and checking…');
  await injectVerdict('OK', 12);
  await page.waitForSelector('.cfc-solved', { timeout: 20000 });
  log('OK detected, task marked solved');
  await page.screenshot({ path: path.join(SCREENSHOTS, 'panel-solved.png') });

  const solvedUrl = `https://codeforces.com/problemset/problem/${task.problem.contestId}/${task.problem.index}`;
  await page.goto(solvedUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#cf-coach-banner-root', { timeout: 20000 });
  await page.waitForTimeout(900);
  const bannerText = await page.locator('#cf-coach-banner-root .cfc-banner').innerText();
  if (!bannerText.includes('Вердикт OK')) throw new Error('solved banner missing: ' + bannerText);
  log('solved banner:', bannerText.replace(/\n/g, ' | '));
  await page.screenshot({ path: path.join(SCREENSHOTS, 'problem-banner.png') });

  // Verify the problemset row highlight with a recommendation that is
  // guaranteed to be on the first page (4A Watermelon).
  await popup.evaluate(async () => {
    const key = 'cfc_meta';
    const stored = await chrome.storage.local.get(key);
    const meta = stored[key];
    meta.recommendations = [
      {
        key: '4-A',
        problem: {
          contestId: 4,
          index: 'A',
          name: 'Watermelon',
          rating: 800,
          tags: ['brute force', 'math'],
          solvedCount: 100000,
        },
        reasons: [{ kind: 'tag', text: 'Тест подсветки.' }],
        url: 'https://codeforces.com/problemset/problem/4/A',
      },
    ];
    meta.recommendationIndex = 0;
    await chrome.storage.local.set({ [key]: meta });
  });
  await page.goto('https://codeforces.com/problemset?order=BY_SOLVED_DESC', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  await page.waitForSelector('#cf-coach-root', { state: 'attached', timeout: 20000 });
  await page.waitForSelector('tr.cfc-row-highlight', { timeout: 15000 });
  const highlightedRow = await page
    .locator('tr.cfc-row-highlight')
    .first()
    .innerText();
  if (!highlightedRow.includes('Watermelon') || !highlightedRow.includes('Рекомендовано')) {
    throw new Error('unexpected highlighted row: ' + highlightedRow.replace(/\n/g, ' | '));
  }
  log('problemset highlight verified:', highlightedRow.replace(/\n/g, ' | '));
  await page.screenshot({ path: path.join(SCREENSHOTS, 'problemset-highlight.png') });

  const optionsPage = await context.newPage();
  optionsPage.on('pageerror', (error) => extensionErrors.push('options: ' + error.message));
  await optionsPage.setViewportSize({ width: 1200, height: 1000 });
  await optionsPage.goto(`chrome-extension://${extensionId}/src/options/options.html`);
  await optionsPage.waitForTimeout(1200);
  await optionsPage.evaluate(() => {
    const main = document.querySelector('.opt-main');
    if (main) main.style.paddingBottom = '24px';
    const bar = document.querySelector('.opt-savebar');
    if (bar) bar.style.position = 'static';
  });
  await optionsPage.screenshot({
    path: path.join(SCREENSHOTS, 'options.png'),
    fullPage: true,
  });
  log('options screenshot saved');

  // Settings round-trip: hide the in-page panel, save, and verify it disappears.
  await optionsPage.uncheck('#show-panel');
  await optionsPage.click('#save-settings');
  await optionsPage.waitForFunction(
    () => document.querySelector('#save-status').textContent.includes('сохранены'),
    { timeout: 15000 }
  );
  await page.goto('https://codeforces.com/problemset?order=BY_SOLVED_DESC', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  await page.waitForSelector('#cf-coach-root', { state: 'attached', timeout: 20000 });
  await page.waitForTimeout(1000);
  if (await page.locator('.cfc-launcher').isVisible()) {
    throw new Error('launcher should be hidden when showPanel is disabled');
  }
  log('settings round-trip verified');

  if (extensionErrors.length) {
    throw new Error('extension errors: ' + extensionErrors.join(' | '));
  }

  log('E2E PASSED');
}

main()
  .catch((error) => {
    console.error('[e2e] FAILED:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (context) await context.close().catch(() => {});
  });
