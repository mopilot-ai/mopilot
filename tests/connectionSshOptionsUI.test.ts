// The SSH options (port, identity file, colour) in Add a machine and on Settings › Connections › SSH: they reach the add and the saved target, Try again keeps them, a bad port is said, a connections link never carries them over, and Connect opens ssh with them.
import { test, beforeEach } from 'node:test';
import { window } from './support/dom.ts';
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
const { SshHosts } = await import('../src/components/pages/settings/Connections.tsx');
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
  await click(button(view.host, 'Port, identity file, color'));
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
  await click(button(view.host, 'Port, identity file, color'));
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
    await click(button(view.host, 'Port, identity file, color'));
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
  await click(button(view.host, 'Port, identity file, color'));
  await setValue(input(view.host, 'Identity file'), '/k');
  await click(view.host.querySelector('button[aria-label="Close"]')!);
  await act(async () => offerConnectionLink({ kind: 'ssh', destination: 'lab', folder: '', activate: true }));
  await flush();
  await click(button(view.host, 'Add'));
  assert.deepEqual(adds(), [['lab']]);
});

/** Opens a saved address's "…" menu and returns its item by name. */
async function more(host: Element, target: string, item: string) {
  // the stand-in menu stays open after a pick, where the real one closes
  if (!document.querySelector('.menu')) await click(host.querySelector(`button[aria-label="More for ${target}"]`)!);
  return [...document.querySelectorAll('.menu .menu-item')].find((b) => text(b).startsWith(item)) as HTMLElement;
}
const gone = () => [prefs().sshHosts, prefs().sshIdentities, prefs().connectionColors];

test('a saved SSH host takes its options, gets a color dot, opens a terminal with them, and Remove asks first', async (t) => {
  const view = await render(h(SshHosts));
  t.after(() => view.unmount());
  const host = view.host;
  await click(button(host, 'Add'));
  const field = () => host.querySelector('input.wide') as HTMLInputElement;
  await setValue(field(), '-oProxyCommand');
  await click(button(host, 'Save'));
  await setValue(field(), 'me@box:23');
  await click(button(host, 'Port, identity file, color'));
  assert.ok([...host.querySelectorAll('.ssh-option > span')].some((s) => s.textContent === 'Color'));
  await setValue(input(host, 'Port'), '24');
  await key(input(host, 'Port'), { key: 'Enter' });
  assert.deepEqual(toasts(), ['Enter a host like user@example.com', 'Enter a port from 1 to 65535, in one place']);
  await setValue(input(host, 'Port'), '23');
  await setValue(input(host, 'Identity file'), ' /keys/work ');
  await click(button(host, 'Save'));
  assert.deepEqual(prefs().sshIdentities, { 'me@box:23': '/keys/work' });
  assert.equal(host.querySelector('.conn-color-dot'), null, 'no dot and no empty ring before a color');
  await click(await more(host, 'me@box:23', 'Green'));
  assert.deepEqual(prefs().connectionColors, { 'ssh:me@box:23': 'green' });
  assert.ok(host.querySelector('.ssh-host-dot.conn-color-green'));
  await click(button(row(host, 'me@box:23'), 'Open terminal'));
  assert.deepEqual(calls.filter((c) => c[0] === 'openPaneTab').at(-1)?.[2].command, [
    '/usr/bin/ssh',
    '-p',
    '23',
    '-i',
    '/keys/work',
    '--',
    'me@box',
  ]);
  await click(await more(host, 'me@box:23', 'Remove'));
  await click(button(host.querySelector('[role=alertdialog]')!, 'Cancel'));
  assert.deepEqual(prefs().sshHosts, ['me@box:23'], 'Cancel keeps it');
  await click(await more(host, 'me@box:23', 'Remove'));
  await click(button(host.querySelector('[role=alertdialog]')!, 'Remove'));
  assert.deepEqual(gone(), [[], {}, {}]);
});

test('under the machines, a saved address that is not one is set up in Add a machine; with none there is no group', async (t) => {
  const none = await render(h(SshHosts, { machines: true }));
  await flush();
  assert.equal(text(none.host), '');
  await none.unmount();
  useStore.setState({ prefs: { ...prefs(), sshHosts: ['me@box'] } });
  const view = await renderMachines();
  const hosts = await render(h(SshHosts, { machines: true }));
  t.after(() => (view.unmount(), hosts.unmount()));
  await flush();
  assert.match(text(row(hosts.host, 'me@box')), /Not set up yet/);
  assert.doesNotMatch(text(hosts.host), /Add/);
  await click(await more(hosts.host, 'me@box', 'Open terminal'));
  assert.equal(calls.filter((c) => c[0] === 'openPaneTab').length, 1);
  await click(button(hosts.host, 'Set up'));
  await flush();
  assert.equal(input(view.host, 'Machine').value, 'me@box');
  // an add at work is shown, not written over
  await click(button(view.host, 'Add'));
  await click(view.host.querySelector('button[aria-label="Close"]')!);
  useStore.setState({ prefs: { ...prefs(), sshHosts: ['me@box', 'other'] } });
  await flush();
  await click(button(row(hosts.host, 'other'), 'Set up'));
  await flush();
  assert.equal(input(view.host, 'Machine').value, 'me@box');
});

test('Escape and Cancel close the fields of a new SSH host, and the keyboard returns to Add', async (t) => {
  const view = await render(h(SshHosts));
  t.after(() => view.unmount());
  const host = () => view.host.querySelector('input[placeholder="user@example.com"]') as HTMLInputElement | null;
  await click(button(view.host, 'Add'));
  await setValue(host()!, 'me@gone');
  await key(host()!, { key: 'a' });
  assert.ok(host(), 'another key changes nothing');
  await key(host()!, { key: 'Escape' });
  assert.equal(host(), null);
  assert.equal(document.activeElement, button(view.host, 'Add'));
  assert.deepEqual(prefs().sshHosts ?? [], []);
  await click(button(view.host, 'Add'));
  assert.equal(host()!.value, '', 'what was typed before Escape is gone');
  await click(button(view.host, 'Cancel'));
  assert.equal(host(), null);
  assert.equal(document.activeElement, button(view.host, 'Add'));
  // with a host saved the way in is its own row
  await click(button(view.host, 'Add'));
  await setValue(host()!, 'me@box');
  await click(button(view.host, 'Save'));
  await click(button(row(view.host, 'Add another host'), 'Add'));
  await key(host()!, { key: 'Escape' });
  assert.equal(document.activeElement, button(view.host, 'Add'));
});

test('the question before removing a saved host gives the keyboard back to the row’s "…"', async (t) => {
  useStore.setState({ prefs: { ...useStore.getState().prefs, sshHosts: ['me@box'] } });
  const view = await render(h(SshHosts));
  t.after(() => view.unmount());
  const dots = view.host.querySelector('button[aria-label="More for me@box"]') as HTMLButtonElement;
  await click(await more(view.host, 'me@box', 'Remove'));
  await flush();
  const cancel = button(view.host, 'Cancel');
  assert.equal(document.activeElement, cancel);
  await click(cancel);
  await flush();
  assert.equal(document.activeElement, dots);
});

test('Enter that saves a host is taken there, so it never presses the Add it lands on', async (t) => {
  const view = await render(h(SshHosts));
  t.after(() => view.unmount());
  const enter = () => new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }) as any;
  for (const [name, field] of [
    ['me@one', 'input[placeholder="user@example.com"]'],
    ['me@two', 'input[aria-label="Port"]'],
  ]) {
    await click(button(view.host, 'Add'));
    await setValue(view.host.querySelector('input[placeholder="user@example.com"]') as HTMLInputElement, name);
    if (field.includes('Port')) await click(button(view.host, 'Port, identity file, color'));
    const event = enter();
    await act(async () => void view.host.querySelector(field)!.dispatchEvent(event));
    assert.equal(event.defaultPrevented, true);
    assert.ok(row(view.host, name));
  }
});
