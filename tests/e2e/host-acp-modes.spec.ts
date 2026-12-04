// A machine chat on an ACP agent with modes of its own (`chat.setConfigOption`, feature `acpModes`), in the real renderer against the fake `ssh` Host: the permission menu has a Mode group, a mode with no permission row is set on the machine and no older permission goes out over it,
// and Plan, which is a value of the agent's mode setting, is turned on and off on the machine while messages carry on.
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';
import { withPath } from './fixtures/nodeCommand';
import { FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';
import { connectSocket } from '../support/connectSocket';

// its machine is this runner (fixtures/fakeSsh.ts NO_HOST_HERE)
test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-acp-modes-')));
fs.mkdirSync(path.join(ROOT, 'app/.git'), { recursive: true });
// a short folder of its own: a Unix socket's path has a small limit
const RESIDENT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ha-')));
const SOCK = path.join(RESIDENT, 'h.sock');
const LOG = path.join(RESIDENT, 'host.log');

let resident: ChildProcess | null = null;
test.beforeAll(async () => {
  resident = spawn(process.execPath, [path.join(FAKE_SSH_BIN, 'host-chats.cjs')], {
    env: { ...process.env, FAKE_HOST_CHATS_SOCK: SOCK, FAKE_HOST_LOG: LOG, FAKE_HOST_ACP_MODES: '1' },
    stdio: 'ignore',
  });
  (await connectSocket(SOCK, 'the resident Host to accept a connection', { timeoutMs: 10_000 })).destroy();
});
test.afterAll(() => {
  resident?.kill();
  fs.rmSync(ROOT, { recursive: true, force: true });
  fs.rmSync(RESIDENT, { recursive: true, force: true });
});

const HARNESSES = [{ id: 'opencode', detected: true, signedIn: true, permissions: ['default', 'read-only', 'full-access'] }];

test.use({
  harnesses: 'claude',
  shellPath: [FAKE_SSH_BIN],
  env: {
    MOPILOT_HOST_DEV: '1',
    FAKE_HOST_ROOT: ROOT,
    FAKE_HOST_CHATS_SOCK: SOCK,
    FAKE_HOST_LOG: LOG,
    FAKE_HOST_ACP_MODES: '1',
    FAKE_HOST_HARNESSES: JSON.stringify(HARNESSES),
    PATH: withPath([FAKE_SSH_BIN]),
  },
  seed: {
    uiState: SYSTEM_THEME,
    userData: {
      'host-registry.json': {
        version: 1,
        hosts: [
          {
            id: 'ssh:me@box',
            name: 'box',
            address: 'me@box',
            socketPath: '/h/host.sock',
            capabilities: { shell: true },
            harnesses: HARNESSES,
            // read when the registry file is written, not when the worker loads this file (hostFixtureHeartbeat.invariant.test.ts)
            get lastHeartbeat() {
              return Date.now();
            },
            setup: '',
            hostKey: 'ab'.repeat(16),
          },
        ],
      },
    },
  },
});
test.setTimeout(240_000);

const asked = () =>
  fs
    .readFileSync(LOG, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> });
const since = (n: number) => asked().slice(n);

async function pickMachineFolder(page: Page) {
  const chip = page.locator('button.host-ctx');
  await expect(chip).toHaveAttribute('aria-label', 'Run on: This Mac, online', { timeout: 45_000 });
  await chip.click();
  await page
    .getByRole('menu', { name: 'My machines' })
    .getByRole('menuitemradio')
    .filter({ has: page.locator('.menu-title', { hasText: /^box$/ }) })
    .click();
  const dialog = page.locator('.dialog');
  await expect(dialog.locator('.host-picker-path')).toHaveText(ROOT, { timeout: 45_000 });
  await dialog.locator('.host-picker-open', { hasText: 'app' }).click();
  await dialog.getByRole('button', { name: 'Use this folder' }).click();
}

async function send(page: Page, text: string) {
  const box = page.locator('[data-composer-main="true"] [contenteditable="true"]').first();
  await box.click();
  await box.fill(text);
  await box.press('Enter');
  await expect(page.getByRole('main')).toContainText(`fake-host: ${text}`, { timeout: 60_000 });
  // the message is in the transcript once: the Mac's own row and the machine's are one
  await expect.soft(page.locator('.user-bubble', { hasText: text })).toHaveCount(1);
}

test('an agent’s own mode is set on the machine and kept, and its Plan is turned on and off there', async ({ harness }) => {
  const page = harness.page;
  await pickMachineFolder(page);
  await page.getByRole('button', { name: 'Select model' }).click();
  const title = page.getByRole('button', { name: 'Select harness and model' });
  if (await title.count()) await title.click();
  await page.locator('.hp-row', { hasText: /opencode/i }).click();
  await page.keyboard.press('Escape');
  await send(page, 'hello');

  const permissions = page.getByRole('button', { name: 'Change permissions', exact: true });
  await expect(permissions).toHaveText('Ask for approval', { timeout: 30_000 });
  await permissions.click();
  await expect(page.getByRole('group', { name: 'Mode' })).toBeVisible();
  await shootBoth(page, harness.app, 'host-acp-modes-menu');
  let mark = asked().length;
  await page
    .getByRole('group', { name: 'Mode' })
    .getByRole('menuitemradio', { name: /^Build/ })
    .click();
  await expect(permissions).toHaveText('Build', { timeout: 30_000 });
  await shootBoth(page, harness.app, 'host-acp-modes-own');
  await send(page, 'in my own mode');
  expect(
    since(mark)
      .filter((r) => r.method === 'chat.setConfigOption')
      .map((r) => r.params.value),
  ).toEqual(['build']);
  // nothing the Mac had picked before goes out over the mode
  expect(since(mark).filter((r) => r.method === 'chat.permit')).toEqual([]);
  await expect(permissions).toHaveText('Build');

  mark = asked().length;
  await page.getByRole('button', { name: 'Add files and more', exact: true }).click();
  await page.locator('.add-panel').getByText('Plan mode', { exact: true }).click();
  const chip = page.locator('.plan-chip');
  await expect(chip).toBeVisible({ timeout: 30_000 });
  await send(page, 'plan this');
  await shootBoth(page, harness.app, 'host-acp-modes-plan');
  await chip.click();
  await expect(chip).toHaveCount(0, { timeout: 30_000 });
  await expect(permissions).toHaveText('Build', { timeout: 30_000 });
  await send(page, 'and carry on');
  expect(
    since(mark)
      .filter((r) => r.method === 'chat.setConfigOption')
      .map((r) => r.params.value),
  ).toEqual(['plan', 'build']);
  expect(since(mark).filter((r) => r.method === 'chat.permit')).toEqual([]);
});
