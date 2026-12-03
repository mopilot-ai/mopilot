// The SSH options (port, identity file, colour) in Add a machine and on Settings › Connections › SSH: they reach the add and the saved target, Try again keeps them, a bad port is said, a connections link never carries them over, and Connect opens ssh with them.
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
  text,
  act,
  flush,
  setValue,
  key,
  row,
} from './support/settings-harness.ts';

await setup();
await import('../src/lib/native/host.ts');
const { renderMachines } = await import('./support/addMachineView.ts');
const { SshConnections } = await import('../src/components/pages/settings/Connections.tsx');
const { offerConnectionLink } = await import('../src/lib/connectionLink.ts');
const { createElement: h } = await import('react');

let finish: (out: unknown) => void = () => undefined;
beforeEach(() => {
  resetCtl();
  useStore.setState({ ...defaultState(), route: { name: 'settings', section: 'connections', tab: 'other' } }, true);
  Object.assign(responses, {
    'host.access': true,
    'host.onAccess': () => () => undefined,
    'host.machines': () => Promise.resolve({ machines: [], resolved: true }),
    'host.onMachines': () => () => undefined,
    'host.onInstallStep': () => () => undefined,
    'host.onSignin': () => () => undefined,
    'host.onPrompt': () => () => undefined,
    'host.onBoot': () => () => undefined,
    'host.discover': () => Promise.resolve([]),
    'host.add': () => new Promise((r) => (finish = r)),
  });
  calls.length = 0;
});
const input = (root: Element, label: string) => root.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
const adds = () => calls.filter((c) => c[0] === 'host.add').map((c) => c.slice(1));
const toasts = () => calls.filter((c) => c[0] === 'toast').map((c) => c[1]);
const prefs = () => useStore.getState().prefs;

test('port, identity file and colour go with the add, Try again keeps them, and the target remembers them', async (t) => {
  const view = await renderMachines();
  t.after(() => view.unmount());
  await click(button(view.host, 'Add machine'));
  await flush();
  assert.equal(input(view.host, 'Port'), null, 'closed until asked for');
  await click(button(view.host, 'Port, identity file, colour'));
  await setValue(input(view.host, 'Machine'), 'me@box');
  await setValue(input(view.host, 'Port'), '99999');
  await key(input(view.host, 'Port'), { key: 'Enter' });
  assert.deepEqual(toasts(), ['Enter a port from 1 to 65535, in one place']);
  assert.deepEqual(adds(), []);
  await setValue(input(view.host, 'Port'), '2222');
  await setValue(input(view.host, 'Identity file'), '~/.ssh/work');
  await click(view.host.querySelector('[role=radio][aria-label="Blue"]')!);
  await click(button(view.host, 'Add'));
  assert.deepEqual(adds(), [['me@box:2222', { identity: '~/.ssh/work' }]]);
  assert.equal(input(view.host, 'Port').readOnly, true);
  await key(input(view.host, 'Port'), { key: 'Enter' });
  await act(async () => finish({ ok: false, paired: false, error: 'network is down', id: '', steps: [] }));
  await click(button(view.host.querySelector('.host-install-card') ?? view.host, 'Try again'));
  assert.deepEqual(adds()[1], ['me@box:2222', { identity: '~/.ssh/work' }]);
  await act(async () => finish({ ok: true, paired: true, error: '', id: 'ssh:me@box:2222', steps: [] }));
  assert.deepEqual(prefs().sshHosts, ['me@box:2222']);
  assert.deepEqual(prefs().sshIdentities, { 'me@box:2222': '~/.ssh/work' });
  assert.deepEqual(prefs().connectionColors, { 'ssh:me@box:2222': 'blue' });
});

test('Try again repeats the run with its port; edits by hand apply while the address stands; another address starts without them', async (t) => {
  const view = await renderMachines();
  t.after(() => view.unmount());
  await click(button(view.host, 'Add machine'));
  await flush();
  await click(button(view.host, 'Port, identity file, colour'));
  await setValue(input(view.host, 'Machine'), 'me@box');
  await setValue(input(view.host, 'Port'), '2222');
  await setValue(input(view.host, 'Identity file'), '/k');
  await click(button(view.host, 'Add'));
  await act(async () => finish({ ok: true, paired: false, error: 'not paired', id: 'ssh:me@box:2222', steps: [] }));
  await click(button(view.host, 'Try again'));
  assert.deepEqual(adds().at(-1), ['me@box:2222', { identity: '/k' }], 'an unpaired add retries on its own port');
  const failed = { ok: false, paired: false, error: 'network is down', id: '', steps: [] };
  await act(async () => finish(failed));
  // reopened, the fields are empty and Try again still repeats the run
  await click(view.host.querySelector('button[aria-label="Close"]')!);
  await click(button(view.host, 'Add machine'));
  await flush();
  await click(button(view.host, 'Try again'));
  assert.deepEqual(adds().at(-1), ['me@box:2222', { identity: '/k' }]);
  await act(async () => finish(failed));
  // emptied by hand: said, and the saved file is not put back
  prefs().sshIdentities['me@box:2222'] = '/saved';
  await setValue(input(view.host, 'Identity file'), '');
  await click(button(view.host, 'Try again'));
  assert.deepEqual(adds().at(-1), ['me@box:2222', { identity: '' }]);
  await act(async () => finish(failed));
  // another address typed: it takes none of the options shown, and the card’s Try again keeps its own run
  await setValue(input(view.host, 'Machine'), 'other');
  assert.equal(input(view.host, 'Port'), null);
  await click(button(view.host, 'Try again'));
  assert.deepEqual(adds().at(-1), ['me@box:2222', { identity: '' }]);
});

test('a machine picked from the list takes options chosen with an empty field, not ones typed beside another address', async (t) => {
  const found = [
    { source: 'config', name: 'lab-box', destination: 'lab-box', detail: 'me@10.0.0.2', address: '', alias: '', added: false },
  ];
  responses['host.discover'] = () => Promise.resolve(found);
  for (const [typed, sent] of [
    ['', ['lab-box', { identity: '/k' }]],
    ['lab', ['lab-box']],
  ] as const) {
    const view = await renderMachines();
    useStore.setState({ prefs: { ...defaultState().prefs } });
    calls.length = 0;
    await click(button(view.host, 'Add machine'));
    await flush();
    await click(button(view.host, 'Port, identity file, colour'));
    await setValue(input(view.host, 'Machine'), typed);
    await setValue(input(view.host, 'Identity file'), '/k');
    await click(view.host.querySelector('[role=option]')!);
    assert.deepEqual(adds(), [sent], typed);
    await view.unmount();
  }
});

test('what was typed for one machine never goes with a link’s', async (t) => {
  const view = await renderMachines();
  t.after(() => view.unmount());
  await click(button(view.host, 'Add machine'));
  await flush();
  await click(button(view.host, 'Port, identity file, colour'));
  await setValue(input(view.host, 'Identity file'), '/k');
  await click(view.host.querySelector('button[aria-label="Close"]')!);
  await act(async () => offerConnectionLink({ kind: 'ssh', destination: 'lab', folder: '', activate: true }));
  await flush();
  await click(button(view.host, 'Add'));
  assert.deepEqual(adds(), [['lab']]);
});

test('the SSH tab saves a target with its options, changes its colour, connects with them and forgets them on Remove', async (t) => {
  const view = await render(h(SshConnections));
  t.after(() => view.unmount());
  const host = view.host;
  await click(button(host, 'Add'));
  const field = () => host.querySelector('input.wide') as HTMLInputElement;
  await setValue(field(), '-oProxyCommand');
  await click(button(host, 'Save'));
  await setValue(field(), 'me@box:23');
  await click(button(host, 'Port, identity file, colour'));
  await setValue(input(host, 'Port'), '24');
  await key(input(host, 'Port'), { key: 'Enter' });
  assert.deepEqual(toasts(), ['Enter a host like user@example.com', 'Enter a port from 1 to 65535, in one place']);
  await setValue(input(host, 'Port'), '23');
  await setValue(input(host, 'Identity file'), ' /keys/work ');
  await click(button(host, 'Save'));
  assert.deepEqual(prefs().sshIdentities, { 'me@box:23': '/keys/work' });
  assert.match(text(row(host, 'me@box:23')), /SSH · \/keys\/work/);
  await click(host.querySelector('button[aria-label="Colour of me@box:23"]')!);
  await click(host.querySelector('[role=radio][aria-label="Green"]')!);
  assert.deepEqual(prefs().connectionColors, { 'ssh:me@box:23': 'green' });
  assert.ok(host.querySelector('.conn-color-dot.conn-color-green'));
  assert.equal(host.querySelector('[role=radiogroup]'), null);
  await click(button(row(host, 'me@box:23'), 'Connect'));
  assert.deepEqual(calls.filter((c) => c[0] === 'openPaneTab').at(-1)?.[2].command, [
    '/usr/bin/ssh',
    '-p',
    '23',
    '-i',
    '/keys/work',
    '--',
    'me@box',
  ]);
  await click(host.querySelector('button[aria-label="Remove"]')!);
  assert.deepEqual([prefs().sshHosts, prefs().sshIdentities, prefs().connectionColors], [[], {}, {}]);
});
