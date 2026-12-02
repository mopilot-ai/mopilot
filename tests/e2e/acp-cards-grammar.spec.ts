// PR #5960 (B2 cards), in the real app against tests/fixtures/fake-acp-agent.mjs installed as opencode: an ACP approval's
// options read by kind, a terminal card says what it runs, a plan-mode turn ends in Approve plan (leaving plan for Ask,
// then "Go ahead"), a new file counts +N -0, and the picker's Auto effort popover and terminal rows use the shared words.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';

// needs a Mac, so the PR check runs it on its macOS runner (scripts/e2e-select.mjs MAC_ONLY_SPEC)
test.skip(process.platform !== 'darwin', 'a basic harness is admitted only with sage-mcp, which builds only on macOS');

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const card = (page: Page) => page.locator('.approval-card');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

// a fake `opencode` on the login shell's PATH, so the picker offers the terminal row for it
const BIN = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-cards-bin-'));
fs.writeFileSync(path.join(BIN, 'opencode'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

const MODELS = {
  id: 'model',
  name: 'Model',
  category: 'model',
  type: 'select',
  currentValue: 'fast',
  options: [
    { value: 'fast', name: 'Fast one' },
    { value: 'smart', name: 'Smart one' },
  ],
};
const modeOption = (current: string) => ({
  id: 'mode',
  name: 'Session Mode',
  category: 'mode',
  type: 'select',
  currentValue: current,
  options: ['build', 'plan'].map((value) => ({ value, name: value })),
});

test.describe('approval cards and a new file', () => {
  test.use({
    harnesses: 'none',
    shellPath: [BIN],
    acp: {
      opencode: {
        permissionOptions: [
          { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
          { optionId: 'always', name: 'Always', kind: 'allow_always' },
          { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
        ],
        configOptions: [MODELS, modeOption('build')],
      },
    },
    seed: { uiState: { prefs: { defaultHarness: 'acp:opencode' } } },
  });

  test('options read Allow once / Allow always / Deny, a command card says what it runs, a new file is +2 -0', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 682 });
    await send(page, 'PERMIT this');
    await expect(card(page)).toBeVisible();
    await expect(card(page).getByRole('button', { name: /Allow once/ })).toBeVisible();
    await expect(card(page).getByRole('button', { name: /Deny/ })).toBeVisible();
    // the third option is in the dropdown beside the primary button
    await card(page).getByRole('button', { name: 'Approval options' }).click();
    await expect(page.getByText('Allow always', { exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('approval-options.png') });
    await page.keyboard.press('Escape');
    await card(page)
      .getByRole('button', { name: /Allow once/ })
      .click();
    await expect(transcript(page).getByText('fake-acp: PERMIT this', { exact: true })).toBeVisible();

    await send(page, 'PERMITCMD hello');
    await expect(card(page)).toContainText('Allow opencode to run `echo hello`?');
    await page.screenshot({ path: test.info().outputPath('terminal-card.png') });
    await card(page)
      .getByRole('button', { name: /Allow once/ })
      .click();
    await expect(transcript(page).getByText('fake-acp: PERMITCMD hello', { exact: true })).toBeVisible();

    await send(page, 'NEWFILE /tmp/acp-cards/notes.txt');
    await expect(transcript(page).getByText('fake-acp: NEWFILE /tmp/acp-cards/notes.txt', { exact: true })).toBeVisible();
    // the turn's work is folded under "Worked for"; its row counts the new file +2 -0 (the final newline is not a third line)
    await transcript(page)
      .getByRole('button', { name: /^Worked for/ })
      .last()
      .click();
    await expect(transcript(page).locator('.step-stat').last()).toHaveText('+2 -0');
    await page.screenshot({ path: test.info().outputPath('new-file-diff.png') });
  });

  test('the picker: terminal rows use the registry label; Auto shows only Auto', async ({ page }) => {
    await openHarnessList(page);
    const terminal = page.locator('[data-terminal-agent="opencode"]');
    await expect(terminal.first()).toBeVisible();
    // just the agent's name: no second line about its terminal or hooks
    await expect(terminal.first()).toHaveText('opencode');
    await expect(page.getByText('In its own terminal')).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('picker-terminal-rows.png') });

    // Auto: pick it in the opencode flyout, then read the effort popover
    await page.locator('.hp-harnesses .hp-row', { hasText: 'opencode' }).first().hover();
    await page.screenshot({ path: test.info().outputPath('picker-flyout.png') });
    await page.getByRole('menuitemradio', { name: /^Auto model$/ }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Select model' }).first().click();
    const pop = page.locator('.effort-pop');
    await expect(pop).toBeVisible();
    await expect(pop.locator('.effort-name')).toHaveText('Auto');
    await expect(pop.locator('.effort-model')).not.toContainText('Fast one');
    await expect(pop.getByRole('button', { name: 'Reset to default' })).toHaveCount(0);
    // one line: the name and its chevron sit side by side
    const [name, chevron] = await Promise.all([pop.locator('.effort-name').boundingBox(), pop.locator('.effort-title svg').boundingBox()]);
    expect(Math.abs(name!.y + name!.height / 2 - (chevron!.y + chevron!.height / 2))).toBeLessThan(6);
    await page.screenshot({ path: test.info().outputPath('auto-effort-popover.png') });
  });
});

test.describe('a basic harness in its own plan mode', () => {
  test.use({
    harnesses: 'none',
    acp: { opencode: { configOptions: [MODELS, modeOption('plan')] } },
    seed: { uiState: { prefs: { defaultHarness: 'acp:opencode' } } },
  });

  test('the plan card says Approve plan; it leaves plan mode for Ask and sends Go ahead', async ({ page, harness }) => {
    await page.setViewportSize({ width: 1024, height: 682 });
    await send(page, 'Plan the migration');
    const approve = page.getByRole('button', { name: /^Approve plan/ });
    await expect(approve).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('plan-card.png') });
    await approve.click();
    await expect(transcript(page).getByText('fake-acp: Go ahead', { exact: true })).toBeVisible();
    const log = harness.acpLog('opencode').filter((l) => l.kind === 'in');
    const set = log.find((l) => l.msg.method === 'session/set_config_option');
    expect(set?.msg.params).toMatchObject({ configId: 'mode', value: 'build' });
    const prompts = log.filter((l) => l.msg.method === 'session/prompt').map((l) => JSON.stringify(l.msg.params.prompt));
    expect(prompts.some((p) => p.includes('Go ahead'))).toBe(true);
    expect(log.indexOf(set!)).toBeLessThan(log.findLastIndex((l) => l.msg.method === 'session/prompt'));
    await page.screenshot({ path: test.info().outputPath('after-approve.png') });
  });
});
