// A long Claude Code chat that sat idle past its prompt cache says what the next message costs and offers to compact first (the draft goes out once it is done), main compacts it before the cache runs out when Settings → Claude Code says so, without a trace in the sidebar, and the compaction row keeps its sizes and its "while idle" after a reload and a relaunch.
// e2e-covers: src/components/composer/IdleCacheNotice.tsx src/components/thread/CompactionStatus.tsx src/components/harness/claude/IdleCompactRow.tsx src/components/thread/items/BlockItems.tsx
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';
import { openSettingsSection } from './fixtures/settings';
import { goToChat, standaloneNewChat } from './fixtures/sidebar';
import { claudeChatMessages, claudeTextOf } from './fixtures/claudeChat';

const HOUR = 3_600_000;
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const main = (page: Page) => page.getByRole('main');
const rows = (page: Page) => page.getByRole('complementary').locator('.thread-row');
const SIZES = '300k → 21k tokens';

// the fake CLI takes five seconds over a /compact, so the running row can be looked at
const slow = ({ claudeHome }: { claudeHome: string }) => fs.writeFileSync(path.join(claudeHome, '.fake-compact-slow'), '');

test.use({ harnesses: 'claude', seed: { uiState: { prefs: SYSTEM_THEME.prefs }, files: slow } });

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(main(page).getByText(`fake-claude: ${text}`, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
}

/** Main's own reading of every Claude Code chat's prompt cache: its last request was `ageMs` ago, on a one-hour cache. */
async function cacheAge(harness: Harness, ageMs: number) {
  await harness.app.evaluate(
    (_e, { file, age, ttl }) => {
      const ctx = (process as any).mainModule.require(file).appContext();
      for (const owner of [...ctx.store.loaded().keys()])
        ctx.service.update(owner, (p: any) => ({ ...p, cache: { at: Date.now() - age, ttlMs: ttl } }));
    },
    { file: path.resolve('electron/context/index.cjs'), age: ageMs, ttl: HOUR },
  );
}

/** Each part of a compaction's line takes one row: in a narrow chat the line breaks between them, never inside one. */
async function partsAreWhole(page: Page) {
  // looked at until it stands: once, right after its words were read, the row was gone for a moment (the chat had just been opened)
  await expect(async () => {
    const heights = await main(page)
      .locator('.divider-parts > *')
      .evaluateAll((parts) => parts.map((part) => Math.round(part.getBoundingClientRect().height)));
    expect(heights.length).toBeGreaterThan(1);
    expect(Math.max(...heights)).toBeLessThan(26);
  }).toPass({ timeout: 10_000 });
}

const compactions = (h: Harness) => claudeChatMessages(h).filter((m) => claudeTextOf(m) === '/compact').length;

test('the line above the box offers to compact a long idle chat, and the draft goes out once, after the compaction', async ({
  page,
  harness,
}) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await send(page, 'long work CTXOVER');
  await cacheAge(harness, 2 * HOUR);
  await composer(page).fill('and then fix the tests');
  const line = page.locator('[data-idle-cache-notice]');
  await expect(line).toContainText(/Next message re-reads about 300k tokens\./);
  await shootBoth(page, harness.app, 'idle-cache-notice');
  await line.getByRole('button', { name: 'Compact first' }).click();
  // the running row, then the sizes
  await expect(main(page).getByText('Compacting context')).toBeVisible();
  // one running line, not a thinking one beside it
  await expect(main(page).getByText(/^Thinking/)).toHaveCount(0);
  await shootBoth(page, harness.app, 'idle-compact-running');
  await expect(main(page).locator('.divider-label')).toContainText('Context compacted', { timeout: 30_000 });
  await expect(main(page).locator('.compaction-sizes')).toHaveText(SIZES);
  // the draft went out once and the box is empty (the person pressed the button, so their /compact shows, as when they type it)
  await expect(main(page).getByText('fake-claude: and then fix the tests', { exact: true })).toBeVisible();
  expect(claudeChatMessages(harness).filter((m) => claudeTextOf(m).includes('and then fix the tests'))).toHaveLength(1);
  await expect(composer(page)).toHaveText('');
  await expect(line).toHaveCount(0);
  await main(page).locator('.divider-label').scrollIntoViewIfNeeded();
  await partsAreWhole(page);
  await shootBoth(page, harness.app, 'idle-compact-done');
});

test('dismissing the line says nothing more for this chat', async ({ page, harness }) => {
  await send(page, 'another long one CTXOVER');
  await cacheAge(harness, 2 * HOUR);
  const line = page.locator('[data-idle-cache-notice]');
  await expect(line).toBeVisible();
  await line.getByRole('button', { name: 'Dismiss' }).click();
  await expect(line).toHaveCount(0);
});

test.describe('with the setting on', () => {
  test.use({ seed: { files: slow, uiState: { prefs: { ...SYSTEM_THEME.prefs, compactIdleChats: true, notifyOnComplete: 'always' } } } });

  test('main compacts a chat nobody is in before its cache runs out, and leaves no trace but the row', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1100, height: 760 });
    const shown: string[] = [];
    await harness.app.evaluate(({ Notification }) => {
      (globalThis as any).__notes = [];
      Notification.prototype.show = function (this: any) {
        (globalThis as any).__notes.push(this.title);
      };
    });
    await send(page, 'cold work CTXOVER');
    const cold = (await page.locator('.thread-view[data-thread-id]').getAttribute('data-thread-id'))!;
    // a second chat on the screen: the first sits idle behind it
    await standaloneNewChat(page).click();
    await send(page, 'the other chat');
    // both rows carry the helper's title, the first words faded out of them
    const order = ['Fake chat title', 'Fake chat title'];
    await expect(rows(page)).toHaveText(order);
    // the two turns above were notified; from here on nothing may be
    await harness.app.evaluate(() => {
      (globalThis as any).__notes = [];
    });
    // the first chat's cache runs out in forty seconds: main compacts it within its next look
    await cacheAge(harness, HOUR - 40_000);
    await expect.poll(() => compactions(harness), { timeout: 60_000 }).toBe(1);
    // the compaction runs five seconds in the fake; nothing marks the chat, moves it or changes its line
    await expect(rows(page).first()).toBeVisible();
    await page.waitForTimeout(7000);
    await expect(rows(page)).toHaveText(order);
    await expect(page.getByRole('complementary').locator('.row-dot.unread')).toHaveCount(0);
    shown.push(...(await harness.app.evaluate(() => (globalThis as any).__notes as string[])));
    expect(shown).toEqual([]);
    // opened, the chat shows the row that says so, with its sizes, and no command of the person's
    // both rows carry the helper's one title, and a list read anew ranks the compacted chat by its transcript's own time
    // (docs/idle-compaction.md): the chat is told by its id, not by its place
    const open = async () => {
      const view = page.locator('.thread-view[data-thread-id]');
      await expect(rows(page)).toHaveCount(2);
      await goToChat(page, page.getByRole('complementary').locator(`.thread-row[data-sidebar-chat=${JSON.stringify(cold)}]`));
      await expect(view).toHaveAttribute('data-thread-id', cold);
      await expect(main(page).getByText('fake-claude: cold work CTXOVER', { exact: true })).toBeVisible();
      await expect(main(page).locator('.divider-label')).toContainText('Context compacted while idle');
      await expect(main(page).locator('.compaction-sizes')).toHaveText(SIZES);
      await expect(main(page).getByText('/compact', { exact: true })).toHaveCount(0);
      await expect(main(page).getByText('local-command-caveat')).toHaveCount(0);
      await partsAreWhole(page);
      // the answer is still the last thing in view, so its buttons stay without a hover
      await expect(main(page).locator('.message-actions').last()).toHaveCSS('opacity', '1');
      // read back, the compaction is part of the finished turn before it: the answer and the row stay in view all the same
      await expect(main(page).getByRole('button', { name: /^Worked for/ })).toHaveCount(0);
      // and the command nobody typed is no turn that was cut off, with a Retry
      await expect(main(page).getByRole('button', { name: /^(Stopped|Retry)/ })).toHaveCount(0);
    };
    await open();
    await shootBoth(page, harness.app, 'idle-compact-automatic');
    // the same after a reload of the window, and after a relaunch of the app
    await page.reload();
    await open();
    await shootBoth(page, harness.app, 'idle-compact-automatic-reloaded');
    await harness.relaunch();
    page = harness.page;
    await open();
    expect(compactions(harness)).toBeLessThanOrEqual(1);
  });
});

test('Settings → Claude Code has the switch, off until turned on', async ({ page, harness }) => {
  await page.getByRole('button', { name: 'Open profile menu' }).click();
  await page.getByRole('menuitem', { name: /^Settings/ }).click();
  await openSettingsSection(page, 'claude');
  await page.locator('.settings-tabs').getByText('Advanced').click();
  const row = page.locator('.settings-row', { hasText: 'Compact long idle chats before their cache expires' });
  await expect(row).toBeVisible();
  const toggle = row.getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await shootBoth(page, harness.app, 'idle-compact-setting');
});
