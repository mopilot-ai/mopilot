// CUJ reply-message (flag chat.replyToMessage), on Codex, Claude Code and an ACP agent (a fake Kimi): Reply on a reply quotes it into the composer under the agent's name, ahead of the words; the sent message draws the quote, and the button beside it goes back to what it quotes.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

test.use({ harnesses: 'both', acp: { kimi: {} }, seed: { uiState: SYSTEM_THEME } });

for (const [harness, model, prefix] of [
  ['Codex', null, 'fake-codex'],
  ['Claude Code', 'Fake Sonnet', 'fake-claude'],
  ['Kimi', null, 'fake-acp'],
] as const)
  test(`reply to a whole message on ${harness}, and its quote jumps back`, async ({ page, harness: run }) => {
    if (harness !== 'Codex') {
      await openHarnessList(page);
      await page.locator('.hp-harnesses .hp-row', { hasText: harness }).click();
      const row = page.locator('.hp-models .menu-item', model ? { hasText: model } : {}).first();
      if (model || (await row.count())) await row.click();
    }
    await send(page, 'alpha question');
    const reply = transcript(page).getByText(`${prefix}: alpha question`, { exact: true });
    await expect(reply).toBeVisible();
    await reply.hover();
    await page.locator('.message-actions').getByRole('button', { name: 'Reply' }).click();
    await expect(composer(page)).toContainText(`${prefix}: alpha question`);
    await composer(page).pressSequentially('why that');
    await shootBoth(page, run.app, 'reply-quoted');
    // undo takes back typed words and leaves the quote, and typing after it still lands under the quote
    await composer(page).press('ControlOrMeta+z');
    await expect(composer(page)).not.toContainText('why that');
    await expect(composer(page)).toContainText(`${prefix}: alpha question`);
    await composer(page).fill('');
    await reply.hover();
    await page.locator('.message-actions').getByRole('button', { name: 'Reply' }).click();
    await composer(page).pressSequentially('why that');
    // a line ended in the browser and taken back leaves the words below the quote
    await composer(page).press('Shift+Enter');
    await composer(page).press('Backspace');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const quote = transcript(page).locator('.user-quote-row .user-quote');
    // the words typed after Reply are their own, not part of the quote: the caret landed after it
    await expect(quote).toHaveText(new RegExp(`^${harness}[^\\n]*:\\n${prefix}: alpha question$`));
    await transcript(page).getByRole('button', { name: 'Show quoted message' }).click();
    // the quoted message is loaded: the jump finds it and says nothing
    await expect(page.getByText("Couldn't find the quoted message.")).toHaveCount(0);
    await expect(reply.first()).toBeInViewport();
  });
