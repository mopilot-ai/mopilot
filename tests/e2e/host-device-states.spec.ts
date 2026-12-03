// Settings → Connections → Control other devices, the states of a device row (#5576 row 9): a machine this Mac is still asking says the step (Waiting for device) instead of Offline, one with a turn running that another client started wears Busy until it ends, and a Host too old to list its chats says Update required with the two versions. Fake Hosts behind a fake ssh. Both themes.
// e2e-covers: src/components/pages/settings/HostMachines.tsx src/components/pages/settings/MachineRow.tsx src/lib/machineStatus.ts electron/host/connectPhases.cjs
import fs from 'node:fs';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { type ChildProcess, spawn } from 'node:child_process';
import { connectSocket } from '../support/connectSocket';
import { test, expect } from './fixtures/app';
import { openConnections } from './fixtures/settings';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';
import { withPath } from './fixtures/nodeCommand';
import { FAKE_SSH, FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';

// its machine is this runner (fixtures/fakeSsh.ts NO_HOST_HERE)
test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-states-e2e-')));
const RESIDENT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hds-')));
const SOCK = path.join(RESIDENT, 'h.sock');
const harnesses = [{ id: 'claude', detected: true, signedIn: true }];
const machine = (name: string, lastHeartbeat: () => number) => ({
  id: `ssh:me@${name}`,
  name,
  address: `me@${name}`,
  socketPath: '/h/host.sock',
  capabilities: { shell: true },
  harnesses,
  // read when the registry file is written (#3548)
  get lastHeartbeat() {
    return lastHeartbeat();
  },
  setup: '',
});

let resident: ChildProcess | null = null;
test.beforeAll(async () => {
  resident = spawn(process.execPath, [path.join(FAKE_SSH, 'host-chats.cjs')], {
    env: { ...process.env, FAKE_HOST_CHATS_SOCK: SOCK },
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
    FAKE_HOST_CHAT_LIST: '1',
    FAKE_HOST_HARNESSES: JSON.stringify(harnesses),
    FAKE_HOST_HANG: 'me@slow',
    FAKE_HOST_NO_CHAT_LIST: 'me@old',
    FAKE_HOST_VERSIONS: JSON.stringify({ 'me@old': { build: 'an-older-build', appVersion: '0.1.0' } }),
    PATH: withPath([FAKE_SSH_BIN]),
  },
  seed: {
    // an older Host is not brought up to date by itself here: its row is what is shown
    uiState: { prefs: { ...SYSTEM_THEME.prefs, autoUpdate: false } },
    userData: {
      'host-registry.json': {
        version: 1,
        hosts: [machine('box', () => Date.now()), machine('old', () => Date.now()), machine('slow', () => Date.now() - 3_600_000)],
      },
    },
  },
});
test.setTimeout(300_000);

/** One request to the resident Host's own socket, as a client it has never seen. */
async function asAnotherClient(method: string, params: Record<string, unknown>) {
  const socket = await connectSocket(SOCK, 'the resident Host to accept a connection', { timeoutMs: 10_000 });
  socket.setEncoding('utf8');
  socket.write(`${JSON.stringify({ id: 1, method, params })}\n`);
  await once(socket, 'data');
  socket.destroy();
}

test('a device row says the step of an ask under way, Busy while a turn runs there, and Update required for a Host too old to list its chats', async ({
  page,
  harness,
}) => {
  await openConnections(page);
  const machines = page.getByRole('region', { name: 'Machines' });
  const row = (name: string) => machines.locator('.machine-item', { has: page.locator('.machine-name', { hasText: name }) });
  // its tunnel never comes up: once the first ask gave up the row offers Check again, whose ask says what it waits for, not Offline
  await row('slow').getByRole('button', { name: 'Check again slow' }).click({ timeout: 90_000 });
  await expect(row('slow').locator('.machine-status')).toHaveText('Waiting for device', { timeout: 14_000 });
  await expect(row('old').locator('.machine-status')).toHaveText('Update required', { timeout: 45_000 });
  await expect(row('old').getByRole('button', { name: 'Update the Host on old' })).toHaveText('Update');
  await expect(row('box').locator('.machine-status')).toHaveText('Online · Claude Code', { timeout: 45_000 });
  await expect(row('box').locator('.machine-busy')).toHaveCount(0);
  await asAnotherClient('fake.seed', { chatId: 'claude:busy', title: 'Long run', folder: ROOT, startedBy: 'the Mini', text: 'slow' });
  await expect(row('box').locator('.machine-busy')).toHaveText('Busy', { timeout: 45_000 });
  await shootBoth(page, harness.app, 'settings-device-states');
  await asAnotherClient('chat.stop', { chatId: 'claude:busy' });
  await expect(row('box').locator('.machine-busy')).toHaveCount(0, { timeout: 45_000 });
});
