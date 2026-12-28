// The window stays responsive with six terminals printing and three chats running, the load that freezes other agent apps on Windows (docs/unit-coverage.md#windows-e2e): while every terminal prints continuously, typing in the composer and switching terminal tabs keep the renderer's long tasks, frame gaps and keydown-to-paint times inside the budgets below, and every shell still answers once its output stops. Fake harnesses; reports numbers only.
// e2e-runner: windows — the Windows lane's performance guard: no Mac or Linux run reaches it unless it is named (scripts/e2e-own-runner.mjs WINDOWS_ONLY_SPEC)
// e2e-lane: windows — a core journey the release runs on Windows (scripts/e2e-own-runner.mjs WINDOWS_LANE_SPEC)
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { jankBetween, now, observe, stats } from './fixtures/ownerProfile';
import { standaloneNewChat } from './fixtures/sidebar';

const TERMINALS = 6;
const CHATS = 3;
const KEYS = 'the quick brown fox jumps over the lazy dog';
/**
 * What counts as frozen. Generous on purpose: a hosted runner has no GPU and four cores, and the guard is for a window
 * that stops answering for seconds, not for a slower frame. Tighten from the numbers each run prints.
 */
const BUDGET = {
  /** keydown to the paint after it */
  keyP95Ms: 250,
  keyMaxMs: 1000,
  /** the longest gap between two animation frames, and the 95th percentile of them */
  frameGapMaxMs: 1500,
  frameP95Ms: 100,
  /** the longest single long task, and all of them together as a share of the measured window */
  longTaskMaxMs: 1000,
  longTaskShare: 0.35,
  /** a shell answers once its output stops */
  shellAnswerMs: 15_000,
} as const;

const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const stop = (page: Page) => page.getByRole('button', { name: 'Stop', exact: true });
const panel = (page: Page) => page.locator('.bottom-panel');
const shown = (page: Page) => panel(page).locator('.term-view:visible');

/** A line printer each terminal runs: about 400 coloured lines a second until Ctrl-C, or until the file it is given appears. */
function writeFlood(dir: string) {
  const file = path.join(dir, 'flood.cjs');
  fs.writeFileSync(
    file,
    "const fs = require('node:fs');\nlet n = 0;\nsetInterval(() => {\n  if (fs.existsSync(process.argv[2])) process.exit(0);\n  for (let i = 0; i < 4; i++) process.stdout.write(`\\x1b[3${n % 7}m${String(n++).padStart(8, '0')} ${'#'.repeat(90)}\\x1b[0m\\r\\n`);\n}, 10);\n",
  );
  return file;
}

/** The command line that runs `script` with this Node in the terminal's shell (PowerShell on Windows, sh or zsh elsewhere), until `stop` appears. */
const floodLine = (script: string, stop: string) =>
  process.platform === 'win32' ? `& '${process.execPath}' '${script}' '${stop}'` : `'${process.execPath}' '${script}' '${stop}'`;

/** View → Toggle Terminal, as the menu (⌃`) does it. */
async function openTerminal(h: Harness) {
  await h.app.evaluate(({ Menu }) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const i of items) {
        if (i.label === 'Toggle Terminal') return i;
        const sub = i.submenu && find(i.submenu.items);
        if (sub) return sub;
      }
    };
    find(Menu.getApplicationMenu()!.items)!.click();
  });
  await expect(panel(h.page).locator('.bottom-tab')).toHaveCount(1);
}

async function startChat(page: Page, n: number) {
  if (n > 0) await standaloneNewChat(page).click();
  await expect(home(page)).toBeVisible();
  await composer(page).fill(`SLOW chat ${n}`);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(stop(page)).toBeVisible();
}

test('six printing terminals and three running chats keep the window responsive', async ({ harness }, testInfo) => {
  test.setTimeout(6 * 60_000);
  const { page, dir } = harness;
  // an empty HOME would make zsh start its first-run setup menu instead of a prompt
  for (const f of ['.zshrc', '.bashrc', '.bash_profile']) fs.writeFileSync(path.join(dir, 'home', f), '');
  const flood = writeFlood(dir);
  await observe(page);

  for (let n = 0; n < CHATS; n++) await startChat(page, n);

  await openTerminal(harness);
  for (let n = 1; n < TERMINALS; n++) await panel(page).getByTitle('New terminal').click();
  const tabs = panel(page).locator('.bottom-tab');
  await expect(tabs).toHaveCount(TERMINALS);
  for (let n = 0; n < TERMINALS; n++) {
    await tabs.nth(n).click();
    await shown(page).click();
    await page.keyboard.type(floodLine(flood, path.join(dir, `stop-${n}`)));
    await page.keyboard.press('Enter');
  }
  // every terminal is printing before the window is measured
  for (let n = 0; n < TERMINALS; n++) {
    await tabs.nth(n).click();
    await expect(
      shown(page)
        .locator('.xterm-rows > div', { hasText: /\d{8} #{20}/ })
        .first(),
    ).toBeVisible({ timeout: 30_000 });
  }

  // measured: typing in the composer, then switching through the terminals, each switch drawing a tab that kept printing hidden
  // only the keys typed from here count: the commands typed into the terminals above are not the measure
  await page.evaluate(() => (window as any).__jank.keys.splice(0));
  const from = await now(page);
  await page.evaluate(() => (window as any).__frames.start());
  await composer(page).click();
  await page.keyboard.type(KEYS, { delay: 60 });
  for (let round = 0; round < 2; round++)
    for (let n = 0; n < TERMINALS; n++) {
      await tabs.nth(n).click();
      await page.waitForTimeout(250);
    }
  await composer(page).click();
  await page.keyboard.type(KEYS, { delay: 60 });
  const frames: number[] = await page.evaluate(() => (window as any).__frames.stop());
  const to = await now(page);
  const keys: number[] = await page.evaluate(() => (window as any).__jank.keys.splice(0));
  const jank = await jankBetween(page, from, to);

  const windowMs = to - from;
  const report = {
    terminals: TERMINALS,
    chats: CHATS,
    windowMs: Math.round(windowMs),
    keys: stats(keys.map(Math.round)),
    frames: stats(frames.map(Math.round)),
    longtasks: { ...jank.longtasks, share: Math.round((1000 * jank.longtasks.totalMs) / windowMs) / 1000 },
    longestFrames: jank.loaf,
    budget: BUDGET,
  };
  // numbers only, so the release repository's public log can say how close a run came
  console.log(`[perf-terminals-windows] ${JSON.stringify(report)}`);
  await testInfo.attach('perf-terminals-windows.json', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });

  expect(keys.length, 'every key was measured').toBeGreaterThanOrEqual(2 * KEYS.length);
  expect.soft(report.keys.p95!, 'keydown-to-paint p95').toBeLessThanOrEqual(BUDGET.keyP95Ms);
  expect.soft(report.keys.max!, 'slowest keydown-to-paint').toBeLessThanOrEqual(BUDGET.keyMaxMs);
  expect.soft(report.frames.p95!, 'frame interval p95').toBeLessThanOrEqual(BUDGET.frameP95Ms);
  expect.soft(report.frames.max!, 'longest frame gap').toBeLessThanOrEqual(BUDGET.frameGapMaxMs);
  expect.soft(jank.longtasks.maxMs, 'longest long task').toBeLessThanOrEqual(BUDGET.longTaskMaxMs);
  expect.soft(report.longtasks.share, 'share of the window in long tasks').toBeLessThanOrEqual(BUDGET.longTaskShare);

  // the chats kept running through it (an empty composer shows Stop again)
  await composer(page).fill('');
  await expect(stop(page)).toBeVisible();

  // every shell answers once its output stops: typed again until it does, since a shell may drop what was typed while it was busy
  const answers = (n: number) =>
    expect(async () => {
      await shown(page).click();
      await page.keyboard.type(`echo calm-${n}`);
      await page.keyboard.press('Enter');
      await expect(
        shown(page)
          .locator('.xterm-rows > div', { hasText: new RegExp(`^\\s*calm-${n}\\s*$`) })
          .first(),
      ).toBeVisible({
        timeout: 2_000,
      });
    }).toPass({ timeout: BUDGET.shellAnswerMs });
  for (let n = 1; n < TERMINALS; n++) {
    fs.writeFileSync(path.join(dir, `stop-${n}`), '');
    await tabs.nth(n).click();
    await answers(n);
  }
  // and the first is interrupted as a person would, with Ctrl-C in the terminal
  await tabs.nth(0).click();
  await shown(page).click();
  await page.keyboard.press('Control+C');
  await answers(0);
});
