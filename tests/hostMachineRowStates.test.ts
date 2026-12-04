// What a device row adds from this Mac's other sources (#5576 row 9): Busy while its chat list shows a running turn, Update required for an outdated Host that cannot list its chats, and the connecting and failed states main sends.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, resetCtl, responses, useStore, defaultState, render, text, flush, act, click } from './support/settings-harness.ts';

await setup();
await import('../src/lib/native/host.ts');
const { createElement: h } = await import('react');
const { HostMachines } = await import('../src/components/pages/settings/HostMachines.tsx');

const MINI = {
  id: 'ssh:mini',
  name: 'mini',
  status: 'online',
  note: 'SSH · Claude Code',
  signin: null,
  capabilities: { iab: false, cu: false },
  agents: [{ id: 'claude', label: 'Claude Code', state: 'ready', reason: '' }],
};
const chat = (state: string, rev: number) => ({
  chatId: 'c1',
  title: 't',
  harness: 'claude',
  createdAt: 1,
  updatedAt: rev,
  epoch: 1,
  rev,
  state,
});
const list = (state: string, rows: unknown[]) => [{ machineId: 'ssh:mini', state, truncated: false, rows }];
let pushMachines: (v: unknown) => void = () => undefined;
let pushIndex: (v: unknown) => void = () => undefined;

beforeEach(() => {
  resetCtl();
  useStore.setState({ ...defaultState(), route: { name: 'settings', section: 'connections' } }, true);
  Object.assign(responses, {
    'host.access': true,
    'host.onAccess': () => () => undefined,
    'host.machines': () => Promise.resolve({ machines: [MINI], resolved: true }),
    'host.onMachines': (cb: (v: unknown) => void) => ((pushMachines = cb), () => undefined),
    'host.onInstallStep': () => () => undefined,
    'host.onSignin': () => () => undefined,
    'app.info': () => Promise.resolve({ version: '0.4.108' }),
    'hostChats.list': () => Promise.resolve(list('ready', [chat('idle', 1)])),
    'hostChats.onChanged': (cb: (v: unknown) => void) => ((pushIndex = cb), () => undefined),
  });
});

test('a machine with a running turn, whoever started it, is Busy; a stale Host that cannot list its chats needs its update', async () => {
  const { host: root, unmount } = await render(h(HostMachines));
  await flush();
  const badge = () => root.querySelector('.machine-busy')?.textContent ?? null;
  const status = () => text(root.querySelector('.machine-status'));
  const chats = async (v: unknown) => {
    await act(async () => pushIndex(v));
    await flush();
  };
  const machine = async (o: object) => {
    await act(async () => pushMachines({ machines: [{ ...MINI, ...o }], resolved: true }));
    await flush();
  };
  assert.equal(badge(), null);
  await chats(list('ready', [chat('running', 2)]));
  assert.equal(badge(), 'Busy');
  await chats(list('stale', [chat('running', 3)]));
  assert.equal(badge(), null, 'a kept list is no proof a turn still runs');
  await chats(list('partial', [chat('running', 4)]));
  assert.equal(badge(), 'Busy');
  await machine({ hostStale: true, hostVersion: '0.4.90' });
  await chats(list('unsupported', []));
  assert.equal(status(), 'Update required');
  await machine({ status: 'offline', connecting: 'waiting' });
  assert.equal(status(), 'Waiting for device');
  await machine({ status: 'offline', connectFailed: true });
  assert.match(status(), /^Connection failed/);
  await unmount();
});

test('a machine that has to allow the update there offers the line to copy, and another try', async () => {
  const copied: string[] = [];
  Object.assign(responses, { 'clipboard.write': (text: string) => (copied.push(text), Promise.resolve()) });
  const { host: root, unmount } = await render(h(HostMachines));
  await flush();
  const failed = {
    ...MINI,
    hostStale: true,
    update: 'failed',
    updateError: 'Off there.',
    updateByCommand: true,
    updateCommand: 'run this there',
  };
  await act(async () => pushMachines({ machines: [failed], resolved: true }));
  await flush();
  const button = root.querySelector('[aria-label="Copy command for mini"]')!;
  assert.equal(text(button), 'Copy command');
  await click(button);
  await flush();
  assert.deepEqual(copied, ['run this there']);
  await unmount();
});
