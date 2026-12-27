// The machine list's controls that the machines sweep leaves out: muting one machine, rotating this Mac's key, the
// row menu's sign in and install, and removing a saved provider key.
// e2e-runner: nightly
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openConnections } from './fixtures/settings';
import { withPath } from './fixtures/nodeCommand';
import { FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';
import { sent, spy, stand } from './fixtures/standIpc';

test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-settings-machines-')));
// two signed out (one is the row's own button, the other sits in its menu) and one not installed
const harnesses = [
  { id: 'claude', detected: true, signedIn: true },
  { id: 'codex', detected: true, signedIn: false },
  { id: 'opencode', detected: true, signedIn: false },
  { id: 'antigravity', detected: false, signedIn: false, installable: true },
];
test.afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));
test.use({
  harnesses: 'claude',
  shellPath: [FAKE_SSH_BIN],
  env: {
    MOPILOT_HOST_DEV: '1',
    FAKE_HOST_ROOT: ROOT,
    FAKE_HOST_HARNESSES: JSON.stringify(harnesses),
    PATH: withPath([FAKE_SSH_BIN]),
  },
  seed: {
    uiState: { prefs: { sshHosts: ['me@box'] } },
    userData: {
      'host-registry.json': {
        version: 1,
        hosts: [
          {
            id: 'ssh:me@box',
            name: 'me@box',
            address: 'me@box',
            socketPath: '/h/host.sock',
            capabilities: { shell: true },
            harnesses,
            lastHeartbeat: Date.now(),
            setup: '',
          },
        ],
      },
    },
  },
});

test('a machine is muted and unmuted, and this Mac’s key rotates only after the question', async ({ page, harness }) => {
  await openConnections(page);
  const row = page.getByRole('region', { name: 'Machines' }).locator('.machine-item', { hasText: 'me@box' });
  const toggle = async (from: string, to: string) => {
    await row.getByRole('button', { name: /^More for/ }).click();
    await page.getByRole('menuitem', { name: new RegExp(`^${from}`) }).click();
    await row.getByRole('button', { name: /^More for/ }).click();
    await expect(page.getByRole('menuitem', { name: new RegExp(`^${to}`) })).toBeVisible();
    await page.keyboard.press('Escape');
  };
  await toggle('Mute', 'Unmute');
  await toggle('Unmute', 'Mute');

  // `host:rotateKey` answers in main's {value} envelope
  await stand(harness, { 'host:rotateKey': { value: { machines: 1, pending: [] } } });
  const rotate = page.getByRole('button', { name: 'Rotate this Mac’s key' });
  const ask = page.getByRole('group', { name: "Rotate this Mac's key" });
  await rotate.click();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  expect(await sent(harness, 'host:rotateKey')).toEqual([]);
  await rotate.click();
  await ask.getByRole('button', { name: 'Rotate', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Key rotation result' })).toContainText('New key on 1 machine.');
});

const onlineRow = async (page: Page) => {
  await openConnections(page);
  const row = page.getByRole('region', { name: 'Machines' }).locator('.machine-item', { hasText: 'me@box' });
  await expect(row.locator('.machine-status').first()).toContainText('Online', { timeout: 90_000 });
  return row;
};

test('the machine’s menu signs another agent in, and the row keeps its menu', async ({ page, harness }) => {
  const row = await onlineRow(page);
  await spy(harness, ['host:signin']);
  await row.getByRole('button', { name: /^More for/ }).click();
  await page
    .getByRole('menuitem', { name: /^Sign in to / })
    .first()
    .click();
  await expect.poll(async () => (await sent(harness, 'host:signin')).length).toBeGreaterThan(0);
  await expect(row.getByRole('button', { name: /^More for/ })).toBeVisible();
});

test('the machine’s menu installs a missing agent', async ({ page, harness }) => {
  const row = await onlineRow(page);
  await spy(harness, ['host:agentInstall']);
  await row.getByRole('button', { name: /^More for/ }).click();
  await page.getByRole('menuitem', { name: 'Install an agent…' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Install .+ on / })
    .first()
    .click();
  await expect.poll(async () => (await sent(harness, 'host:agentInstall')).length).toBeGreaterThan(0);
});

test('a saved provider key is removed', async ({ page, harness }) => {
  await stand(harness, {
    'host:apiKeys': { value: { anthropic: 'wxyz' } },
    'host:removeApiKey': { value: true },
  });
  await openConnections(page);
  await page.getByRole('button', { name: /How machines sign in/ }).click();
  await page.getByRole('radio', { name: /My API keys/ }).click();
  await page.getByRole('button', { name: 'Remove the Anthropic key' }).click();
  await expect.poll(() => sent(harness, 'host:removeApiKey')).toEqual([['anthropic']]);
  await expect(page.getByRole('button', { name: 'Remove the Anthropic key' })).toHaveCount(0);
});

test('How machines sign in: the organization fields, sign in and sign out', async ({ page, harness }) => {
  const config = { issuer: 'https://sso.test', clientId: 'mopilot', leaseHours: 8, access: { kind: 'gateway', gateways: {} } };
  const out = { configured: true, state: 'signedOut', config };
  await stand(harness, {
    'host:orgAccess': { value: out },
    'host:orgSignIn': { value: { ...out, state: 'signedIn' } },
    'host:orgSignOut': { value: out },
  });
  await openConnections(page);
  const opener = page.getByRole('button', { name: /How machines sign in/ });
  const sheet = page.getByRole('dialog', { name: 'How machines sign in' });
  await opener.click();
  await sheet.getByRole('radio', { name: /My organization/ }).click();
  await sheet.getByRole('button', { name: /^More: client ID/ }).click();
  await expect(sheet.getByLabel('Client ID')).toHaveValue('mopilot');
  await sheet.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await opener.click();
  await sheet.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(sheet.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
});
