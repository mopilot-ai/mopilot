// The chats that need you, in the real app: a Codex approval, a Claude Code question and a turn that finishes after the
// person moved on are counted on the bell and the Dock icon and listed in the activity view; each opens its chat from
// there and leaves the list once answered or seen. Only the turn that ended elsewhere raises a system notification.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const newChat = (page: Page) => page.locator('.sidebar-nav [aria-label="New chat"]');
const bell = (page: Page) => page.getByRole('button', { name: 'View activity', exact: true });
const count = (page: Page) => page.locator('.bell-count');
const entry = (page: Page, kind: string) => page.locator(`.priority-card[data-attention="${kind}"]`);

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

async function pickClaude(page: Page) {
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();
}

test.use({ harnesses: 'both' });

test('approval, question and an unwatched finish: counted, listed, opened and cleared', async ({ harness, page }, info) => {
  // the person is at the Mac with the window focused, whatever the runner's own idle time and focus say; banners and the
  // Dock count are recorded rather than shown
  await harness.app.evaluate(({ app, BrowserWindow, Notification, powerMonitor }) => {
    const g = globalThis as any;
    g.__shown = [];
    g.__badge = 0;
    powerMonitor.getSystemIdleTime = () => 0;
    BrowserWindow.prototype.isFocused = () => true;
    BrowserWindow.getFocusedWindow = () => BrowserWindow.getAllWindows()[0] ?? null;
    Notification.prototype.show = function (this: any) {
      g.__shown.push(this.body);
    };
    const badge = app.setBadgeCount.bind(app);
    app.setBadgeCount = (n?: number) => {
      g.__badge = n ?? 0;
      return badge(n);
    };
  });
  const badge = () => harness.app.evaluate(() => (globalThis as any).__badge as number);
  const banners = () => harness.app.evaluate(() => (globalThis as any).__shown as string[]);
  /** Main's own list, by kind: what a failure here shows is which entry stayed. */
  const listed = () => page.evaluate(async () => (await (window as any).native.attention.list()).map((i: any) => i.kind as string));

  await send(page, 'APPROVECMD tidy the build folder');
  await expect(page.locator('.approval-card')).toBeVisible();
  await newChat(page).click();
  await expect(count(page)).toHaveText('1');

  await pickClaude(page);
  await send(page, 'ASKMULTI which files');
  await expect(page.locator('.question-card')).toBeVisible();
  await newChat(page).click();
  await expect(count(page)).toHaveText('2');

  await pickClaude(page);
  await send(page, 'AFTERTOOLHOLD summarize the repo');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await newChat(page).click();
  // both cards were raised while their chats were on screen: neither was a banner
  expect(await banners()).toEqual([]);
  harness.releaseClaudeCommand();
  await expect(count(page)).toHaveText('3');
  await expect.poll(badge).toBe(3);
  await expect.poll(async () => (await banners()).length).toBe(1);
  await page.screenshot({ path: info.outputPath('1-bell-count.png') });

  await bell(page).click();
  await expect(page.locator('.priority-card[data-attention]')).toHaveCount(3);
  await expect(entry(page, 'approval')).toContainText('Needs your approval');
  await expect(entry(page, 'question')).toContainText('Has a question');
  await expect(entry(page, 'finished')).toContainText('fake-claude: AFTERTOOLHOLD summarize the repo');
  await page.screenshot({ path: info.outputPath('2-activity-list.png') });

  await entry(page, 'approval').click();
  await expect(page.locator('.approval-card')).toBeVisible();
  await expect(count(page)).toHaveText('3');
  await page.screenshot({ path: info.outputPath('3-opened-approval.png') });
  await page
    .locator('.approval-card')
    .getByRole('button', { name: /Allow once/ })
    .click();
  // the approved turn runs to its end on screen, so it leaves nothing behind
  await expect(page.getByRole('main').getByText(/\[command: ran\]/)).toBeVisible();
  await expect.poll(listed).toEqual(['question', 'finished']);
  await expect(count(page)).toHaveText('2');

  await entry(page, 'question').click();
  const question = page.locator('.question-card');
  await question.getByRole('button', { name: 'a.ts', exact: true }).click();
  await question.getByRole('button', { name: /^Submit/ }).click();
  await expect(page.getByRole('main').getByText(/\[answers: /)).toBeVisible();
  await expect.poll(listed).toEqual(['finished']);
  await expect(count(page)).toHaveText('1');

  await entry(page, 'finished').click();
  await expect(page.getByRole('main').getByText(/fake-claude: AFTERTOOLHOLD summarize the repo/)).toBeVisible();
  await expect(count(page)).toHaveCount(0);
  await expect.poll(badge).toBe(0);
  await expect(page.locator('.priority-card[data-attention]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('4-all-clear.png') });
});
