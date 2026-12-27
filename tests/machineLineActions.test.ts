// A machine's row and its page offer the same fixes (MachineLineActions.tsx): Start Host where ssh answers and the Host does not, Check again, Remove.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, act } from 'react';
import './support/dom.ts';
import { render } from './support/shell-panels-kit.ts';
import { installNative } from '../src/lib/native.ts';

const { MachineStatusSection } = await import('../src/components/pages/settings/MachineStatusSection.tsx');

const calls: string[][] = [];
const HOST = {
  access: async () => true,
  onAccess: () => () => undefined,
  onSignin: () => () => undefined,
  signinViews: async () => [],
  check: async () => void calls.push(['check']),
  startHost: async (id: string) => void calls.push(['startHost', id]),
  removePlan: async () => ({ ssh: false, reachable: false, online: false, busy: 'no', daemon: false, unsure: false, shared: '', why: '' }),
};
const machine = (o: object = {}) =>
  ({
    id: 'ssh:box',
    name: 'build-box',
    status: 'offline',
    note: '',
    signin: null,
    capabilities: { iab: false, cu: false },
    agents: [],
    installable: [],
    lastSeen: null,
    localNetwork: 'unknown',
    waitingForLogin: null,
    startsAtBoot: 'unknown',
    fileVault: 'unknown',
    platform: '',
    ...o,
  }) as any;
const press = (root: Element, label: string) =>
  act(async () => ([...root.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement).click());

test('the machine’s page starts a stopped Host and asks an offline machine again', async () => {
  installNative({ host: HOST } as never);
  calls.length = 0;
  let r = await render(h(MachineStatusSection, { machine: machine({ hostStopped: true }), now: 0 }));
  await press(r.host, 'Start Host');
  await r.unmount();
  r = await render(h(MachineStatusSection, { machine: machine(), now: 0 }));
  await press(r.host, 'Check again');
  await r.unmount();
  assert.deepEqual(calls, [['startHost', 'ssh:box'], ['check']]);
});

test('a Mac whose Keep-running Host stopped keeps Check again: only its administrator can start it', async () => {
  installNative({ host: HOST } as never);
  calls.length = 0;
  const kept = machine({ hostStopped: true, platform: 'darwin', startsAtBoot: 'yes' });
  const r = await render(h(MachineStatusSection, { machine: kept, now: 0, onRemove: () => undefined }));
  await press(r.host, 'Check again');
  assert.deepEqual(calls, [['check']]);
  await r.unmount();
});

test('Remove on a machine’s page opens its row’s Remove in the page’s place', async () => {
  const { MachineRow } = await import('../src/components/pages/settings/MachineRow.tsx');
  installNative({ host: HOST, flags: { isEnabled: () => true, onChanged: () => () => undefined } } as never);
  const gone = machine({ peerRemoved: true, note: 'Removed there' });
  const r = await render(
    h(MachineRow, { machine: gone, signins: new Map(), installs: new Map(), onInstall: async () => undefined, now: 0 }),
  );
  await act(async () => (r.host.querySelector('.machine-main[role=button]') as HTMLElement).click());
  await press(document.body.querySelector('.machine-page') as Element, 'Remove');
  assert.equal(document.body.querySelector('.machine-page'), null);
  assert.match(document.body.textContent!, /Remove build-box/);
  await r.unmount();
});

test('Remove on the page of a machine whose Host removed this Mac is handed to its row', async () => {
  installNative({ host: HOST } as never);
  let asked = 0;
  const r = await render(
    h(MachineStatusSection, { machine: machine({ peerRemoved: true, note: 'Removed there' }), now: 0, onRemove: () => void asked++ }),
  );
  await press(r.host, 'Remove');
  assert.equal(asked, 1);
  await r.unmount();
});
