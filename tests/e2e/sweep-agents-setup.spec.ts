// Settings' agent pages while something needs setting up: a CLI that can't run, a config that reroutes requests, a login to confirm, a missing Node.js and an update to run by hand.
// e2e-covers: src/components/harness/HarnessRows.tsx src/components/harness/RouteNotice.tsx src/components/harness/Overview.tsx src/components/harness/InstallLines.tsx src/components/harness/HarnessVersionLine.tsx
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { test, expect, FAKE_CLAUDE, type Dirs, type Seed } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { sent, spy, stand } from './fixtures/standIpc';

const BROKEN_CLAUDE = path.join(__dirname, 'fixtures', 'sweepAgentsBrokenClaude.mjs');
const REASON = 'sweep: libfake.so cannot be loaded';
const breakClaude = (d: Dirs) => fs.writeFileSync(path.join(d.claudeHome, '.sweep-broken'), '');

async function openSettings(page: Page, section: string) {
  if (!(await page.locator('.settings-nav').isVisible())) {
    await page.locator('.sidebar-title').first().click();
    await settingsEntry(page).click();
  }
  await openSettingsSection(page, section);
}

const toast = (page: Page, text: string | RegExp) => page.locator('.toast', { hasText: text }).first();
const agentRow = (page: Page, kind: string) => page.locator(`[data-harness-row="${kind}"]`);

test.describe('a CLI location that was set and cannot run', () => {
  test.use({
    harnesses: 'claude',
    seed: { files: breakClaude, uiState: { prefs: { claudeBin: BROKEN_CLAUDE } } },
  });

  test('the row says why and Choose location opens Advanced', async ({ page }) => {
    await openSettings(page, 'harnesses');
    const row = agentRow(page, 'claude');
    await expect(row).toHaveAttribute('data-row-state', 'cant-run');
    await expect(row.locator('.hrow-sub')).toContainText(REASON);
    await row.getByRole('button', { name: 'Choose location…', exact: true }).click();
    // Advanced, where the set location is shown and can be changed
    await expect(page.locator('.settings-page').getByText('Runtime', { exact: true })).toBeVisible();
    await expect(page.locator('.settings-row', { hasText: 'Version' }).first()).toContainText('Custom location');
  });
});

test.describe('a CLI that cannot run where it was found', () => {
  test.use({ harnesses: 'both', claudeOnShellPath: true, env: { CLAUDE_BIN: BROKEN_CLAUDE }, seed: { files: breakClaude } });

  test('Re-check says why it still fails, and recovers once it runs', async ({ page, harness }) => {
    await openSettings(page, 'harnesses');
    const row = agentRow(page, 'claude');
    await expect(row).toHaveAttribute('data-row-state', 'cant-run');
    await expect(row.locator('.hrow-sub')).toContainText(REASON);
    await row.getByRole('button', { name: 'Re-check', exact: true }).click();
    await expect(toast(page, `Claude Code: ${REASON}`)).toBeVisible();
    await expect(row).toHaveAttribute('data-row-state', 'cant-run');
    fs.rmSync(path.join(harness.env.CLAUDE_CONFIG_DIR, '.sweep-broken'));
    await row.getByRole('button', { name: 'Re-check', exact: true }).click();
    await expect(toast(page, 'Claude Code is signed in.')).toBeVisible();
    await expect(row).toHaveAttribute('data-row-state', 'ready');
  });
});

test.describe('configs that send requests elsewhere', () => {
  test.use({ harnesses: 'both' });

  test('Show config file reveals it, and Restart to apply restarts the idle Codex', async ({ page, harness }) => {
    await harness.app.evaluate(({ shell }) => {
      (shell as any).showItemInFolder = (p: string) => ((globalThis as any).__shown ??= []).push(p);
    });
    const shown = () => harness.app.evaluate(() => ((globalThis as any).__shown ?? []) as string[]);
    const starts = () => harness.codexLog().filter((l) => l.method === 'initialize').length;
    await openSettings(page, 'harnesses');
    await expect(agentRow(page, 'codex')).toHaveAttribute('data-row-state', 'ready');
    await expect(agentRow(page, 'claude')).toHaveAttribute('data-row-state', 'ready');
    const config = path.join(harness.env.CODEX_HOME, 'config.toml');
    const settings = path.join(harness.env.CLAUDE_CONFIG_DIR, 'settings.json');
    fs.writeFileSync(config, 'openai_base_url = "http://127.0.0.1:3425/v1"\n');
    fs.writeFileSync(settings, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:3425' } }));
    const codex = page.locator('.route-note[data-route="codex"]');
    const claude = page.locator('.route-note[data-route="claude"]');
    await codex.locator('button', { hasText: 'Show config file' }).click();
    await expect.poll(shown).toEqual([config]);
    await claude.locator('button', { hasText: 'Show config file' }).click();
    await expect.poll(shown).toEqual([config, settings]);

    const before = starts();
    await codex.getByRole('button', { name: 'Restart to apply', exact: true }).click();
    await expect(toast(page, 'Codex restarted on its current config')).toBeVisible();
    await expect.poll(starts).toBe(before + 1);
    await expect(codex.getByRole('button', { name: /Restart/ })).toHaveCount(0);
    await expect(codex.locator('.route-stale')).toHaveCount(0);
    await expect(agentRow(page, 'codex')).toHaveAttribute('data-row-state', 'ready');

    // the card on the agent's own page
    await openSettings(page, 'claude');
    await page.locator('.route-note-card[data-route="claude"]').locator('button', { hasText: 'Show config file' }).click();
    await expect.poll(shown).toEqual([config, settings, settings]);
  });
});

const UUID_ADDED = '11111111-1111-4111-8111-111111111111';
const UUID_OTHER = '22222222-2222-4222-8222-222222222222';

test.describe('a login signed in as another account', () => {
  test.use({
    harnesses: 'claude',
    seed: {
      files: (d) => {
        const second = {
          id: 'second',
          email: 'second@example.test',
          subscriptionType: 'max',
          authMethod: 'claude.ai',
          loggedIn: true,
          addedAs: { accountUuid: UUID_ADDED, email: 'added@example.test' },
          serverAccount: { accountUuid: UUID_OTHER, email: 'other@example.test' },
        };
        fs.writeFileSync(
          path.join(d.userData, 'claude-accounts.json'),
          JSON.stringify({ active: 'second', autoSwitch: true, accounts: [second] }),
        );
      },
    },
  });

  test('the account card signs that login in again, in its own folder', async ({ page, harness }) => {
    await openSettings(page, 'claude');
    const card = page.locator('.acct-card[data-account="claude:second"]');
    const letGo = harness.holdClaudeLogin();
    try {
      await card.getByRole('button', { name: 'Sign in again to confirm', exact: true }).click();
      await expect(card.locator('.basic-login-term .term-view')).toBeVisible();
      const logins = () =>
        harness.claudeLog().flatMap((e: any) => (e.kind === 'argv' && e.argv.join(' ') === 'auth login' ? [e.configDir ?? ''] : []));
      await expect.poll(() => logins().map((dir: string) => path.basename(dir))).toEqual(['second']);
    } finally {
      letGo();
    }
    await expect(page.locator('.basic-login-term')).toHaveCount(0);
  });
});

test.describe('npm is not on this machine', () => {
  test.use({ harnesses: 'codex' });

  test('an install line that needs Node.js links to nodejs.org', async ({ page, harness }) => {
    const opened = await captureExternal(harness);
    // the runner has npm on every PATH main widens to, so main's answer is stood in (electron/harness/installTools.cjs)
    await stand(harness, { 'harnessRuns:tools': { npm: false, brew: false, npmWritable: null, apps: [] } });
    await openSettings(page, 'other-harnesses');
    const available = page.locator('.settings-group', { hasText: 'Available to install' }).last();
    await available.getByRole('button', { name: 'Show all', exact: true }).click();
    const node = page.getByRole('button', { name: 'nodejs.org ↗', exact: true });
    const line = available.locator('.install-line').filter({ has: node }).first();
    await expect(line).toContainText('Needs Node.js');
    await expect(line.getByRole('button', { name: /^Run / })).toBeDisabled();
    await line.getByRole('button', { name: 'nodejs.org ↗', exact: true }).click();
    await expect.poll(opened).toEqual(['https://nodejs.org/']);
  });
});

// Claude Code as npm installed it under a prefix whose node_modules this user can't write
const npmSeed: Seed = { uiState: { prefs: {} } };
const npmPaths = (home: string) => {
  const modules = path.join(home, 'npm-global', 'lib', 'node_modules');
  const pkg = path.join(modules, '@anthropic-ai', 'claude-code');
  return { modules, pkg, json: path.join(pkg, 'package.json'), bin: path.join(home, 'npm-global', 'bin', 'claude') };
};
const writeVersion = (file: string, version: string) =>
  fs.writeFileSync(file, JSON.stringify({ name: '@anthropic-ai/claude-code', version }));
npmSeed.files = (d) => {
  const p = npmPaths(d.home);
  fs.mkdirSync(p.pkg, { recursive: true });
  fs.mkdirSync(path.dirname(p.bin), { recursive: true });
  writeVersion(p.json, '1.0.0');
  const cli = path.join(p.pkg, 'cli.js');
  fs.writeFileSync(cli, `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(FAKE_CLAUDE).href)});\n`, { mode: 0o755 });
  fs.symlinkSync(cli, p.bin);
  fs.chmodSync(p.modules, 0o555);
  (npmSeed.uiState!.prefs as Record<string, unknown>).claudeBin = p.bin;
};

test.describe('an update to run by hand', () => {
  test.use({ harnesses: 'claude', seed: npmSeed });

  test('Copy copies the command and Re-check reads the version again', async ({ page, harness }) => {
    const p = npmPaths(harness.env.HOME);
    try {
      await openSettings(page, 'claude');
      const line = page.locator('[data-harness-version="claude"]');
      const command = 'npm install -g --prefix ~/npm-global @anthropic-ai/claude-code@latest';
      await expect(line).toContainText(`Needs admin rights: run ${command} yourself`);
      await line.getByRole('button', { name: 'Copy', exact: true }).click();
      await expect.poll(() => harness.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(command);
      await expect(toast(page, 'Copied command')).toBeVisible();

      // Windows alone says "run it in your terminal" (shared/harnessInstall.mjs packageExecutionBlock): main still reads
      // the install for real, and only that verdict is written over its answer
      await harness.app.evaluate(({ ipcMain }) => {
        const handlers = (ipcMain as any)._invokeHandlers;
        const real: Record<string, any> = {};
        for (const channel of ['harnessUpdates:state', 'harnessUpdates:check']) {
          real[channel] = handlers.get(channel);
          ipcMain.removeHandler(channel);
          ipcMain.handle(channel, async (e, ...args) => {
            const state = await real[channel](e, ...args);
            const harnesses = state.harnesses.map((h: any) =>
              h.harness === 'claude' ? { ...h, blockedReason: 'manual-terminal', updatable: false } : h,
            );
            return { ...state, harnesses };
          });
        }
        (globalThis as any).__realUpdates = real;
      });
      await openSettings(page, 'labs');
      await openSettings(page, 'claude');
      await expect(line).toContainText('Run the update command in your terminal, then re-check.');
      await expect(line.locator('.hver-version')).toHaveText('1.0.0');
      await harness.app.evaluate(({ clipboard }) => clipboard.clear());
      await line.getByRole('button', { name: 'Copy', exact: true }).click();
      await expect.poll(() => harness.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(command);
      // the command was run in a terminal
      writeVersion(p.json, '1.0.1');
      await spy(harness, ['claude:detect']);
      await line.getByRole('button', { name: 'Re-check', exact: true }).click();
      await expect(line.locator('.hver-version')).toHaveText('1.0.1');
      expect((await sent(harness, 'claude:detect')).length).toBeGreaterThan(0);

      // back to what main says; the newest version is installed, so there is nothing left to run
      await harness.app.evaluate(({ ipcMain }) => {
        for (const [channel, handler] of Object.entries((globalThis as any).__realUpdates)) {
          ipcMain.removeHandler(channel);
          ipcMain.handle(channel, handler as any);
        }
      });
      const latest = () =>
        page.evaluate(async () => {
          const state = await (window as any).native.harnessUpdates.state();
          return state.harnesses.find((h: any) => h.harness === 'claude')?.latest as string | null;
        });
      await expect.poll(latest).toMatch(/^\d+\.\d+/);
      const newest = (await latest())!;
      writeVersion(p.json, newest);
      await page.locator('.harness-head-action').click();
      await expect(line).toContainText(newest);
      await expect(line).not.toContainText('Needs admin rights');
      await expect(line.getByRole('button', { name: 'Copy', exact: true })).toHaveCount(0);
    } finally {
      fs.chmodSync(p.modules, 0o755);
    }
  });
});
