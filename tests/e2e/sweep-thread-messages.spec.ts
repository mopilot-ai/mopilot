// Bug bash, transcript: every message and code-block action, find in chat, and Edit on a message with a pasted picture, on Codex, Claude Code and an ACP agent (a fake Kimi).
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';
import { SYSTEM_THEME } from './fixtures/shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const send = async (page: Page) => page.getByRole('button', { name: 'Send', exact: true }).click();

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXxqIaAP2tD/GhNZBXAAAAAElFTkSuQmCC';
const CODE = 'const answer = 42;';
const ASKED = `markers please\n\n\`\`\`js\n${CODE}\n\`\`\`\n\n| one | two |\n| --- | --- |\n| 1 | 2 |`;

test.use({
  harnesses: 'both',
  acp: { kimi: { image: true }, opencode: { image: true } },
  seed: { uiState: SYSTEM_THEME },
});

for (const [harness, model, prefix] of [
  ['Codex', null, 'fake-codex'],
  ['Claude Code', 'Fake Sonnet', 'fake-claude'],
  ['Kimi', null, 'fake-acp'],
  ['OpenCode', null, 'fake-acp'],
] as const)
  test(`message actions on ${harness}`, async ({ page, harness: run }) => {
    const clip = () => run.app.evaluate(({ clipboard }) => clipboard.readText());
    if (harness !== 'Codex') {
      await openHarnessList(page);
      await page.locator('.hp-harnesses .hp-row', { hasText: harness }).click();
      const row = page.locator('.hp-models .menu-item', model ? { hasText: model } : {}).first();
      if (model || (await row.count())) await row.click();
    }
    await composer(page).fill(ASKED);
    await send(page);
    const reply = transcript(page).getByText(`${prefix}: markers please`);
    await expect(reply.first()).toBeVisible();

    await test.step('copy, rate and code block', async () => {
      await reply.first().hover();
      const actions = page.locator('.message-actions').last();
      await actions.getByRole('button', { name: 'Copy', exact: true }).click();
      await expect.poll(clip).toContain(CODE);
      const good = actions.getByRole('button', { name: 'Good response' });
      await good.click();
      await expect(good).toHaveAttribute('aria-pressed', 'true');
      const block = transcript(page).locator('.code-block').last();
      await block.hover();
      await block.getByRole('button', { name: 'Toggle wrap' }).click();
      await expect(block).toHaveClass(/wrap/);
      await block.getByRole('button', { name: 'Copy' }).click();
      await expect.poll(async () => (await clip()).trim()).toBe(CODE);
      await expect(transcript(page).locator('table').last()).toContainText('two');
    });

    await test.step('find in chat', async () => {
      await composer(page).click();
      await page.keyboard.press('ControlOrMeta+f');
      const find = page.getByRole('textbox', { name: 'Find in chat' });
      await find.fill('answer');
      // find starts at one match (the newest), Enter steps to another and Shift+Enter comes back
      const count = page.locator('.chat-find-count');
      await expect(count).toHaveText(/^\d+ of [2-9]\d*$/);
      const first = (await count.textContent())!;
      await find.press('Enter');
      await expect(count).not.toHaveText(first);
      await find.press('Shift+Enter');
      await expect(count).toHaveText(first);
      await find.press('Escape');
      await expect(find).toHaveCount(0);
    });

    await test.step('edit gives the pasted picture back with the words', async () => {
      await composer(page).click();
      await composer(page).evaluate((box, data) => {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        const clipboardData = new DataTransfer();
        clipboardData.items.add(new File([bytes], 'shot.png', { type: 'image/png' }));
        box.dispatchEvent(
          new ClipboardEvent('paste', {
            clipboardData,
            bubbles: true,
            cancelable: true,
          }),
        );
      }, PNG);
      await expect(page.locator('.attachments img')).toHaveCount(1);
      await composer(page).pressSequentially('with a picture');
      await send(page);
      await expect(transcript(page).getByText(`${prefix}: with a picture`).first()).toBeVisible();
      const mine = transcript(page).locator('.user-message', { hasText: 'with a picture' });
      await mine.hover();
      await expect(mine.getByRole('button', { name: 'Copy' })).toBeVisible();
      // Kimi can neither rewind nor branch: a button that could only refuse is not drawn
      if (harness === 'Kimi') {
        await expect(mine.getByRole('button', { name: 'Edit message' })).toHaveCount(0);
        await expect(transcript(page).getByRole('button', { name: 'Fork chat from here' })).toHaveCount(0);
        return;
      }
      await mine.getByRole('button', { name: 'Edit message' }).click();
      const keep = page.getByRole('button', { name: 'Keep files' });
      await keep.click({ timeout: 3000 }).catch(() => {});
      await expect(composer(page)).toContainText('with a picture');
      await expect(page.locator('.attachments img')).toHaveCount(1);
      // the rewind happened: the message is gone, or (opencode restarts its session) the chat says where it restarts from
      if (harness === 'OpenCode') await expect(page.locator('.switch-chip')).toContainText('Restarts from here');
      else await expect(mine).toHaveCount(0);
    });

    if (harness === 'Kimi') return;
    await test.step('fork from the first reply', async () => {
      const first = transcript(page).locator('.message-actions').first();
      await reply.first().hover();
      await first.getByRole('button', { name: 'Fork chat from here' }).click();
      await expect(transcript(page).getByText('with a picture')).toHaveCount(0);
      // opencode cannot fork a session: its new chat carries the earlier turns with its first message, and says so
      if (harness === 'OpenCode') await expect(page.locator('.switch-chip')).toContainText('Your first message carries');
      else await expect(reply.first()).toBeVisible();
    });
  });
