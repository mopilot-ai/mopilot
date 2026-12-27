// Panel buttons that were broken and fixed: Add source closes its form, the quote bar's Escape keeps the pane, a refused ssh keeps its tab.
// e2e-runner: nightly
// e2e-covers: src/components/panels/SummarySources.tsx src/components/panels/files/QuoteSelection.tsx src/components/panels/SidePane.tsx src/components/panels/TermView.tsx src/components/pages/settings/Connections.tsx
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { connectSocket } from '../support/connectSocket';
import { test, expect, type Harness } from './fixtures/app';
import { FAKE_SSH, FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';
import { openHarnessList } from './fixtures/harnessPicker';
import { withPath } from './fixtures/nodeCommand';
import { openConnections } from './fixtures/settings';

test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fixed-panels-e2e-')));
const FOLDER = path.join(ROOT, 'app');
fs.mkdirSync(path.join(FOLDER, '.git'), { recursive: true });
fs.writeFileSync(path.join(FOLDER, 'README.md'), 'first line of the remote file\nsecond line of the remote file\n');
const AGENTS = [{ id: 'kimi', detected: true, signedIn: true, models: [{ id: 'kimi-remote', name: 'Kimi Remote', default: true }] }];
const registry = () => ({
  version: 1,
  hosts: [
    {
      id: 'ssh:me@box',
      name: 'box',
      address: 'me@box',
      socketPath: '/h/host.sock',
      capabilities: { shell: true },
      harnesses: AGENTS,
      // read when the registry is written, so a spec late in a shard does not seed a stale machine
      get lastHeartbeat() {
        return Date.now();
      },
      setup: '',
    },
  ],
});
const HOST_ENV = {
  MOPILOT_HOST_DEV: '1',
  FAKE_HOST_ROOT: ROOT,
  FAKE_HOST_HARNESSES: JSON.stringify(AGENTS),
  PATH: withPath([FAKE_SSH_BIN]),
};

test.afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

test.describe('summary', () => {
  test.use({ harnesses: 'codex', seed: { uiState: { summaryOpen: true } } });

  test('Add source pressed a second time closes its form', async ({ page }) => {
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill('hello sources');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('main').getByText('fake-codex: hello sources', { exact: true })).toBeVisible();
    const sources = page.locator('.summary-section');
    const add = sources.getByRole('button', { name: 'Add source', exact: true });
    const url = sources.getByRole('textbox', { name: 'Source URL', exact: true });
    await expect(add).toHaveAttribute('aria-expanded', 'false');
    await add.click();
    await expect(url).toBeVisible();
    await expect(add).toHaveAttribute('aria-expanded', 'true');
    await add.click();
    await expect(url).toHaveCount(0);
    await expect(add).toHaveAttribute('aria-expanded', 'false');
  });
});

// a machine's file: this Mac's editor takes Escape itself, so only this viewer showed the pane going away
test.describe('a file on a machine', () => {
  const resident = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fp-')));
  const sock = path.join(resident, 'h.sock');
  let host: ChildProcess | null = null;
  test.beforeAll(async () => {
    host = spawn(process.execPath, [path.join(FAKE_SSH, 'host-chats.cjs')], {
      env: { ...process.env, FAKE_HOST_CHATS_SOCK: sock },
      stdio: 'ignore',
    });
    (await connectSocket(sock, 'the resident Host to accept a connection', { timeoutMs: 10_000 })).destroy();
  });
  test.afterAll(() => {
    host?.kill();
    fs.rmSync(resident, { recursive: true, force: true });
  });
  test.use({
    harnesses: 'codex',
    acp: { kimi: {} },
    shellPath: [FAKE_SSH_BIN],
    env: { ...HOST_ENV, FAKE_HOST_CHATS_SOCK: sock },
    seed: { userData: { 'host-registry.json': registry() } },
  });

  async function startOnMachine(page: Page) {
    await openHarnessList(page);
    await page.locator('.hp-harnesses .hp-row', { hasText: 'Kimi Code' }).click();
    await page.locator('.ctxbar .ctx-btn').first().click();
    await page.getByText('Folder on box…').click({ timeout: 45_000 });
    const dialog = page.locator('.dialog');
    await expect(dialog.locator('.host-picker-path')).toHaveText(ROOT, { timeout: 45_000 });
    await dialog.locator('.host-picker-open', { hasText: 'app' }).click();
    await expect(dialog.locator('.host-picker-path')).toHaveText(FOLDER);
    await dialog.getByRole('button', { name: 'Use this folder' }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('hello box');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('main').getByText('fake-host: hello box', { exact: true })).toBeVisible({ timeout: 45_000 });
  }

  test('Escape with the quote bar up closes the bar only; the side pane and the file stay', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await startOnMachine(page);
    await harness.app.evaluate(({ Menu }) => {
      const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
        for (const i of items) {
          if (i.label === 'Toggle Navigation Panel') return i;
          const sub = i.submenu && find(i.submenu.items);
          if (sub) return sub;
        }
      };
      find(Menu.getApplicationMenu()!.items)!.click();
    });
    await page.locator('.files-tree .file-node', { hasText: 'README.md' }).click({ timeout: 30_000 });
    const file = page.locator('.remote-file-text');
    await expect(file).toContainText('first line of the remote file');
    // a word picked by hand once the pane has stopped moving, which also takes focus off the tree row
    await file
      .locator('span')
      .first()
      .dblclick({ position: { x: 12, y: 8 } });
    const bar = page.getByRole('button', { name: 'Add to chat', exact: true });
    await expect(bar).toBeVisible();
    const pane = page.locator('.side-pane');
    await expect(pane).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(bar).toHaveCount(0);
    await expect(page.locator('.side-pane.leaving')).toHaveCount(0);
    await expect(pane).toBeVisible();
    await expect(file).toBeVisible();
    // with no bar up the same key is the pane's: what the first press would have done without the fix
    await page.keyboard.press('Escape');
    await expect(pane).toBeHidden();
  });
});

/** The app asks for /usr/bin/ssh by its full path, so the refusing one is swapped in where main starts the terminal. */
async function refuseSsh(harness: Harness) {
  const ssh = path.join(harness.dir, 'refusing-ssh');
  const script = '#!/bin/sh\nfor a; do to=$a; done\necho "$to: Permission denied (publickey)." >&2\nexit 255\n';
  fs.writeFileSync(ssh, script, { mode: 0o755 });
  await harness.app.evaluate(({ ipcMain }, ssh) => {
    const g = globalThis as any;
    g.__asked = [];
    const real = (ipcMain as any)._invokeHandlers.get('platform:pty:spawn');
    ipcMain.removeHandler('platform:pty:spawn');
    ipcMain.handle('platform:pty:spawn', (e, id, opts) => {
      g.__asked.push(opts.command);
      return real(e, id, { ...opts, command: [ssh, ...opts.command.slice(1)] });
    });
  }, ssh);
}

/** The terminal tab outlives its ssh, with the reason and the exit line on screen. */
async function refusedTabStays(page: Page, harness: Harness, to: string) {
  await expect.poll(() => harness.app.evaluate(() => (globalThis as any).__asked)).toEqual([['/usr/bin/ssh', '--', to]]);
  const rows = page.locator('.pane-term .xterm-rows');
  await expect(rows).toContainText(`${to}: Permission denied (publickey).`, { timeout: 30_000 });
  await expect(rows).toContainText('process exited with code 255');
  await expect(page.locator('[data-term-tab]')).toHaveCount(1);
  await expect(page.locator('[data-term-tab]')).toHaveAttribute('aria-label', to);
}

const sshGroup = (page: Page) => page.locator('.settings-group', { has: page.getByRole('heading', { name: 'SSH hosts' }) });

test.describe('SSH hosts without machines', () => {
  test.use({ harnesses: 'claude', env: { MOPILOT_FLAGS: 'host.enabled=0' }, seed: { uiState: { prefs: { sshHosts: ['me@box'] } } } });

  test('Open terminal on a saved address keeps its tab when ssh is refused', async ({ page, harness }) => {
    await refuseSsh(harness);
    await openConnections(page);
    const open = sshGroup(page).getByRole('button', { name: 'Open terminal', exact: true });
    await expect(open).toBeVisible();
    await expect(page.locator('[data-term-tab]')).toHaveCount(0);
    await open.click();
    await refusedTabStays(page, harness, 'me@box');
  });
});

test.describe('SSH hosts under the machines', () => {
  test.use({
    harnesses: 'claude',
    shellPath: [FAKE_SSH_BIN],
    env: HOST_ENV,
    seed: { uiState: { prefs: { sshHosts: ['me@box', 'plain@other'] } }, userData: { 'host-registry.json': registry() } },
  });

  test('More > Open terminal keeps its tab when ssh is refused', async ({ page, harness }) => {
    await refuseSsh(harness);
    await openConnections(page);
    await expect(page.getByRole('region', { name: 'Machines' }).locator('[data-machine="ssh:me@box"]')).toBeVisible();
    const hosts = sshGroup(page);
    await expect(hosts.getByRole('button', { name: 'Set up', exact: true })).toBeVisible();
    await hosts.getByRole('button', { name: 'More for plain@other' }).click();
    await expect(page.locator('[data-term-tab]')).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Open terminal' }).click();
    await refusedTabStays(page, harness, 'plain@other');
  });
});
