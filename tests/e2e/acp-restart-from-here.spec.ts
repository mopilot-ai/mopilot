// Edit an earlier message on opencode (no rewind of its own): the next send opens a new session from the turns before it.
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const selected = (page: Page) => page.locator('[data-sidebar-chat][aria-current="page"]');
const prompts = (h: Harness, id: string) =>
  h.acpLog(id).filter((l) => l.kind === 'in' && l.msg.method === 'session/prompt' && !JSON.stringify(l).includes('mopilot-acp-probe-'));
const textOf = (p: { msg: { params: { prompt: { text?: string }[] } } }) => p.msg.params.prompt.map((b) => b.text ?? '').join('\n');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
async function idle(page: Page, chat: string) {
  await expect
    .poll(() => page.evaluate((id) => window.native.session.snapshot(id), chat), { timeout: 10_000 })
    .toMatchObject({ turn: 'idle' });
}

// the fake opencode declares no modes: with chat.switchKeepsAccess the chat may not move to it unasked (#6336 A1,
// switch-keeps-access.spec.ts); this restart walks the switch as it ships, flag off
test.use({ harnesses: 'both', env: { MOPILOT_FLAGS: 'chat.switchKeepsAccess=0' }, acp: { opencode: { loadSession: true } } });

test('editing the last message on opencode restarts from the turns before it', async ({ harness }, testInfo) => {
  const page = harness.page;
  await send(page, 'original task');
  await expect(transcript(page).getByText('fake-codex: original task', { exact: true })).toBeVisible();
  const chat = (await selected(page).getAttribute('data-sidebar-chat'))!;
  await idle(page, chat);
  await page.getByRole('button', { name: 'Select model' }).click();
  const nested = page.getByRole('button', { name: 'Select harness and model' });
  if (await nested.count()) await nested.click();
  await page.locator('.hp-harnesses .hp-row', { hasText: 'opencode' }).click();
  const model = page.locator('.hp-models .menu-item').first();
  if (await model.count()) await model.click();
  await send(page, 'second turn');
  await expect.poll(() => prompts(harness, 'opencode').length).toBe(1);
  await idle(page, chat);
  await send(page, 'third turn');
  await expect.poll(() => prompts(harness, 'opencode').length).toBe(2);
  await idle(page, chat);
  await page.screenshot({ path: testInfo.outputPath('restart-before.png') });

  await page.getByRole('button', { name: 'Edit message', exact: true }).click();
  await expect(page.locator('.switch-chip')).toContainText('Restarts from here');
  await expect(composer(page)).toContainText('third turn');
  await page.screenshot({ path: testInfo.outputPath('restart-chip.png') });
  // the chip's Undo cancels the restart; Edit message stages it again
  await page.locator('.switch-chip').getByRole('button', { name: 'Cancel restart', exact: true }).click();
  await expect(page.locator('.switch-chip')).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit message', exact: true }).click();
  await composer(page).fill('third turn, edited');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => prompts(harness, 'opencode').length).toBe(3);
  await idle(page, chat);
  const sent = textOf(prompts(harness, 'opencode')[2] as never);
  expect(sent).toContain('<sage-handoff');
  expect(sent).toContain('second turn');
  expect(sent).not.toContain('User: third turn\n');
  expect(sent).toContain('third turn, edited');
  await expect(transcript(page).getByText('third turn, edited').first()).toBeVisible();
  await expect(transcript(page).getByText('third turn', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('restart-after.png') });
});

test('branching from a message on opencode opens a new chat with the turns through it', async ({ harness }, testInfo) => {
  const page = harness.page;
  // a chat that began on opencode: one segment, which is the only kind a fork can cut
  await page.getByRole('button', { name: 'Select model' }).click();
  const nested = page.getByRole('button', { name: 'Select harness and model' });
  if (await nested.count()) await nested.click();
  await page.locator('.hp-harnesses .hp-row', { hasText: 'opencode' }).click();
  const model = page.locator('.hp-models .menu-item').first();
  if (await model.count()) await model.click();
  await send(page, 'second turn');
  await expect.poll(() => prompts(harness, 'opencode').length).toBeGreaterThan(0);
  const chat = (await selected(page).getAttribute('data-sidebar-chat'))!;
  await idle(page, chat);
  const before = prompts(harness, 'opencode').length;
  await send(page, 'third turn');
  await expect.poll(() => prompts(harness, 'opencode').length).toBe(before + 1);
  await idle(page, chat);

  // branch from the second turn's reply: the new chat carries the turns through it, not the third
  await page
    .locator('[data-turn-id]')
    .filter({ hasText: 'second turn' })
    .getByRole('button', { name: 'Fork chat from here' })
    .click({ force: true });
  await expect(page.locator('.switch-chip')).toContainText('Your first message carries');
  await page.screenshot({ path: testInfo.outputPath('branch-chip.png') });
  await send(page, 'branched');
  // the new chat's session may also run a helper prompt (its title): the one that carries the message is the one that counts
  const carrying = () => prompts(harness, 'opencode').find((p) => textOf(p as never).includes('branched'));
  await expect.poll(() => !!carrying()).toBe(true);
  const sent = textOf(carrying() as never);
  expect(sent).toContain('<sage-handoff');
  expect(sent).toContain('second turn');
  expect(sent).not.toContain('third turn');
  expect(await selected(page).getAttribute('data-sidebar-chat')).not.toBe(chat);
  await page.screenshot({ path: testInfo.outputPath('branch-after.png') });

  // forked again, the chip's × drops the summary the first message would carry
  await page.locator(`[data-sidebar-chat="${chat}"]`).click();
  await page
    .locator('[data-turn-id]')
    .filter({ hasText: 'second turn' })
    .getByRole('button', { name: 'Fork chat from here' })
    .click({ force: true });
  const drop = page.locator('.switch-chip').getByRole('button', { name: "Don't carry the summary", exact: true });
  await drop.click();
  await expect(drop).toHaveCount(0);
});
