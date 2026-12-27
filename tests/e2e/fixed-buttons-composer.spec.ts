// Composer buttons fixed in the bug bash, pressed in the app: Read-only picked while opencode still plans, and Plan plus its access across harness switches.
// e2e-runner: nightly
// e2e-covers: electron/session/planTurn.cjs electron/session/switchPermission.cjs electron/harness/acp/planMode.cjs electron/harness/acp/ipc.cjs electron/app/ipc/sessions.cjs src/components/composer/ComposerModeChips.tsx src/components/harnessPicker/ModePicker.tsx
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';

const OPENCODE = {
  configOptions: [
    {
      id: 'mode',
      name: 'Mode',
      category: 'mode',
      type: 'select',
      currentValue: 'mopilot-ask',
      options: ['build', 'mopilot-ask', 'mopilot-full', 'plan'].map((value) => ({ value, name: value })),
    },
  ],
};

const box = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const main = (page: Page) => page.getByRole('main');
const stop = (page: Page) => page.getByRole('button', { name: 'Stop', exact: true });
const picker = (page: Page) => page.getByRole('button', { name: 'Change permissions' });
const chip = (page: Page) => page.locator('.plan-chip');

// the modes opencode was told to take, in order
const told = (h: Harness) =>
  h
    .acpLog('opencode')
    .filter((e) => e.kind === 'in' && e.msg?.method === 'session/set_config_option' && e.msg.params.configId === 'mode')
    .map((e) => e.msg.params.value);

async function send(page: Page, text: string) {
  await box(page).fill(text);
  await box(page).press('Enter');
}

async function planOn(page: Page) {
  await page.getByRole('button', { name: 'Add files and more' }).click();
  await page.locator('.add-panel-item', { hasText: 'Plan mode' }).click();
  await expect(chip(page)).toBeVisible();
}

test.describe('Read-only picked while opencode is still planning', () => {
  test.use({ harnesses: 'none', acp: { opencode: OPENCODE }, seed: { uiState: { prefs: { defaultHarness: 'acp:opencode' } } } });

  // Plan on, a turn held open, the chip removed, then Read-only picked: the state both tests start from
  async function pickDuringTurn(page: Page, h: Harness) {
    const log = path.join(h.dir, 'fake-acp-opencode.jsonl');
    await expect(box(page)).toBeVisible();
    await planOn(page);
    fs.writeFileSync(`${log}.hold-next`, '');
    await send(page, 'first');
    await expect(main(page).getByText('fake-acp: first')).toBeVisible();
    await expect(stop(page)).toBeVisible();
    await expect(picker(page)).toHaveText('Read-only');
    await chip(page).click();
    await expect(chip(page)).toHaveCount(0);
    // the running turn keeps its mode, so the pick below changes nothing on the agent
    expect(told(h).at(-1)).toBe('plan');
    const before = told(h).length;
    await picker(page).click();
    await page.locator('.perm-menu .perm-item', { hasText: 'Read-only' }).click();
    await expect.poll(() => told(h).length).toBe(before + 1);
    return () => fs.writeFileSync(`${log}.release`, '');
  }

  test('the pick turns Plan back on while the turn runs', async ({ page, harness }) => {
    const release = await pickDuringTurn(page, harness);
    await expect(stop(page)).toBeVisible();
    await expect(chip(page)).toBeVisible();
    await expect(picker(page)).toHaveText('Read-only');
    release();
    await expect(stop(page)).toHaveCount(0);
  });

  test('the pick still holds after that turn ends: the next message runs in plan mode', async ({ page, harness }) => {
    const release = await pickDuringTurn(page, harness);
    await expect(chip(page)).toBeVisible();
    release();
    await expect(stop(page)).toHaveCount(0);
    // the chip turned off during the turn must not take the agent out of plan mode after the later pick
    expect(told(harness).at(-1)).toBe('plan');
    await expect(chip(page)).toBeVisible();
    await expect(picker(page)).toHaveText('Read-only');
    await send(page, 'SETTINGS second');
    await expect(main(page).getByText(/fake-acp: SETTINGS second .*"mode":"plan"/)).toBeVisible();
    expect(told(harness).at(-1)).toBe('plan');
  });
});

test.describe('switching agents with Plan on', () => {
  test.use({ harnesses: 'both', acp: { opencode: OPENCODE }, seed: { uiState: { prefs: { defaultHarness: 'codex' } } } });

  const selected = (page: Page) => page.locator('[data-sidebar-chat][aria-current="page"]');
  // by the message's own ending: a switch puts its handoff before the words
  const codexTurn = (h: Harness, text: string) =>
    h.codexLog().find((e) => e.method === 'turn/start' && e.params.input.some((b: { text?: string }) => b.text?.endsWith(text)))?.params;

  async function switchTo(page: Page, name: string) {
    await openHarnessList(page);
    await page.locator('.hp-harnesses .hp-row', { hasText: name }).click();
    const model = page.locator('.hp-models .menu-item').first();
    if (await model.count()) await model.click();
    await expect(page.locator('.switch-chip')).toContainText(`continues on ${name}`);
  }

  async function idle(page: Page) {
    const chat = (await selected(page).getAttribute('data-sidebar-chat'))!;
    await expect
      .poll(() => page.evaluate((id) => window.native.session.snapshot(id), chat), { timeout: 60_000 })
      .toMatchObject({ turn: 'idle' });
    await expect(stop(page)).toHaveCount(0);
  }

  async function startOnCodex(page: Page, h: Harness) {
    await expect(box(page)).toBeVisible();
    await picker(page).click();
    await page.locator('.perm-menu .perm-item.default').click();
    await expect(picker(page)).toHaveText('Ask for approval');
    await planOn(page);
    await send(page, 'codex one');
    await expect.poll(() => codexTurn(h, 'codex one')?.collaborationMode.mode).toBe('plan');
    await idle(page);
  }

  async function runOnOpencode(page: Page, h: Harness) {
    await switchTo(page, 'opencode');
    await expect(chip(page)).toBeVisible();
    await send(page, 'opencode two');
    // the fake's reply starts with the handoff, so the prompt it was sent is what says the turn began
    await expect
      .poll(() => h.acpLog('opencode').some((e) => e.msg?.method === 'session/prompt' && JSON.stringify(e.msg).includes('opencode two')))
      .toBe(true);
    await idle(page);
    expect(told(h).at(-1)).toBe('plan');
    await expect(chip(page)).toBeVisible();
  }

  async function backOnCodex(page: Page, h: Harness) {
    await switchTo(page, 'Codex');
    await expect(chip(page)).toBeVisible();
    await send(page, 'codex back');
    await expect.poll(() => codexTurn(h, 'codex back')?.collaborationMode.mode).toBe('plan');
    await idle(page);
    await planOffAndAsk(page, h, 'codex after');
  }

  // Plan off: the picker names the mode the harness confirmed last until a message goes out, so what it stands on is read then
  async function planOffAndAsk(page: Page, h: Harness, text: string) {
    await chip(page).click();
    await expect(chip(page)).toHaveCount(0);
    await send(page, text);
    await expect.poll(() => codexTurn(h, text)?.collaborationMode.mode).toBe('default');
    expect(codexTurn(h, text).sandboxPolicy.type).toBe('workspaceWrite');
    await idle(page);
    await expect(picker(page)).toHaveText('Ask for approval');
  }

  test('Codex to opencode and back: Plan is carried, and off again the chat asks for approval as before', async ({ page, harness }) => {
    test.setTimeout(120_000);
    await startOnCodex(page, harness);
    await runOnOpencode(page, harness);
    await backOnCodex(page, harness);
  });

  test('a command that writes its own message runs in Plan while that is on', async ({ page, harness }) => {
    test.setTimeout(120_000);
    await startOnCodex(page, harness);
    const turns = () => harness.codexLog().filter((e) => e.method === 'turn/start');
    const before = turns().length;
    await send(page, '/init');
    await expect.poll(() => turns().length).toBe(before + 1);
    expect(turns().at(-1).params.collaborationMode.mode).toBe('plan');
    await expect(chip(page)).toBeVisible();
  });

  test('Plan switched off stays off on the agent the chat moves to next', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await startOnCodex(page, harness);
    await chip(page).click();
    await expect(chip(page)).toHaveCount(0);
    await switchTo(page, 'Claude Code');
    await send(page, 'claude after');
    await expect(main(page)).toContainText('fake-claude:', { timeout: 60_000 });
    await idle(page);
    await expect(chip(page)).toHaveCount(0);
    await expect(picker(page)).toHaveText('Ask for approval');
  });

  test('Codex, Claude Code, opencode, Codex: Plan is carried all the way, and off again the access is as before', async ({
    page,
    harness,
  }) => {
    test.setTimeout(240_000); // the fake Claude streams the whole handoff back a few characters at a time
    await startOnCodex(page, harness);
    await switchTo(page, 'Claude Code');
    await expect(chip(page)).toBeVisible();
    await send(page, 'claude middle');
    await expect(main(page)).toContainText('fake-claude:', { timeout: 60_000 });
    await idle(page);
    await expect(chip(page)).toBeVisible();
    await expect(picker(page)).toHaveText('Plan mode');
    await runOnOpencode(page, harness);
    await backOnCodex(page, harness);
  });
});
