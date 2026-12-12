// A switch never leaves the chat with more access than it had (#6336 A1, chat.switchKeepsAccess): a target with no mode
// anchored as safe as the chat's current one keeps the chat where it is until a choice names the looser level, and
// Full access carries only on a tap. Fake Claude Code and two fake ACP agents (cursor's and opencode's real quirks), no VM.
// e2e-covers: shared/switchAccess.mjs electron/session/switchPermission.cjs
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const permButton = (page: Page) => page.getByRole('button', { name: 'Change permissions' });
const row = (page: Page, id: string) => page.locator(`.perm-menu .perm-item.${id}`);
const sheet = (page: Page) => page.locator('.switch-sheet');
const access = (page: Page) => page.locator('.ss-access');
const chip = (page: Page) => page.locator('.switch-chip');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
}

/** Opens the picker on the basic harness `label` and its first model, same as a plain switch does. */
async function openSwitchTo(page: Page, label: string) {
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: label }).click();
  const model = page.locator('.hp-models .menu-item').first();
  if (await model.count()) await model.click();
  await expect(sheet(page)).toBeVisible();
}

const select = (id: string, currentValue: string, values: string[]) => ({
  id,
  name: id,
  category: id,
  type: 'select',
  currentValue,
  options: values.map((value) => ({ value, name: value })),
});

test.use({
  harnesses: 'claude',
  env: { MOPILOT_FLAGS: 'chat.switchKeepsAccess=1' },
  acp: {
    // cursor's real quirks mark ask/plan/agent all as its own modes (agentModes), so none is a row to carry at any
    // level: switching to it is always blocked, naming only its own rules.
    cursor: { modes: { currentModeId: 'agent', availableModes: [{ id: 'agent', name: 'agent' }] } },
    // opencode's real quirks give the composer a curated permissionModes map (plan/mopilot-ask/mopilot-full), with
    // build (its own agent) filtered out as an agentMode; mopilot-full is its Full access row. Its mode is a config
    // option (set_config_option), not session/set_mode.
    opencode: { configOptions: [select('mode', 'mopilot-ask', ['build', 'plan', 'mopilot-ask', 'mopilot-full'])] },
  },
});

test('a target with no equally safe mode keeps the chat on its agent; the named choice switches', async ({ page }) => {
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item').first().click();
  await send(page, 'hello claude');
  await expect(transcript(page)).toContainText('fake-claude:');
  // Approve for me: cursor anchors nothing to it, so the switch has no safe row there
  await permButton(page).click();
  await row(page, 'auto-review').click();

  await openSwitchTo(page, 'Cursor');
  await expect(access(page)).toContainText('Cursor has no Approve for me mode or safer.');
  await expect(access(page).locator('.ss-choice').first()).toContainText('Stay on Claude Code');
  // the default is to stay: Switch with nothing tapped away from it just closes the sheet
  await page.getByRole('button', { name: 'Switch', exact: true }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(chip(page)).toHaveCount(0);

  // reopening and naming the looser level switches: cursor's real anchors say its own "agent" mode asks before each
  // edit, so the choice names that real level rather than a generic "own rules" (#6336 A1 review)
  await openSwitchTo(page, 'Cursor');
  await expect(access(page)).toContainText('Switch; Cursor will ask before each edit');
  await page.getByRole('radio', { name: /^Switch/ }).click();
  await page.getByRole('button', { name: 'Switch', exact: true }).click();
  await expect(chip(page)).toContainText('continues on Cursor');
});

test('Full access asks before it carries; the chip names the agent that gets it only on a tap', async ({ page }) => {
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item').first().click();
  await permButton(page).click();
  await row(page, 'full-access').click();
  await send(page, 'hello claude');
  await expect(transcript(page)).toContainText('fake-claude:');

  await openSwitchTo(page, 'opencode');
  await expect(access(page)).toContainText('This chat has Full access.');
  await page.getByRole('button', { name: 'Switch', exact: true }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(chip(page)).toHaveCount(0);

  await openSwitchTo(page, 'opencode');
  await page.getByRole('radio', { name: /^Switch, and keep Full access/ }).click();
  await page.getByRole('button', { name: 'Switch', exact: true }).click();
  await expect(chip(page)).toContainText('continues on opencode');
});
