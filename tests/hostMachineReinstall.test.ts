// A machine whose Host is not where the app installed it (#5840): its row says "Host missing" and its one-click fix reinstalls the Host through the same install Add uses (the machine keeps its record, name and chats), or, with no ssh from here, opens Add by command on Any network; never Remove as the fix.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  resetCtl,
  responses,
  calls,
  useStore,
  defaultState,
  render,
  click,
  button,
  buttons,
  text,
  flush,
} from './support/settings-harness.ts';

await setup();
await import('../src/lib/native/host.ts');
const { createElement: h } = await import('react');
const { HostMachines } = await import('../src/components/pages/settings/HostMachines.tsx');
const { takeStartOn } = await import('../src/lib/addMachine.ts');

const MINI = {
  id: 'ssh:mini',
  name: 'mini',
  address: 'me@mini',
  status: 'online',
  note: 'SSH · Claude Code',
  signin: null,
  capabilities: { iab: false, cu: false },
  agents: [{ id: 'claude', label: 'Claude Code', state: 'ready', reason: '' }],
  update: 'failed',
  updateError: 'MoPilot’s Host is not where this app installed it on this machine.',
  updateHostMissing: true,
};
let added: unknown = { ok: true, paired: true, error: '', id: 'ssh:mini', steps: [] };

beforeEach(() => {
  resetCtl();
  useStore.setState({ ...defaultState(), route: { name: 'settings', section: 'connections' } }, true);
  Object.assign(responses, {
    'host.access': true,
    'host.onAccess': () => () => undefined,
    'host.machines': () => Promise.resolve({ machines: [MINI], resolved: true }),
    'host.onMachines': () => () => undefined,
    'host.onInstallStep': () => () => undefined,
    'host.onSignin': () => () => undefined,
    'host.add': () => Promise.resolve(added),
  });
  calls.length = 0;
});

test('Host missing offers Reinstall Host, which runs the Add install for the machine’s own address; no Remove and no Try again', async (t) => {
  const root = await render(h(HostMachines));
  t.after(() => root.unmount());
  await flush(5);
  assert.equal(text(root.host.querySelector('.machine-status')), 'Host missing');
  assert.equal(buttons(root.host, 'Try again the Host on mini').length, 0);
  assert.equal(buttons(root.host, 'Remove mini').length, 0);
  await click(button(root.host, 'Reinstall Host on mini'));
  await flush(3);
  assert.deepEqual(
    calls.filter((c: any) => c[0] === 'host.add').map((c: any) => c.slice(1, 2)),
    [['me@mini']],
  );
});

test('a reinstall that fails or did not pair says so; a machine with no ssh opens Add by command', async (t) => {
  added = { ok: false, paired: false, error: 'Could not connect to me@mini.' };
  const root = await render(h(HostMachines));
  t.after(() => root.unmount());
  await flush(5);
  await click(button(root.host, 'Reinstall Host on mini'));
  await flush(3);
  added = { ok: true, paired: false, error: '' };
  await click(button(root.host, 'Reinstall Host on mini'));
  await flush(3);
  added = null;
  await click(button(root.host, 'Reinstall Host on mini'));
  await flush(3);
  responses['host.add'] = () => Promise.reject(new Error('Host access is off.'));
  await click(button(root.host, 'Reinstall Host on mini'));
  await flush(3);
  assert.equal(calls.filter((c: any) => c[0] === 'host.add').length, 4);
  assert.deepEqual(
    calls.filter((c: any) => c[0] === 'toast').map((c: any) => [c[2], c[1]]),
    [
      ['error', 'Could not connect to me@mini.'],
      ['info', 'The Host is back on mini. Pair it with the code it printed.'],
      ['error', 'MoPilot couldn’t reinstall the Host on mini.'],
      ['error', 'Host access is off.'],
    ],
  );
  root.unmount();
  responses['host.machines'] = () =>
    Promise.resolve({ machines: [{ ...MINI, id: 'relay:far', name: 'far', address: '' }], resolved: true });
  const far = await render(h(HostMachines));
  t.after(() => far.unmount());
  await flush(5);
  await click(button(far.host, 'Get the command on far'));
  await flush(2);
  assert.equal(takeStartOn(), 'any', 'the sheet opens on Any network');
  assert.equal(takeStartOn(), 'list', 'and only that once');
  assert.equal(calls.filter((c: any) => c[0] === 'host.add').length, 4, 'nothing was installed over ssh');
});

test('a row with no address to reach it by offers the command, never an install to nowhere', async (t) => {
  const { address: _none, ...noAddress } = MINI;
  responses['host.machines'] = () => Promise.resolve({ machines: [noAddress], resolved: true });
  const root = await render(h(HostMachines));
  t.after(() => root.unmount());
  await flush(5);
  assert.equal(buttons(root.host, 'Reinstall Host on mini').length, 0);
  await click(button(root.host, 'Get the command on mini'));
  await flush(2);
  assert.equal(takeStartOn(), 'any');
  assert.equal(calls.filter((c: any) => c[0] === 'host.add').length, 0);
});
