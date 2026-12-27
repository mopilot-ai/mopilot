// A confirmed quit hides every window at once, while its cleanup still runs, and before its goals are paused
// (electron/platform/exitGate.cjs, app/updates.cjs); a restart to update and a quit that waits for an install keep them.
import { after, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { deferred, tick } from './support/async-scenarios.ts';
import { flush, loadMain, unloadMain } from './support/electron-main-harness.ts';

const require = createRequire(import.meta.url);
const real = require('../electron/platform/exitGate.cjs');
const { installerPending } = require('../electron/app/installerQuit.cjs');

function gate(o: Record<string, unknown> = {}) {
  const steps: string[] = [];
  const paused = deferred();
  const g = new real.ExitGate({
    collect: async () => ({ ...real.summarize({ chats: [], get: () => null, kindOf: () => null }), goals: [{ kind: 'claude' }] }),
    confirm: async () => (steps.push('asked'), true),
    confirmClose: () => 'always',
    pauseClaude: () => (steps.push('pausing'), paused.promise),
    committed: (reason: string) => steps.push(`committed ${reason}`),
    ...o,
  });
  return { g, steps, paused };
}

test('committed comes after the answer and before the pause, while the pause still runs', async () => {
  const { g, steps, paused } = gate();
  const done = g.request('quit');
  await tick();
  assert.deepEqual(steps, ['asked', 'committed quit', 'pausing']);
  assert.equal(g.passed, false);
  paused.resolve(undefined);
  assert.equal(await done, true);
});

test('a quit the person cancels, or one that cannot stop a background chat, commits nothing', async () => {
  const cancelled = gate({ confirm: async () => false });
  assert.equal(await cancelled.g.request('quit'), false);
  assert.deepEqual(cancelled.steps, []);
  const failed = gate({
    confirm: async () => 'stop',
    stopKeeps: async () => Promise.reject(new Error('host gone')),
  });
  await assert.rejects(failed.g.request('quit'), /host gone/);
  assert.deepEqual(failed.steps, []);
});

test('an install still running or unchecked, and an admission in flight, are pending', () => {
  const runs = (list: unknown[]) => ({ list: () => list });
  assert.equal(installerPending(null, null), false);
  assert.equal(installerPending(runs([{ state: 'exited', checked: true }]), { inflight: new Map() }), false);
  assert.equal(installerPending(runs([{ state: 'running', checked: true }]), null), true);
  assert.equal(installerPending(runs([{ state: 'exited', checked: false }]), null), true);
  assert.equal(installerPending(null, { inflight: new Map([[1, 1]]) }), true);
});

after(() => unloadMain());

test('the windows stay while the exit gate asks, and go as soon as the quit is confirmed, before its cleanup ends', async () => {
  const cleanup = deferred<void>();
  const h = await loadMain({ before: (h) => h.claude.closeAll.mock.mockImplementation(() => cleanup.promise) });
  await h.ready();
  const win = h.windows[0];
  win.show();
  const gate = h.inst.exitGate[0];
  gate.request = mock.fn(async () => false);
  const e = { preventDefault: mock.fn() };
  h.app.emit('before-quit', e);
  await flush();
  assert.equal(win.isVisible(), true, "the gate's question is shown in the window");
  const { appLeaves } = h.mod('platform/winbin.cjs');
  assert.equal(appLeaves.mock.callCount(), 0, 'a quit that is still a question changes nothing about how a program is stopped');
  gate.passed = true;
  h.app.emit('before-quit', e);
  assert.equal(win.isVisible(), false, 'confirmed: the window goes at once');
  assert.equal(appLeaves.mock.callCount(), 1, 'from here a stop signals at once: the app may be gone before anything later');
  assert.equal(h.app.quit.mock.callCount(), 0, 'while the cleanup still holds the quit');
  // a second launch or a notification click meanwhile brings no window back
  h.app.emit('second-instance');
  assert.equal(win.isVisible(), false);
  // a window already hidden, or already gone, is left alone
  win.hide = mock.fn();
  h.app.emit('before-quit', e);
  assert.equal(win.hide.mock.callCount(), 0);
  win.destroyed = true;
  h.app.emit('before-quit', e);
  // with the window gone, one made for a second launch stays hidden too
  h.app.emit('second-instance');
  assert.equal(h.windows.length, 2);
  assert.equal(h.windows[1].isVisible(), false);
  cleanup.resolve();
  await flush();
  assert.equal(h.app.quit.mock.callCount(), 1);
  // the quit goes on: what main holds in memory and writes behind is written before the process ends, and not before the quit is confirmed
  const chats = h.inst.ChatsStore[0];
  assert.equal(chats.flush.mock.callCount(), 0);
  h.app.emit('before-quit', e);
  await flush();
  assert.equal(chats.flush.mock.callCount(), 1);
});

test('confirmed quit gives the Host its cleanup window before closing the connection', async () => {
  const retired = deferred<void>();
  const retireHostSideChats = mock.fn(() => retired.promise);
  const h = await loadMain({
    before: (h) => {
      h.mods['electron/app/ipc/host.cjs'] = {
        register: (_ipc: unknown, { live }: any) => {
          live.acpHost.items.drain = () => Promise.resolve();
          live.retireHostSideChats = retireHostSideChats;
        },
      };
    },
  });
  await h.ready();
  h.inst.exitGate[0].passed = true;
  h.app.emit('before-quit', { preventDefault: mock.fn() });
  await flush();
  assert.deepEqual(retireHostSideChats.mock.calls[0]?.arguments, [3000]);
  assert.equal(h.app.quit.mock.callCount(), 0);
  retired.resolve();
  await flush();
  assert.equal(h.app.quit.mock.callCount(), 1);
});
