// A link that names a machine (the sidebar's Manage connection) lands on that machine's row in Settings › Connections, once the row is there.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, resetCtl, responses, useStore, defaultState, flush, act } from './support/settings-harness.ts';
import { waitFor } from './support/waitFor.ts';

await setup();
const { renderMachines } = await import('./support/addMachineView.ts');
const { machineRoute } = await import('../src/lib/connectionsRoute.ts');
const { FOUND_CLASS, windowFocusEnv } = await import('../src/lib/settingsFocus.ts');
// the mark stays for the whole test: on a loaded machine its 1.8 s can pass before the page is looked at
windowFocusEnv.later = () => 0;

let push: (list: unknown) => void = () => undefined;
const machine = (id: string, name: string) => ({ id, name, note: '', status: 'online' });

beforeEach(() => {
  resetCtl();
  useStore.setState({ ...defaultState(), route: machineRoute('ssh:late') } as any, true);
  Object.assign(responses, {
    'host.access': true,
    'host.onAccess': () => () => undefined,
    'host.machines': () => Promise.resolve({ machines: [machine('ssh:box', 'Build box')], resolved: true }),
    'host.onMachines': (cb: typeof push) => {
      push = cb;
      return () => undefined;
    },
    'host.onInstallStep': () => () => undefined,
    'host.onSignin': () => () => undefined,
  });
});

test('the named row is flashed when it arrives, and no other', async (t) => {
  const view = await renderMachines();
  t.after(() => view.unmount());
  await flush(3);
  const flashed = () => [...view.host.querySelectorAll(`.${FOUND_CLASS}`)].map((r) => r.getAttribute('data-machine'));
  assert.deepEqual(flashed(), [], 'the machine is not listed yet');
  await act(() => push({ machines: [machine('ssh:box', 'Build box'), machine('ssh:late', 'Late box')], resolved: true }));
  await waitFor(() => flashed().length > 0);
  assert.deepEqual(flashed(), ['ssh:late']);
});
