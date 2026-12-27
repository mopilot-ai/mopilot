// Reading a chat: a question drawn with its inline Markdown and answered with the agent's own words; Read aloud (with a
// stand-in for the system voice); Line height and Chat width; and a long chat opened again where it was left.
// Runs against fake-claude.mjs (ASKMD, AFTERTOOLHOLD).
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';
import { chooseSetting, openSettingsSection, settingsEntry } from './fixtures/settings';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });
test.setTimeout(5 * 60_000);

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const main = (page: Page) => page.getByRole('main');
const current = (page: Page) => page.locator('[data-sidebar-chat][aria-current="page"]').first();
const row = (page: Page, id: string) => page.locator(`[data-sidebar-chat="${id}"]`).first();
const newChat = (page: Page) => page.getByRole('complementary').getByRole('button', { name: 'New chat' }).first().click();

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

const idle = (page: Page) => expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 60_000 });

/** A system voice that says nothing: what it was given is kept on the window. */
const standInVoice = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { said: string[]; cancels: number };
    w.said = [];
    w.cancels = 0;
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (u: { text: string }) => w.said.push(u.text),
        cancel: () => w.cancels++,
        getVoices: () => [{ voiceURI: 'stand-in', name: 'Stand-in', lang: 'en-US' }],
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: class {
        constructor(public text: string) {}
      },
    });
  });
const said = (page: Page) => page.evaluate(() => (window as unknown as { said: string[] }).said);

async function openSettings(page: Page, section: string) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await openSettingsSection(page, section);
}
const leaveSettings = (page: Page) => page.getByText('Back to app', { exact: true }).click();

/** How far the transcript is from its end. */
const fromEnd = (page: Page) =>
  main(page)
    .locator('.thread-scroll')
    .evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
/**
 * Where the reader is: the first whole paragraph of a reply in view, and how far under the view's top it starts. The scroller's own number is
 * no measure of that: it also moves with a turn far above that is drawn on one visit and a placeholder of about its height on the next.
 */
const firstSeen = (page: Page) =>
  main(page)
    .locator('.thread-scroll')
    .evaluate((el) => {
      const { top } = el.getBoundingClientRect();
      const first = [...el.querySelectorAll('.md p')].find((p) => p.getBoundingClientRect().top >= top);
      return { text: first?.textContent, under: first ? Math.round(first.getBoundingClientRect().top - top) : 0 };
    });
/** How far that paragraph is from where it was, or that it is not drawn. Another one may be the first in view after a move of one pixel. */
const movedFrom = (page: Page, was: Awaited<ReturnType<typeof firstSeen>>) =>
  main(page)
    .locator('.thread-scroll')
    .evaluate((el, was) => {
      const { top } = el.getBoundingClientRect();
      const same = [...el.querySelectorAll('.md p')].filter((p) => p.textContent === was.text);
      const moved = same.map((p) => Math.abs(Math.round(p.getBoundingClientRect().top - top) - was.under));
      return moved.length ? Math.min(...moved) : `“${was.text}” is not drawn`;
    }, was);

test('a question with Markdown, a reply read aloud, line height and width, and coming back where you left off', async ({ harness }) => {
  const { page, app } = harness;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 950));
  await standInVoice(page);
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();

  // 1. the question
  await send(page, 'ASKMD now');
  const card = main(page).locator('.question-card');
  await expect(card.locator('.question-title code')).toHaveText('npm test');
  await expect(card.locator('.question-title strong')).toHaveText('now');
  await expect(card.locator('.question-option-label strong')).toHaveText('Yes');
  await expect(card.locator('.question-option-desc code')).toHaveText('npm test');
  await expect(card.locator('.question-option-desc')).toHaveText('Runs npm test, see the docs');
  await expect(card.locator('.question-option-label').nth(1)).toHaveText('1. Later');
  await shootBoth(page, app, 'question-markdown');
  await card.locator('.question-option-desc').click();
  await expect(card).toHaveCount(0);
  const answered = () => harness.claudeLog().find((e) => e.kind === 'question') as { response?: unknown } | undefined;
  await expect.poll(() => JSON.stringify(answered()?.response ?? null)).toContain('"Run `npm test` **now**?":"**Yes**, run it"');
  await expect(main(page).locator('.answered-question')).toHaveText('Run npm test now?');
  await idle(page);

  // 2. read aloud
  await send(page, 'First part to read.\n\nSecond `part` here.\n\n```sh\nrm -rf build\n```\n\nThird part.');
  await idle(page);
  const last = main(page).locator('.turn.last');
  await last.getByRole('button', { name: 'Read aloud' }).click();
  await expect.poll(() => said(page)).toEqual(['fake-claude: First part to read.']);
  await expect(last.locator('[data-reading]')).toHaveText('fake-claude: First part to read.');
  await shootBoth(page, app, 'read-aloud');
  await last.getByRole('button', { name: 'Speed and voice' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Stand-in' })).toBeVisible();
  await shootBoth(page, app, 'read-aloud-menu');
  await page.keyboard.press('Escape');
  await last.getByRole('button', { name: 'Pause reading' }).click();
  await expect(last.getByRole('button', { name: 'Continue reading' })).toBeVisible();
  await last.getByRole('button', { name: 'Stop reading' }).click();
  await expect(main(page).locator('[data-reading]')).toHaveCount(0);
  await last.getByRole('button', { name: 'Read aloud' }).click();
  await expect(last.locator('[data-reading]')).toHaveCount(1);
  const chat = (await current(page).getAttribute('data-sidebar-chat'))!;
  const cancels = () => page.evaluate(() => (window as unknown as { cancels: number }).cancels);
  const before = await cancels();
  await newChat(page);
  await expect.poll(cancels).toBeGreaterThan(before);
  await row(page, chat).click();
  await expect(main(page).locator('.turn.last').getByRole('button', { name: 'Read aloud' })).toBeVisible();
  await expect(main(page).locator('[data-reading]')).toHaveCount(0);

  // 3. line height and width, on a long chat
  for (const part of ['Alpha', 'Beta']) {
    await send(page, Array.from({ length: 30 }, (_, i) => `${part} paragraph ${i}.`).join('\n\n'));
    await idle(page);
  }
  const paragraph = main(page).locator('.turn.last .md p').first();
  const column = main(page).locator('.thread-column');
  const box = main(page).locator('.composer-wrap');
  const measure = async () => ({
    line: await paragraph.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight)),
    column: (await column.boundingBox())!.width,
    box: (await box.boundingBox())!.width,
  });
  const normal = await measure();
  expect(normal.column).toBeCloseTo(736, 0);
  await openSettings(page, 'appearance');
  await page.getByRole('button', { name: 'Advanced' }).click();
  await chooseSetting(page, 'Line height', 'Relaxed');
  await chooseSetting(page, 'Chat width', 'Wide');
  await shootBoth(page, app, 'reading-settings');
  await openSettingsSection(page, 'general');
  const leftOff = page.locator('.settings-row', { hasText: 'Open chats where you left off' });
  await leftOff.getByRole('switch').click();
  await expect(leftOff.getByRole('switch')).toBeChecked();
  await leftOff.scrollIntoViewIfNeeded();
  await shootBoth(page, app, 'left-off-setting');
  await leaveSettings(page);
  await expect.poll(async () => (await measure()).column).toBeGreaterThan(normal.column + 40);
  const wide = await measure();
  expect(wide.line).toBeGreaterThan(normal.line);
  expect(wide.box).toBeGreaterThan(normal.box + 40);
  await shootBoth(page, app, 'relaxed-wide');

  // 4. left in the middle, a reply arrives meanwhile, and it opens where it was. In a window this low the turn it was left in is not
  // among those the chat opens with, so it is drawn on the way there
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 760));
  await send(page, 'AFTERTOOLHOLD then answer');
  await expect(main(page).getByText('AFTERTOOLHOLD then answer').first()).toBeVisible();
  await expect.poll(() => fromEnd(page)).toBeLessThan(80);
  await main(page).locator('.thread-scroll').hover();
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, -600);
      return fromEnd(page);
    })
    .toBeGreaterThan(1200);
  // the app keeps where the wheel's scroll ends, which on a busy machine takes longer: read once it stands still
  let left = await firstSeen(page);
  let same = 0;
  await expect
    .poll(
      async () => {
        const at = await firstSeen(page);
        same = at.text === left.text && at.under === left.under ? same + 1 : 0;
        left = at;
        return same;
      },
      { intervals: [300] },
    )
    .toBeGreaterThanOrEqual(2);
  expect(left.text).toMatch(/(Alpha|Beta) paragraph \d+\.$/);
  await newChat(page);
  await expect(main(page).locator('.question-card, .turn')).toHaveCount(0);
  harness.releaseClaudeCommand();
  await expect(row(page, chat).getByRole('img', { name: /running|working/i })).toHaveCount(0);
  await page.waitForTimeout(3000);
  await row(page, chat).click();
  await expect.poll(() => movedFrom(page, left), { timeout: 15_000 }).toBeLessThan(12);
  expect(await fromEnd(page)).toBeGreaterThan(800);
  await shootBoth(page, app, 'left-off');
  expect(await movedFrom(page, left), 'and it stays there').toBeLessThan(12);
});
