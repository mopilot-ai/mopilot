// Presses a machine group's menu (Mute, Unmute, Manage connection), its "Try again" after a failed read of the sessions started outside MoPilot, and the "Try again" of the read-only view of one of them, against the fake `ssh`. What the machine's Host would say of those sessions is stood in (fixtures/standIpc.ts).
// e2e-runner: nightly
// e2e-covers: src/components/sidebar/MachineGroups.tsx src/components/sidebar/MuteMenuItem.tsx src/components/thread/NativeSessionView.tsx
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Harness } from './fixtures/app';
import { sent, stand } from './fixtures/standIpc';
import { withPath } from './fixtures/nodeCommand';
import { FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';

// its machine is this runner (fixtures/fakeSsh.ts NO_HOST_HERE)
test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-sidebar-sweep-')));
test.afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const BOX = {
  id: 'ssh:me@box',
  name: 'box',
  address: 'me@box',
  socketPath: '/h/host.sock',
  capabilities: { shell: true },
  harnesses: [{ id: 'claude', detected: true, signedIn: true }],
  // read when the registry file is written (#3548)
  get lastHeartbeat() {
    return Date.now();
  },
  setup: '',
};

test.use({
  harnesses: 'claude',
  shellPath: [FAKE_SSH_BIN],
  env: {
    MOPILOT_HOST_DEV: '1',
    MOPILOT_FLAGS: 'hosts.nativeSessions=1',
    FAKE_HOST_ROOT: ROOT,
    PATH: withPath([FAKE_SSH_BIN]),
  },
  seed: {
    uiState: { prefs: { sidebarOrganize: 'machine' } },
    userData: { 'host-registry.json': { version: 1, hosts: [BOX] } },
  },
});

const index = (state: 'ready' | 'failed') => [
  {
    machineId: 'ssh:me@box',
    state,
    truncated: false,
    rows: [{ chatId: 'native:claude:outside', title: 'Outside work', state: 'idle', updatedAt: Date.now(), rev: 1 }],
  },
];

/**
 * Main stops answering for itself and pushes this as each machine's sessions. What it reads from the runner's own Host it
 * would still push at any moment, taking the row away under the click: those pushes are dropped from here on.
 */
async function sessions(harness: Harness, state: 'ready' | 'failed') {
  const value = index(state);
  await stand(harness, { 'host:nativeIndex': value });
  await harness.app.evaluate(({ BrowserWindow }, v) => {
    for (const w of BrowserWindow.getAllWindows()) {
      const contents = w.webContents as any;
      contents.sendAll ??= contents.send;
      contents.send = (channel: string, ...args: unknown[]) => channel !== 'host:nativeIndex' && contents.sendAll(channel, ...args);
      contents.sendAll('host:nativeIndex', v);
    }
  }, value);
}

test('the machine menu mutes, unmutes and manages; a failed session read and a failed session view are read again', async ({ harness }) => {
  const page = harness.page;
  const group = page.locator('.sidebar [data-machine-group="ssh:me@box"]');
  await expect(group.locator('.by-machine-dot.on')).toBeVisible({ timeout: 45_000 });

  const open = async () => {
    await group.locator('.project-row').hover();
    await group.getByRole('button', { name: 'Actions for box' }).click();
  };
  await open();
  await page.getByRole('menuitem', { name: 'Mute notifications', exact: true }).click();
  await open();
  await page.getByRole('menuitem', { name: 'Unmute notifications', exact: true }).click();
  await open();
  await expect(page.getByRole('menuitem', { name: 'Mute notifications', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Manage connection' }).click();
  await expect(page.locator('.machine-item[data-machine="ssh:me@box"]')).toHaveClass(/settings-row-found/);
  await page.locator('.side-row', { hasText: 'Back to app' }).click();

  await stand(harness, { 'host:nativeRetry': { value: null }, 'host:nativeRead': { error: { message: 'the pipe broke' } } });
  await sessions(harness, 'failed');
  const failed = group.locator('.native-failed');
  await expect(failed).toContainText("Couldn't read sessions on box.");
  await failed.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => sent(harness, 'host:nativeRetry')).toEqual([['ssh:me@box']]);
  await sessions(harness, 'ready');
  await expect(failed).toHaveCount(0);

  await group.locator('[data-native-session="native:claude:outside"]').click();
  const view = page.locator('[data-native-session-view="native:claude:outside"]');
  await expect(view.locator('.error-banner')).toContainText("Couldn't read this session on box.");
  const turn = {
    id: 't1',
    status: 'completed',
    items: [{ type: 'agentMessage', id: 'a1', text: 'read from the machine' }],
    startedAt: null,
    completedAt: null,
    durationMs: null,
    error: null,
    itemTimes: {},
  };
  await stand(harness, { 'host:nativeRead': { value: { turns: [turn], more: false, older: false } } });
  await view.getByRole('button', { name: 'Try again' }).click();
  await expect(view).toContainText('read from the machine');
  await expect(view.locator('.error-banner')).toHaveCount(0);
});
