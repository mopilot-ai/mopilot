// A large paste sent to a chat on a machine: the text is uploaded whole and lands there as "pasted-text.txt", the agent is handed that file, and the sent message shows the "Pasted text" chip.
// The machine is the fake `ssh` (fixtures/fake-ssh) with a Host that takes files.
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { readJsonLineLog } from '../../scripts/fixture-json-log.mjs';
import { connectSocket } from '../support/connectSocket';
import { test, expect } from './fixtures/app';
import { FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';
import { withPath } from './fixtures/nodeCommand';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

// its machine is this runner (fixtures/fakeSsh.ts NO_HOST_HERE)
test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'paste-box-')));
fs.mkdirSync(path.join(ROOT, 'app/.git'), { recursive: true });
// a short folder of its own: a Unix socket's path has a small limit
const RESIDENT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pb-')));
const SOCK = path.join(RESIDENT, 'h.sock');
const LOG = path.join(RESIDENT, 'host.log');
const HARNESSES = [{ id: 'opencode', detected: true, signedIn: true, permissions: ['default', 'read-only', 'full-access'] }];

let resident: ChildProcess | null = null;
test.beforeAll(async () => {
  resident = spawn(process.execPath, [path.join(FAKE_SSH_BIN, 'host-chats.cjs')], {
    env: { ...process.env, FAKE_HOST_ROOT: ROOT, FAKE_HOST_CHATS_SOCK: SOCK, FAKE_HOST_LOG: LOG, FAKE_HOST_FILES: '1' },
    stdio: 'ignore',
  });
  (await connectSocket(SOCK, 'the resident Host to accept a connection', { timeoutMs: 10_000 })).destroy();
});
test.afterAll(() => {
  resident?.kill();
  fs.rmSync(ROOT, { recursive: true, force: true });
  fs.rmSync(RESIDENT, { recursive: true, force: true });
});

test.use({
  harnesses: 'claude',
  shellPath: [FAKE_SSH_BIN],
  env: {
    MOPILOT_HOST_DEV: '1',
    FAKE_HOST_ROOT: ROOT,
    FAKE_HOST_CHATS_SOCK: SOCK,
    FAKE_HOST_LOG: LOG,
    FAKE_HOST_FILES: '1',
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
test.setTimeout(180_000);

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

test('a large paste reaches the machine whole, under its own name, and the message shows its chip', async ({ harness }) => {
  const page = harness.page;
  await pickMachineFolder(page);
  await page.getByRole('button', { name: 'Select model' }).click();
  const title = page.getByRole('button', { name: 'Select harness and model' });
  if (await title.count()) await title.click();
  await page.locator('.hp-row', { hasText: /opencode/i }).click();
  await page.keyboard.press('Escape');

  const pasted = `needle-start ${'x'.repeat(40 * 1024)} needle-end`;
  const box = page.locator('[data-composer-main="true"] [contenteditable="true"]').first();
  await box.focus();
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    document.activeElement?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, pasted);
  await expect(page.locator('.attachment .attachment-name')).toHaveText(['Pasted text · 40 KB']);
  await box.fill('read this');
  await box.press('Enter');

  await expect(page.getByRole('main')).toContainText(`fake-host: read this [files: pasted-text.txt; ${pasted.length} bytes]`, {
    timeout: 60_000,
  });
  // what the agent on the machine was handed is a file there with every character of the paste
  type Logged = { method: string; params: { input: { type: string; path?: string }[] } };
  const input = (readJsonLineLog(LOG) as Logged[]).find((c) => c.method === 'turn.input')?.params.input ?? [];
  const there = input.find((part) => part.type === 'mention')?.path ?? '';
  expect(there.startsWith(ROOT)).toBe(true);
  expect(fs.readFileSync(there, 'utf8')).toBe(pasted);
  await expect(page.locator('.user-message .mention-chip')).toHaveText(['Pasted text']);
  await shootBoth(page, harness.app, 'pasted-text-on-a-machine');
});
