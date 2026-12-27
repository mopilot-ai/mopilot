// Upkeep that does not get in the way, in the real app: an app update that waits on a metered network until "Download
// now", Claude Code updating itself only once its chat has ended, and a suggested next message taken with Tab.
// e2e-covers: electron/updates/waits.cjs electron/harness/autoUpdates.cjs src/components/composer/NextStepHint.tsx
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { FAKE_CLAUDE, expect, test } from './fixtures/app';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

test.skip(process.platform === 'win32', 'the npm install made here is a Unix one');

// Claude Code as an npm global install: the fake CLI behind the package's own entry, and an npm that "installs" a version
const prefix = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-upkeep-')));
const pkg = path.join(prefix, 'lib', 'node_modules', '@anthropic-ai', 'claude-code');
const manifest = path.join(pkg, 'package.json');
const bin = path.join(prefix, 'bin', 'claude');
const installed = (version: string) => fs.writeFileSync(manifest, JSON.stringify({ name: '@anthropic-ai/claude-code', version }));
fs.mkdirSync(pkg, { recursive: true });
fs.mkdirSync(path.dirname(bin), { recursive: true });
fs.writeFileSync(
  path.join(pkg, 'cli.mjs'),
  `#!/usr/bin/env node
import fs from 'node:fs';
if (process.argv[2] === '--version') {
  process.stdout.write(JSON.parse(fs.readFileSync(${JSON.stringify(manifest)}, 'utf8')).version + ' (Claude Code)\\n');
  process.exit(0);
}
fs.writeFileSync(${JSON.stringify(path.join(prefix, 'ran'))}, process.argv.slice(2).join(' '));
// a turn that asks for it is followed by Claude Code's own predicted next message
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk, ...rest) => {
  const out = write(chunk, ...rest);
  const line = String(chunk);
  if (line.includes('"type":"result"') && line.includes('SUGGEST'))
    setTimeout(() => write(JSON.stringify({ type: 'prompt_suggestion', suggestion: 'Run the tests', session_id: JSON.parse(line).session_id }) + '\\n'), 300);
  return out;
};
await import(${JSON.stringify(FAKE_CLAUDE)});
`,
  { mode: 0o755 },
);
fs.symlinkSync(path.join(pkg, 'cli.mjs'), bin);
fs.writeFileSync(
  path.join(prefix, 'bin', 'npm'),
  `#!/bin/sh\nprintf '{"name":"@anthropic-ai/claude-code","version":"2.1.999"}' > '${manifest}'\necho added 1 package\n`,
  { mode: 0o755 },
);

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });

test.describe('an app update', () => {
  test.use({ mainRequire: [path.join(__dirname, 'fixtures', 'update-hook.cjs')] });

  test('app-upkeep: on a metered network the update waits, and Download now takes it', async ({ page, harness }) => {
    await expect(composer(page)).toBeVisible();
    await harness.app.evaluate(() => (globalThis as any).__updateHook.offer('9.9.9', 'wifi'));
    const row = page.getByRole('button', { name: 'Waiting for Wi-Fi. Download now' });
    await expect(row).toBeVisible();
    await shootBoth(page, harness.app, 'update-waiting-sidebar');
    await page.locator('.sidebar-title').first().click();
    await settingsEntry(page).click();
    await openSettingsSection(page, 'about');
    await expect(page.getByText('Version 9.9.9 · Waiting for Wi-Fi')).toBeVisible();
    await shootBoth(page, harness.app, 'update-waiting-about');
    await page.getByRole('main').getByRole('button', { name: 'Download now', exact: true }).click();
    await expect(page.getByText(/^Downloading/).first()).toBeVisible();
  });
});

test.describe('agents', () => {
  // the chats and the update check run the npm install, as a chosen path
  test.use({ seed: { uiState: { prefs: { ...SYSTEM_THEME.prefs, claudeBin: bin } } } });
  test.beforeEach(() => installed('2.1.300'));

  test('app-upkeep: a suggested next message is taken with Tab, and Claude Code updates itself after its chat ends', async ({
    page,
    harness,
  }) => {
    test.setTimeout(120_000);
    // the npm registry, as main reads it
    await harness.app.evaluate(({ net }) => {
      const real = net.fetch.bind(net);
      net.fetch = (async (url: string, options?: any) =>
        String(url).startsWith('https://registry.npmjs.org/')
          ? new Response(JSON.stringify({ version: '2.1.999' }))
          : real(url, options)) as typeof net.fetch;
    });

    await send(page, 'Please SUGGEST something');
    await expect(page.getByRole('main').getByText('fake-claude: Please SUGGEST something')).toBeVisible();
    // the chats run the npm install, not the plain fake
    await expect.poll(() => fs.existsSync(path.join(prefix, 'ran'))).toBe(true);
    const take = page.getByRole('button', { name: 'Use the suggested message' });
    await expect(take).toBeVisible();
    await shootBoth(page, harness.app, 'next-step');
    await composer(page).focus();
    await page.keyboard.press('Tab');
    await expect(composer(page)).toHaveText('Run the tests');
    await expect(take).toHaveCount(0);
    await composer(page).fill('');

    await send(page, 'Think about it AFTERTOOLHOLD');
    await expect(page.getByRole('button', { name: /^Stop/ }).first()).toBeVisible();
    await page.locator('.sidebar-title').first().click();
    await settingsEntry(page).click();
    await openSettingsSection(page, 'claude');
    await page.locator('.settings-tabs').getByText('Advanced', { exact: true }).click();
    await page.getByRole('button', { name: /^New versions of Claude Code/ }).click();
    await page.locator('[role^="menuitem"], [role="option"]').filter({ hasText: 'Update by itself' }).click();
    await expect(page.getByText(/Waiting for 1 chat/)).toBeVisible();
    expect(fs.readFileSync(manifest, 'utf8')).toContain('2.1.300');
    await shootBoth(page, harness.app, 'agent-update-waiting');

    fs.writeFileSync(path.join(harness.dir, 'fake-claude.jsonl.release'), '');
    await expect(page.getByText(/Updated from 2\.1\.300/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/2\.1\.999/).first()).toBeVisible();
    await shootBoth(page, harness.app, 'agent-updated');
  });
});
