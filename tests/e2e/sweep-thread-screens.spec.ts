// Bug bash, transcript: moving around a long chat (wide table, scroll to bottom, prompt search, keys, bookmark), and the approval, form and failed-turn controls, each press checked where it lands.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';
import { SYSTEM_THEME } from './fixtures/shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const card = (page: Page) => page.locator('.approval-card');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

async function claude(page: Page) {
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).first().click();
}

const COLUMNS = Array.from({ length: 14 }, (_, i) => `column_heading_number_${i}`);
const WIDE = `| ${COLUMNS.join(' | ')} |\n|${' --- |'.repeat(COLUMNS.length)}\n| ${COLUMNS.join(' | ')} |`;
const tall = (name: string) => `${name} prompt\n\n${Array.from({ length: 30 }, (_, i) => `${name} line ${i}`).join('\n\n')}`;

test.use({ harnesses: 'both', seed: { uiState: SYSTEM_THEME } });

test('a long chat: wide table, scroll to bottom, prompt search, Option+arrows, bookmark', async ({ page }) => {
  // the outline appears from the fourth prompt
  const prompts = ['alpha', 'bravo', 'delta', 'charlie'];
  for (const [i, name] of prompts.entries()) {
    await send(page, i ? tall(name) : `${tall(name)}\n\n${WIDE}`);
    // older turns leave the DOM, so the newest reply says the turn ended
    await expect(transcript(page).getByText(`${name} line 29`).last()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  }
  const mine = (name: string) => transcript(page).locator('.user-message', { hasText: `${name} prompt` });
  const latest = page.getByRole('button', { name: 'Scroll to bottom' });

  await test.step('Search prompts jumps to the picked prompt', async () => {
    await page.getByRole('button', { name: 'Search prompts' }).click();
    const field = page.getByRole('textbox', { name: 'Search prompts' });
    await field.fill('alpha');
    await field.press('Enter');
    await expect(mine('alpha')).toBeInViewport();
  });

  await test.step('the wide table scrolls sideways', async () => {
    const table = transcript(page).locator('table').first();
    await table.scrollIntoViewIfNeeded();
    const scrolled = () =>
      table.evaluate((node) => {
        for (let at: Element | null = node; at; at = at.parentElement) if (at.scrollLeft > 0) return at.scrollLeft;
        return 0;
      });
    await table.hover();
    await page.mouse.wheel(600, 0);
    await expect.poll(scrolled).toBeGreaterThan(0);
  });

  await test.step('Scroll to bottom returns to the newest answer', async () => {
    await latest.click();
    await expect(latest).toHaveCount(0);
    await expect(transcript(page).getByText('charlie line 29').last()).toBeInViewport();
  });

  await test.step('Option+Up and Option+Down step between prompts', async () => {
    await transcript(page).getByText('charlie line 29').last().click();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(mine('charlie')).toBeInViewport();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(mine('delta')).toBeInViewport();
    await page.keyboard.press('Alt+ArrowDown');
    await expect(mine('charlie')).toBeInViewport();
  });

  await test.step('a message is bookmarked from the outline', async () => {
    const outline = page.getByRole('navigation', { name: 'Conversation messages' }).or(page.locator('.turn-navigation'));
    const mark = outline.getByRole('button', { name: /^Jump to message 1[:,]/ });
    // a scroll still on its way closes the preview, so hover until it stays open
    await expect(async () => {
      await page.mouse.move(0, 0);
      await mark.hover();
      await page.getByRole('button', { name: 'Bookmark message' }).click({ timeout: 2000 });
    }).toPass();
    await expect(outline.getByRole('button', { name: /^Jump to message 1, bookmarked/ })).toHaveCount(1);
  });
});

test('approval cards on Codex: a broader grant from the menu, and Stop chat under the card', async ({ page, harness }) => {
  const decisions = () =>
    JSON.stringify(
      harness
        .codexLog()
        .filter((e) => e.method === null && e.response?.result?.decision !== undefined)
        .map((e) => e.response!.result.decision),
    );

  await send(page, 'APPROVECMD one');
  await card(page).getByRole('button', { name: 'Approval options' }).click();
  await page
    .getByRole('menuitem')
    .or(page.locator('.menu-item'))
    .filter({ hasText: /Allow (for this session|similar)/ })
    .first()
    .click();
  await expect.poll(decisions).toMatch(/acceptForSession|approved_for_session|acceptWithExecpolicyAmendment/);
  await expect(card(page)).toHaveCount(0);

  await send(page, 'APPROVECMD two');
  await page.getByRole('button', { name: 'Stop chat' }).click();
  // the fake does not withdraw its own request, as the app-server does: the press is checked where it lands
  await expect.poll(() => harness.codexLog().filter((e) => e.method === 'turn/interrupt').length).toBeGreaterThan(0);
});

test('approval and form cards on Claude Code: note with Enter, two queued cards, a declined form', async ({ page, harness }) => {
  await claude(page);

  await test.step('a denial note sent with Enter reaches Claude', async () => {
    await send(page, 'RUNCMD noted');
    const note = card(page).getByRole('textbox', { name: 'Denial note' });
    await note.fill('run the other one');
    await note.press('Enter');
    await expect(transcript(page)).toContainText('[command: declined]');
    await expect.poll(() => JSON.stringify(harness.claudeLog())).toContain('run the other one');
    await expect(card(page)).toHaveCount(0);
  });

  await test.step('two approvals queue and are answered one by one', async () => {
    await send(page, 'ASKPAIR now');
    await expect(page.locator('.approval-queue')).toContainText('1 more waiting');
    await card(page).getByRole('button', { name: /^Deny/ }).click();
    await expect(page.locator('.approval-queue').getByText('more waiting')).toHaveCount(0);
    await card(page).getByRole('button', { name: /^Deny/ }).click();
    await expect(card(page)).toHaveCount(0);
  });

  await test.step('an MCP form is declined', async () => {
    await send(page, 'ELICIT please');
    await expect(page.getByText('fake-mcp needs input')).toBeVisible();
    await card(page).getByRole('button', { name: 'Decline' }).click();
    await expect(card(page)).toHaveCount(0);
    await expect
      .poll(() => JSON.stringify(harness.claudeLog().filter((e: { kind?: string }) => e.kind === 'elicitation')))
      .toContain('decline');
  });
});

test('a failed turn’s Request log opens the log for this chat', async ({ page }) => {
  await send(page, 'OVERLOADED now');
  await transcript(page).locator('.turn-error').getByRole('button', { name: 'Request log' }).click();
  await expect(page.getByRole('heading', { name: /request log/i })).toBeVisible();
});
