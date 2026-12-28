// Codex settings and plugin page controls pressed in the real app: hooks, marketplaces, Custom rules, Retry, MCP sign-in, links.
// e2e-covers: src/components/harness/codex/settingsControls.tsx src/components/harness/codex/pluginSettings/ src/components/harness/codex/settingsConfig.tsx src/components/harness/codex/settingsShared.tsx src/components/harness/codex/settingsImport.tsx src/components/harness/codex/plugins/PluginPage.tsx
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, FAKE_CODEX, type Dirs, type Harness } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { captureExternal, openedExternal } from './fixtures/externalUrls';
import { openSettingsSection, settingsEntry } from './fixtures/settings';

const HOOK = path.join(path.dirname(FAKE_CODEX), 'codex-sweep-hook.cjs');

async function openCodexSettings(page: Page, tab: 'Overview' | 'Extensions') {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await openSettingsSection(page, 'codex');
  await section(page, tab);
}
const section = (page: Page, tab: string) => page.locator('.settings-tabs').getByRole('button', { name: tab, exact: true }).click();
const asked = (h: Harness, method: string) =>
  h
    .codexLog()
    .filter((e) => e.method === method)
    .map((e) => e.params as Record<string, unknown>);

/** shell.openPath records the path and answers as Electron does: an error for a path that isn't there. */
async function recordOpenPath(h: Harness) {
  await h.app.evaluate(({ shell }) => {
    const nodeFs = process.getBuiltinModule('node:fs');
    const opened: [string, string][] = [];
    (globalThis as any).__openedPaths = opened;
    shell.openPath = async (p: string) => {
      const error = nodeFs.existsSync(p) ? '' : 'Failed to open path';
      opened.push([p, error]);
      return error;
    };
  });
  return () => h.app.evaluate(() => (globalThis as any).__openedPaths as [string, string][]);
}

test('Custom rules opens the rules folder on a Codex home that has saved no rule yet', async ({ page, harness }) => {
  const opened = await recordOpenPath(harness);
  const rules = path.join(harness.env.CODEX_HOME, 'rules');
  expect(fs.existsSync(rules)).toBe(false);
  await openCodexSettings(page, 'Overview');
  const row = page.getByRole('button', { name: 'Custom rules', exact: true });
  await row.click();
  await expect.poll(opened).toEqual([[rules, '']]);
  await expect(page.getByText(/Couldn't open/)).toHaveCount(0);
  // a folder that has rules is opened as it is
  fs.writeFileSync(path.join(rules, 'default.rules'), 'prefix_rule(pattern=["ls"], decision="allow")\n');
  await row.click();
  await expect.poll(opened).toEqual([
    [rules, ''],
    [rules, ''],
  ]);
  expect(fs.readFileSync(path.join(rules, 'default.rules'), 'utf8')).toContain('prefix_rule');
});

test.describe('without Codex installed', () => {
  test.use({ harnesses: 'claude' });

  test('Custom rules, Settings folder and config.toml still open', async ({ page, harness }) => {
    const opened = await recordOpenPath(harness);
    const home = harness.env.CODEX_HOME;
    const config = path.join(home, 'config.toml');
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(config, '');
    await openCodexSettings(page, 'Overview');
    await page.getByRole('button', { name: 'Custom rules', exact: true }).click();
    await expect.poll(opened).toEqual([[path.join(home, 'rules'), '']]);
    await section(page, 'Advanced');
    for (const title of ['Settings folder', 'config.toml'])
      await page.locator('.settings-row', { hasText: title }).getByRole('button', { name: 'Open', exact: true }).click();
    await expect
      .poll(async () => (await opened()).slice(1))
      .toEqual([
        [home, ''],
        [config, ''],
      ]);
  });
});

test.describe('after a failed read', () => {
  test.use({ env: { FAKE_CODEX_FAIL: 'config/read,hooks/list,externalAgentConfig/detect' } });

  test('Retry reads config.toml, the hooks and the importable setup again', async ({ page, harness }) => {
    const unfail = `${harness.env.FAKE_CODEX_LOG}.unfail`;
    const failed = (what: string) => page.getByRole('alert').filter({ hasText: `Couldn't ${what}` });
    /** Retry while it still fails: the request is sent again and the failure is said again. */
    const stillFails = async (what: string, method: string) => {
      await expect(failed(what)).toBeVisible();
      const before = asked(harness, method).length;
      await failed(what).getByRole('button', { name: 'Retry', exact: true }).click();
      await expect.poll(() => asked(harness, method).length).toBeGreaterThan(before);
      await expect(failed(what).getByRole('button', { name: 'Retry', exact: true })).toBeEnabled();
    };
    const retry = (what: string) => failed(what).getByRole('button', { name: 'Retry', exact: true }).click();

    await openCodexSettings(page, 'Overview');
    await stillFails('read config.toml', 'config/read');
    await failed('read config.toml').getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(failed('read config.toml').getByRole('button', { name: 'Retrying…' })).toBeVisible();
    fs.writeFileSync(unfail, '');
    await retry('read config.toml');
    await expect(page.getByText('Model behavior', { exact: true })).toBeVisible();
    await expect(failed('read config.toml')).toHaveCount(0);

    fs.rmSync(unfail);
    await section(page, 'Extensions');
    await stillFails('list the hooks', 'hooks/list');
    await stillFails('look for setup to import', 'externalAgentConfig/detect');
    fs.writeFileSync(unfail, '');
    await retry('list the hooks');
    await expect(page.getByText('No hooks configured')).toBeVisible();
    await expect(failed('list the hooks')).toHaveCount(0);
    await retry('look for setup to import');
    await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeVisible();
    await expect(failed('look for setup to import')).toHaveCount(0);
  });
});

test.describe('a Codex with hooks, a git marketplace and OAuth MCP servers', () => {
  test.use({ mainRequire: [HOOK] });

  test('a hook source shows and hides its hooks', async ({ page }) => {
    await openCodexSettings(page, 'Extensions');
    const config = page.getByRole('button', { name: 'Config.toml', exact: true });
    const plugin = page.getByRole('button', { name: 'Notes-helper', exact: true });
    const fromConfig = page.getByText('echo from-config · matcher shell');
    const fromPlugin = page.getByText('echo from-plugin');
    await expect(config).toBeVisible();
    await expect(fromConfig).toHaveCount(0);
    await config.click();
    await expect(fromConfig).toBeVisible();
    await expect(fromPlugin).toHaveCount(0);
    await plugin.click();
    await expect(fromPlugin).toBeVisible();
    await expect(fromConfig).toHaveCount(0);
    await plugin.click();
    await expect(fromPlugin).toHaveCount(0);
  });

  test('a marketplace upgrades with a toast, and Remove asks first then removes it', async ({ page, harness }) => {
    await openCodexSettings(page, 'Extensions');
    await page.getByRole('tab', { name: /^Marketplace/ }).click();
    const row = page.locator('.ps-item', { hasText: 'Team Tools' });
    const upgrade = row.getByRole('button', { name: 'Upgrade', exact: true });
    for (const said of ['Upgraded team-tools', 'team-tools is up to date', 'git fetch failed']) {
      await upgrade.click();
      await expect(page.getByText(said)).toBeVisible();
      await expect(upgrade).toBeEnabled();
    }
    expect(asked(harness, 'marketplace/upgrade')).toEqual(Array(3).fill({ marketplaceName: 'team-tools' }));

    const remove = row.getByRole('button', { name: 'Remove marketplace' });
    const questions: string[] = [];
    page.once('dialog', (d) => {
      questions.push(d.message());
      void d.dismiss();
    });
    await remove.click();
    await expect.poll(() => questions).toEqual(['Remove the team-tools marketplace?']);
    await expect(row).toBeVisible();
    expect(asked(harness, 'marketplace/remove')).toEqual([]);
    page.once('dialog', (d) => void d.accept());
    await remove.click();
    await expect(page.getByText('No marketplaces added')).toBeVisible();
    expect(asked(harness, 'marketplace/remove')).toEqual([{ marketplaceName: 'team-tools' }]);
  });

  test('an OAuth server signs in, is checked again and reopens its page', async ({ page, harness }) => {
    await captureExternal(harness);
    await openCodexSettings(page, 'Extensions');
    await page.getByRole('tab', { name: /^MCPs/ }).click();
    const docs = page.locator('.ps-mcp-row', { hasText: 'docs' });
    const options = docs.getByRole('button', { name: 'OAuth registration options' });
    const signIn = docs.getByRole('button', { name: 'Authenticate', exact: true });
    const waiting = docs.getByRole('button', { name: 'Waiting for sign-in…' });
    const check = docs.getByRole('button', { name: 'Check connection' });
    const reopen = docs.getByRole('button', { name: 'Open sign-in page' });
    const url = 'https://auth.example.test/authorize?server=docs';

    await options.click();
    await page.getByRole('menuitemcheckbox', { name: 'Client ID metadata document (CIMD)' }).click();
    await expect(options).toHaveText('CIMD');
    await signIn.click();
    await expect.poll(() => openedExternal(harness)).toEqual([url]);
    await expect(waiting).toBeDisabled();
    await reopen.click();
    await expect.poll(() => openedExternal(harness)).toEqual([url, url]);
    const reads = asked(harness, 'mcpServerStatus/list').length;
    await check.click();
    await expect.poll(() => asked(harness, 'mcpServerStatus/list').length).toBeGreaterThan(reads);
    await expect(signIn).toBeEnabled();
    await expect(check).toHaveCount(0);
    await expect(reopen).toHaveCount(0);

    await options.click();
    await page.getByRole('menuitemcheckbox', { name: 'Automatic' }).click();
    await signIn.click();
    await expect(waiting).toBeDisabled();
    expect(asked(harness, 'mcpServer/oauth/login')).toEqual([
      { name: 'docs', clientRegistration: 'cimd' },
      { name: 'docs', clientRegistration: null },
    ]);
    // the browser finished: Codex says so, and the row reads signed in
    fs.writeFileSync(`${harness.env.FAKE_CODEX_LOG}.oauth-done`, 'docs');
    const again = docs.getByRole('button', { name: 'Reauthenticate' });
    await expect(again).toBeEnabled();
    await expect(check).toHaveCount(0);

    const tracker = page.locator('.ps-mcp-row', { hasText: 'tracker' });
    await tracker.getByRole('button', { name: 'Reauthenticate' }).click();
    await expect(tracker.getByRole('status')).toHaveText('Finish in your browser, then check the connection.');
    await expect.poll(async () => (await openedExternal(harness)).at(-1)).toBe('https://auth.example.test/authorize?server=tracker');
    await tracker.getByRole('button', { name: 'Check connection' }).click();
    await expect(tracker.getByRole('button', { name: 'Reauthenticate' })).toBeEnabled();
    await expect(tracker.getByRole('status')).toHaveCount(0);
  });
});

test.describe('a Codex that could not take MoPilot’s plugins', () => {
  const refused = (codexHome: string) => path.join(codexHome, 'fake-marketplace-refused');
  test.use({
    mainRequire: [HOOK],
    seed: {
      files: (d: Dirs) => {
        fs.rmSync(path.join(d.home, '.mopilot', 'plugins', 'agent-consent.json'));
        fs.writeFileSync(path.join(d.codexHome, 'fake-marketplace-add'), '');
        fs.writeFileSync(refused(d.codexHome), '');
      },
    },
  });

  test('Add in a chat says why, and the Plugins page keeps Retry until they are in', async ({ page, harness }) => {
    const card = page.locator('.codex-consent');
    const adds = () => asked(harness, 'marketplace/add').length;
    const said = page.getByText('Couldn’t add plugins to Codex. Config.toml is locked.');
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill('hello there');
    await composer.press('Enter');
    await expect(page.getByRole('main').getByText(/fake-codex: .*hello there/)).toBeVisible();
    await card.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(said).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(said).toHaveCount(0, { timeout: 20_000 });

    await page.getByRole('button', { name: 'Plugins' }).first().click();
    const why = /Plugins aren’t in Codex yet.*Couldn’t add .*MoPilot.*\. Config\.toml is locked\./;
    await expect(card).toContainText(why);
    const retry = card.getByRole('button', { name: 'Retry', exact: true });
    const before = adds();
    expect(before).toBeGreaterThan(0);
    await retry.click();
    await expect(said).toBeVisible();
    expect(adds()).toBeGreaterThan(before);
    await expect(retry).toBeEnabled();
    await expect(card).toContainText(why);
    expect(asked(harness, 'plugin/install')).toEqual([]);
    fs.rmSync(refused(harness.env.CODEX_HOME));
    await retry.click();
    await expect(card).toHaveCount(0);
    expect(asked(harness, 'plugin/install').length).toBeGreaterThan(0);
  });
});

test.describe('Codex down while the plugins wait for an answer', () => {
  test.use({
    harnesses: 'both',
    env: { FAKE_CODEX_FAIL: 'initialize' },
    seed: {
      // as the last run with Codex left it: never asked, one plugin waiting
      files: (d: Dirs) => {
        const at = (file: string) => path.join(d.home, '.mopilot', 'plugins', file);
        fs.rmSync(at('agent-consent.json'));
        const waiting = { codexId: 'mopilot@mopilot-mopilot', path: '/gone', state: 'waiting', name: 'mopilot', displayName: 'MoPilot' };
        fs.writeFileSync(at('codex-mirror.json'), JSON.stringify({ 'mopilot@mopilot': waiting }));
      },
    },
  });

  test('Add and Retry say when they go in', async ({ page }) => {
    await page.getByRole('button', { name: 'Plugins' }).first().click();
    const card = page.locator('.codex-consent');
    const said = page.getByText('Codex isn’t running. Plugins are added when it starts.');
    await card.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(said).toBeVisible();
    await expect(said).toHaveCount(0, { timeout: 20_000 });
    await card.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(said).toBeVisible();
  });
});

test.describe('a reset card', () => {
  test.use({ mainRequire: [HOOK], seed: { files: codexCliLogin } });

  test('Retry reset asks after the same attempt, so no second card is spent', async ({ page, harness }) => {
    await page.locator('.sidebar-title').first().click();
    await settingsEntry(page).click();
    await openSettingsSection(page, 'accounts');
    const wallet = page.locator('.provider-resets').filter({ has: page.locator('.usage-resets-toolbar') });
    await wallet.locator('summary').click();
    const use = wallet.getByRole('button', { name: 'Use reset', exact: true });
    const questions: string[] = [];
    page.on('dialog', (d) => {
      questions.push(d.message());
      void d.accept();
    });
    await use.click();
    await expect(wallet).toContainText('Reset result needs confirmation');
    await expect(use).toBeDisabled();
    await wallet.getByRole('button', { name: 'Retry reset', exact: true }).click();
    await expect(page.getByText('Usage limits reset', { exact: true })).toBeVisible();
    await expect(wallet).toContainText('No resets available');
    await expect(wallet.getByRole('button', { name: 'Retry reset', exact: true })).toHaveCount(0);
    // asked once; the same key both times is what keeps the service from spending another card
    expect(questions).toHaveLength(1);
    const [first, second, ...more] = asked(harness, 'account/rateLimitResetCredit/consume');
    expect(first).toMatchObject({ creditId: 'card-1', idempotencyKey: expect.stringMatching(/.{20}/) });
    expect(second).toEqual(first);
    expect(more).toEqual([]);
  });
});

test.describe('a shared plugin', () => {
  test.use({ harnesses: 'both', mainRequire: [HOOK] });

  test('Installed opens all seven of the plugins a team has, and All plugins goes back', async ({ page }) => {
    await page.getByRole('button', { name: 'Plugins' }).first().click();
    await page.locator('.ext-harness-tabs .segmented button', { hasText: 'Codex' }).click();
    const main = page.getByRole('main');
    await main.locator('.tabs-seg').getByRole('button', { name: 'Personal', exact: true }).click();
    const installed = main.locator('.plugin-section', { has: page.locator('.plugin-section-title', { hasText: 'Installed' }) });
    await expect(installed.locator('.plugin-row')).toHaveCount(6);
    await installed.getByRole('button', { name: 'Installed', exact: true }).click();
    await expect(installed.locator('.plugin-row')).toHaveCount(7);
    await main.getByRole('button', { name: '← All plugins' }).click();
    await expect(installed.locator('.plugin-row')).toHaveCount(6);
  });

  test('its page copies the link, opens Website, Privacy and Terms, and goes back', async ({ page, harness }) => {
    await captureExternal(harness);
    await page.getByRole('button', { name: 'Plugins' }).first().click();
    await page.locator('.ext-harness-tabs .segmented button', { hasText: 'Codex' }).click();
    const main = page.getByRole('main');
    const row = main.getByRole('button', { name: 'Notes Helper', exact: true }).first();
    await row.click();
    await main.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByText('Copied link')).toBeVisible();
    await expect
      .poll(() => harness.app.evaluate(({ clipboard }) => clipboard.readText()))
      .toBe('https://chatgpt.example.test/plugins/share/notes-helper');
    for (const name of ['Website', 'Privacy Policy', 'Terms of Service']) await main.getByRole('button', { name, exact: true }).click();
    await expect
      .poll(() => openedExternal(harness))
      .toEqual(['https://notes.example.test/', 'https://notes.example.test/privacy', 'https://notes.example.test/terms']);
    await main.locator('.pd-crumb', { hasText: 'Plugins' }).click();
    await expect(row).toBeVisible();
    await expect(main.getByRole('button', { name: 'Copy link' })).toHaveCount(0);
  });
});
