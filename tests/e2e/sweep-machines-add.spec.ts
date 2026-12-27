// Presses every button of the Add a machine sheet's later states: a found machine, the Add by command card (Copy, Cancel, Allow, Deny, Get a new command, Close), the pairing code after an install that left the machine unpaired, and a finished install's Start a chat on it. Main's answers are stood in (fixtures/standIpc.ts): no machine or relay is reached.
// e2e-runner: nightly
// e2e-covers: src/components/pages/settings/AddMachinePicker.tsx src/components/pages/settings/AddByCommandCard.tsx src/components/pages/settings/AddMachineSheet.tsx src/components/pages/settings/InstallCard.tsx
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { openConnections } from './fixtures/settings';
import { sent, stand } from './fixtures/standIpc';

test.skip(process.platform === 'win32', 'the Host settings are not offered on Windows runners');

// the machine the stood add answers with is one the registry lists, so the new chat can run on it
const ATTIC = {
  id: 'ssh:me@attic',
  name: 'attic',
  address: 'me@attic',
  socketPath: '',
  capabilities: {},
  harnesses: [],
  lastHeartbeat: null,
  setup: '',
};
test.use({
  harnesses: 'claude',
  env: { MOPILOT_HOST_DEV: '1', MOPILOT_FLAGS: 'host.codePair=0' },
  seed: { userData: { 'host-registry.json': { version: 1, hosts: [ATTIC] } } },
});

const FOUND = { source: 'network', name: 'attic', destination: 'me@attic', detail: 'me@attic.local', added: false, remoteLoginOff: false };

/** Main pushes an Add by command change to every window. */
const boot = (harness: Harness, view: Record<string, unknown>) =>
  harness.app.evaluate(({ BrowserWindow }, v) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('host:boot', v);
  }, view);

const waiting = () => ({
  value: {
    state: 'waiting',
    command: 'curl -fsSL https://relay.example.test/j/abc | sh',
    expiresAt: Date.now() + 900_000,
    machine: null,
    error: '',
  },
});
const ASKING = {
  state: 'asking',
  command: '',
  expiresAt: 0,
  machine: { name: 'garage', os: 'linux', arch: 'x64', user: 'ops', ip: '203.0.113.9' },
  error: '',
};

async function openSheet(page: Page) {
  await openConnections(page);
  await page.getByRole('region', { name: 'Machines' }).getByRole('button', { name: 'Add machine' }).click();
  const sheet = page.locator('.dialog', { hasText: 'Add a machine' });
  await expect(sheet.getByLabel('Machine', { exact: true })).toBeVisible();
  return sheet;
}

test('a found machine is added, and a finished install starts a chat on it', async ({ harness }) => {
  const page = harness.page;
  await stand(harness, {
    'host:discover': { value: [FOUND] },
    'host:add': {
      value: {
        ok: true,
        paired: true,
        id: 'ssh:me@attic',
        error: '',
        steps: [{ id: 'connect', label: 'Connect', state: 'ok', output: '' }],
      },
    },
    'host:fsList': { value: { path: '/h', roots: ['/h'], entries: [] } },
  });
  const sheet = await openSheet(page);
  await sheet.getByRole('option', { name: /attic/ }).click();
  await expect.poll(() => sent(harness, 'host:add')).toEqual([['me@attic']]);
  // the finished add opens the machine's folder picker; closing it leaves the install card
  const picker = page.getByRole('dialog', { name: 'Folder on attic' });
  await expect(picker).toBeVisible();
  await picker.getByRole('button', { name: 'Close' }).click();
  await expect(picker).toHaveCount(0);
  await expect(sheet).toContainText('attic is ready');
  await sheet.getByRole('button', { name: 'Start a chat on it' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('button.host-ctx')).toHaveAttribute('aria-label', /^Run on: attic/);
});

test('a failed install shows its steps under Details', async ({ harness }) => {
  const page = harness.page;
  await stand(harness, {
    'host:discover': { value: [] },
    'host:add': {
      value: {
        ok: false,
        paired: false,
        id: '',
        error: 'no space left on device',
        steps: [{ id: 'install', label: 'Install the Host', state: 'failed', output: 'no space left on device' }],
      },
    },
  });
  const sheet = await openSheet(page);
  await sheet.getByLabel('Machine', { exact: true }).fill('me@attic');
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  const steps = sheet.getByRole('list', { name: 'Install steps' });
  await expect(steps).toBeHidden();
  await sheet.getByText('Details', { exact: true }).click();
  await expect(steps).toContainText('Install the Host');
});

test('an unpaired machine takes a pairing code by Enter and by Pair, and Try again adds again', async ({ harness }) => {
  const page = harness.page;
  await stand(harness, {
    'host:discover': { value: [] },
    'host:add': { value: { ok: true, paired: false, id: 'ssh:me@attic', error: '', steps: [] } },
    'host:pair': { error: { message: 'That code does not match.' } },
  });
  const sheet = await openSheet(page);
  await sheet.getByLabel('Machine', { exact: true }).fill('me@attic');
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(sheet).toContainText('Couldn’t connect to me@attic yet.');
  await sheet.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(async () => (await sent(harness, 'host:add')).length).toBe(2);

  await sheet.getByText('Have a pairing code?').click();
  const code = sheet.getByLabel('Pairing code');
  await code.fill('ABCD1234');
  await code.press('Enter');
  await expect(sheet.getByRole('alert')).toContainText('That code does not match.');
  await expect.poll(() => sent(harness, 'host:pair')).toEqual([['ssh:me@attic', 'ABCD1234']]);

  await stand(harness, { 'host:pair': { value: null }, 'host:fsList': { value: { path: '/h', roots: ['/h'], entries: [] } } });
  await code.fill('WXYZ9999');
  await sheet.getByRole('button', { name: 'Pair', exact: true }).click();
  await expect(page.getByText('Paired me@attic')).toBeVisible();
  await expect.poll(async () => (await sent(harness, 'host:pair')).at(-1)).toEqual(['ssh:me@attic', 'WXYZ9999']);
});

test('Add by command: Copy, Cancel, Allow, Deny, Get a new command and Close', async ({ harness }) => {
  const page = harness.page;
  await stand(harness, {
    'host:discover': { value: [] },
    'host:bootStart': waiting(),
    'host:bootDeny': { value: null },
    'host:bootAllow': { value: { id: 'ssh:ops@garage' } },
  });
  const sheet = await openSheet(page);
  const command = sheet.getByRole('button', { name: 'Any network (add by command)' });
  const card = sheet.getByRole('group', { name: 'Add by command' });

  await command.click();
  await expect(card.locator('.host-boot-command')).toContainText('relay.example.test');
  await card.getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByText('Copied')).toBeVisible();
  await expect.poll(() => harness.app.evaluate(({ clipboard }) => clipboard.readText())).toContain('relay.example.test');
  // Cancel ends the command and closes the sheet
  await card.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(async () => (await sent(harness, 'host:bootDeny')).length).toBe(1);

  const reopen = async () => {
    await page.getByRole('region', { name: 'Machines' }).getByRole('button', { name: 'Add machine' }).click();
    await command.click();
    await expect(card.locator('.host-boot-command')).toBeVisible();
  };
  await reopen();
  await boot(harness, ASKING);
  await expect(card).toContainText('garage wants to join');
  await card.getByRole('button', { name: 'Didn’t run this? Deny' }).click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(async () => (await sent(harness, 'host:bootDeny')).length).toBe(2);

  await reopen();
  await boot(harness, { ...ASKING, state: 'expired', machine: null });
  await expect(card).toContainText('That command expired.');
  await card.getByRole('button', { name: 'Get a new command' }).click();
  await expect(card.locator('.host-boot-command')).toBeVisible();
  await boot(harness, ASKING);
  await card.getByRole('button', { name: 'Allow' }).click();
  await expect(page.getByText('Added garage')).toBeVisible();
  await expect.poll(async () => (await sent(harness, 'host:bootAllow')).length).toBe(1);
  await card.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
});
