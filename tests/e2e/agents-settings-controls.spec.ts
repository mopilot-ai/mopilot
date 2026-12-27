// The agents' Settings pages and Accounts & billing: each control is pressed and its result asserted.
// e2e-covers: src/components/pages/HarnessSettings.tsx src/components/terminalChat/TerminalAgents.tsx src/components/pages/settings/AccountsBilling.tsx src/components/harness/AllHarnesses.tsx
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { captureExternal, openedExternal } from './fixtures/externalUrls';
import { chooseSetting, openSettingsSection, settingsEntry, settingsSelect } from './fixtures/settings';

async function openSettings(page: Page, label: string) {
  if (!(await page.locator('.settings-nav').isVisible())) {
    await page.getByRole('button', { name: 'Open profile menu' }).click();
    await settingsEntry(page).click();
  }
  await page.locator('.settings-nav .side-row', { has: page.locator('.side-row-label', { hasText: new RegExp(`^${label}$`) }) }).click();
}
const main = (page: Page) => page.locator('.settings-page');
const tab = (page: Page, name: string) => page.locator('.settings-tabs').getByRole('button', { name, exact: true });

/** Each tab of an agent's page: it becomes the pressed one and the page's words change. */
async function tabs(page: Page) {
  let before = await main(page).innerText();
  for (const name of ['Extensions', 'Advanced', 'Overview']) {
    await tab(page, name).click();
    await expect(tab(page, name)).toHaveAttribute('aria-pressed', 'true');
    await expect(main(page)).not.toHaveText(before, { useInnerText: true });
    before = await main(page).innerText();
  }
}

async function addTerminalAgent(page: Page) {
  await openSettings(page, 'All agents');
  const group = page.locator('#terminal-agents, section', { has: page.getByRole('textbox', { name: 'Command' }) }).last();
  const add = group.getByRole('button', { name: 'Add', exact: true });
  await expect(add).toBeDisabled();
  await group.getByRole('textbox', { name: 'Name' }).fill('Bash agent');
  await expect(add).toBeDisabled();
  await group.getByRole('textbox', { name: 'Command' }).fill('bash -i');
  await add.click();
  await expect(main(page).getByText('bash -i')).toBeVisible();
  await expect(group.getByRole('textbox', { name: 'Name' })).toHaveValue('');
  await main(page).getByRole('button', { name: 'Remove', exact: true }).last().click();
  await expect(main(page).getByText('bash -i')).toHaveCount(0);
}

async function range(page: Page) {
  await openSettings(page, 'Accounts & billing');
  const select = main(page).getByRole('combobox', { name: 'Range' });
  const values = await select.locator('option').evaluateAll((o) => (o as HTMLOptionElement[]).map((x) => x.value));
  expect(values.length).toBeGreaterThan(1);
  for (const value of [...values].reverse()) {
    await select.selectOption(value);
    await expect(select).toHaveValue(value);
    await expect(page.getByTestId('estimated-cost-empty').or(page.getByTestId('estimated-cost-total'))).toBeVisible();
  }
}

test.describe('with every agent', () => {
  test.use({ harnesses: 'both', acp: { antigravity: {}, opencode: {}, kimi: {} } });

  test('agent tabs, terminal agents, cost range, paid access, own provider, usage pages, new-chat effort', async ({ page, harness }) => {
    test.setTimeout(240_000);
    await captureExternal(harness);
    await openSettings(page, 'All agents');
    for (const agent of ['Codex', 'Claude Code', 'Antigravity', 'opencode']) {
      await openSettings(page, agent);
      await tabs(page);
    }
    await openSettingsSection(page, 'harness-acp:kimi').catch(() => openSettings(page, 'Kimi Code'));
    await tab(page, 'Overview').click();
    await expect(tab(page, 'Overview')).toHaveAttribute('aria-pressed', 'true');

    // Codex's plugin settings: the tab is the pressed one and its search filters the list
    await openSettings(page, 'Codex');
    await tab(page, 'Extensions').click();
    const plugins = main(page).locator('.ps');
    await plugins.getByRole('tab', { name: /^Plugins/ }).click();
    const search = plugins.getByPlaceholder('Search plugins');
    await search.fill('zz-none');
    await expect(plugins.getByText('Notes Helper')).toHaveCount(0);
    await search.fill('');
    await plugins.getByRole('tab', { name: /^Apps/ }).click();
    await expect(plugins.getByPlaceholder('Search apps')).toBeVisible();
    await tab(page, 'Advanced').click();
    const environments = main(page).getByPlaceholder('Search environments');
    await environments.fill('zz-none');
    await expect(environments).toHaveValue('zz-none');
    await expect(main(page).locator('.connections-empty').first()).toBeVisible();

    await openSettings(page, 'All agents');
    await main(page)
      .getByRole('button', { name: /^Accounts & billing/ })
      .or(main(page).getByText('Accounts & billing', { exact: true }))
      .last()
      .click();
    await expect(page.getByRole('heading', { name: 'Estimated cost' })).toBeVisible();

    await addTerminalAgent(page);
    await range(page);

    // every account runs out: the choice is kept
    const advanced = main(page).locator('details.acct-advanced');
    await advanced.evaluateAll((all) => all.forEach((d) => ((d as HTMLDetailsElement).open = true)));
    const limit = settingsSelect(page, 'When every account runs out').first();
    for (const choice of ['Stop', 'Ask to use paid access']) {
      await limit.click();
      await page.getByRole('menuitemcheckbox', { name: choice, exact: true }).click();
      await expect(limit).toHaveText(choice);
    }
    await main(page).getByRole('button', { name: 'Your own provider', exact: true }).click();
    await expect(page.locator('.toast', { hasText: 'Save a model config under Providers & models first.' })).toBeVisible();

    // Pay with > API key with no saved key asks for one, on either agent; Cancel puts the choice back
    const keys = main(page).getByRole('button', { name: 'API key', exact: true });
    for (let i = 0; i < 2; i++) {
      await advanced.evaluateAll((all) => all.forEach((d) => ((d as HTMLDetailsElement).open = true)));
      await keys.nth(i).click();
      const field = main(page).getByPlaceholder(/^API key/);
      await expect(field).toBeVisible();
      await main(page).getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(field).toHaveCount(0);
    }

    // the reset cards' disclosures open onto the vendor's usage page
    await main(page)
      .locator('details.provider-resets')
      .evaluateAll((all) => all.forEach((d) => ((d as HTMLDetailsElement).open = true)));
    for (const [name, host] of [
      ['Open Claude Usage', 'claude.ai/settings/usage'],
      ['Open Codex Usage', 'chatgpt.com/codex/settings/usage'],
    ]) {
      await main(page).getByRole('button', { name }).first().click();
      await expect.poll(async () => (await openedExternal(harness)).at(-1)).toContain(host);
    }

    // new chats on a fixed default: its thinking effort is saved
    await openSettings(page, 'General');
    await chooseSetting(page, 'Start new chats with', 'Default');
    const effort = settingsSelect(page, 'Thinking effort');
    await effort.click();
    const other = page.getByRole('menuitemcheckbox').last();
    const picked = (await other.innerText()).trim();
    await other.click();
    await expect(effort).toHaveText(picked);
    await openSettings(page, 'Appearance');
    await openSettings(page, 'General');
    await expect(settingsSelect(page, 'Thinking effort')).toHaveText(picked);
  });
});

test.describe('with no agent installed', () => {
  test.use({ harnesses: 'none', acp: {} });

  test('terminal agents, cost range, sign-in and Re-check all', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await captureExternal(harness);
    await addTerminalAgent(page);
    await range(page);
    const advanced = main(page).locator('details.acct-advanced');
    await advanced.evaluateAll((all) => all.forEach((d) => ((d as HTMLDetailsElement).open = true)));
    const limit = settingsSelect(page, 'When every account runs out').first();
    for (const choice of ['Stop', 'Ask to use paid access']) {
      await limit.click();
      await page.getByRole('menuitemcheckbox', { name: choice, exact: true }).click();
      await expect(limit).toHaveText(choice);
    }
    await main(page).getByRole('button', { name: 'Your own provider', exact: true }).click();
    await expect(page.locator('.toast', { hasText: 'Save a model config under Providers & models first.' })).toBeVisible();
    // the last Sign in on the page leads to a sign-in: a browser page, a word why not, or the agent's own page
    const opened = (await openedExternal(harness)).length;
    await main(page).getByRole('button', { name: 'Sign in', exact: true }).last().click();
    await expect
      .poll(
        async () =>
          (await openedExternal(harness)).length -
          opened +
          (await page.locator('.toast', { hasNotText: 'Save a model config' }).count()) +
          ((await page.getByRole('heading', { name: 'Estimated cost' }).isVisible()) ? 0 : 1),
      )
      .toBeGreaterThan(0);

    await openSettings(page, 'Claude Code');
    await tab(page, 'Overview').click();
    await expect(tab(page, 'Overview')).toHaveAttribute('aria-pressed', 'true');

    await openSettings(page, 'All agents');
    const all = main(page).getByRole('button', { name: 'Re-check all' });
    const fold = main(page).locator('.install-fold');
    await expect(fold).toBeVisible();
    await expect(fold).toHaveAttribute('aria-expanded', /true|false/);
    await fold.and(page.locator('[aria-expanded="false"]')).evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click()));
    await all.click();
    await expect(page.locator('.toast', { hasText: 'Checked again.' })).toBeVisible({ timeout: 30_000 });
  });
});
