// Settings → a basic harness → Extensions lists its MCP servers by name (opencode: its global settings and the project's
// opencode.json; Antigravity: mcp_config.json, read only), each with its source and a switch where MoPilot can turn it off
// for its own chats. Screenshots of both for the visual review.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { settingsEntry } from './fixtures/settings';
import { shoot } from './fixtures/shoot';

// needs a Mac, so the PR check runs it on its macOS runner (scripts/e2e-select.mjs MAC_ONLY_SPEC)
test.skip(process.platform !== 'darwin', 'a basic harness is admitted only with sage-mcp, which builds only on macOS');

test.use({
  harnesses: 'both',
  acp: { antigravity: {}, opencode: {} },
  seed: {
    // a new chat's folder is HOME here, so its opencode.json is "this project"
    files: ({ home }) => {
      const dir = path.join(home, '.config', 'opencode');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'opencode.json'),
        JSON.stringify({ mcp: { github: { type: 'remote', url: 'https://example.test/gh' } } }),
      );
      fs.writeFileSync(path.join(home, 'opencode.json'), JSON.stringify({ mcp: { docs: { type: 'local', command: ['docs-mcp'] } } }));
      const agy = path.join(home, '.gemini', 'config');
      fs.mkdirSync(agy, { recursive: true });
      fs.writeFileSync(
        path.join(agy, 'mcp_config.json'),
        JSON.stringify({ mcpServers: { search: { serverUrl: 'https://example.test/s' } } }),
      );
    },
  },
});

async function open(page: Page, label: string) {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await page.locator('.settings-nav .side-row', { has: page.locator('.side-row-label', { hasText: new RegExp(`^${label}$`) }) }).click();
  await page.locator('.settings-tabs').getByText('Extensions', { exact: true }).click();
}
const row = (page: Page, name: string) => page.locator('.settings-row', { hasText: name });

test('opencode lists its global and project servers, the project one always on', async ({ page }) => {
  await open(page, 'opencode');
  await expect(row(page, 'github')).toContainText('Global', { timeout: 30_000 });
  await shoot(page, 'opencode-extensions', { fullPage: true });
  await expect(page.getByText(/Load opencode's MCP servers|Project servers always load/)).toHaveCount(0);
  await expect(row(page, 'docs')).toContainText('This project');
  await expect(row(page, 'docs').getByRole('switch')).toBeDisabled();
  // the global one turns off for MoPilot's chats, and back on
  const github = row(page, 'github').getByRole('switch');
  await expect(github).toBeChecked();
  await github.click();
  await expect(github).not.toBeChecked();
  await github.click();
  await expect(github).toBeChecked();
});

test('Antigravity lists the servers in its own settings, read only', async ({ page }) => {
  await open(page, 'Antigravity');
  await expect(row(page, 'search')).toContainText('Global', { timeout: 30_000 });
  await shoot(page, 'antigravity-extensions', { fullPage: true });
  // one switch for the section, on and fixed; no switch per server
  await expect(page.locator('.settings-row', { hasText: 'Use these in MoPilot chats' }).getByRole('switch')).toBeDisabled();
  await expect(row(page, 'search').getByRole('switch')).toHaveCount(0);
});
