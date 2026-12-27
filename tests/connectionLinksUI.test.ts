// A connections link in the window (ConnectionLinks.tsx, behind AddMachineDialog): it opens the tab and fills in Add a machine or the pairing code, and nothing is added or paired until the person clicks; a folder it names opens once that machine is added; it never replaces an add under way; without Host access or pairing by code it says why.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  resetCtl,
  responses,
  calls,
  ctl,
  useStore,
  defaultState,
  click,
  button,
  text,
  act,
  flush,
  setValue,
} from './support/settings-harness.ts';
import { waitFor } from './support/waitFor.ts';

await setup();
await import('../src/lib/native/host.ts');
const { renderMachines } = await import('./support/addMachineView.ts');
const { offerConnectionLink, pendingConnectionLink } = await import('../src/lib/connectionLink.ts');
const { BAD_LINK, NO_MACHINES, NO_CODE_PAIRING, BUSY } = await import('../src/components/pages/settings/ConnectionLinks.tsx');

/** main's pushes of Host access, to the one listener the window made */
let pushAccess: (allowed: boolean) => void = () => undefined;
let folderGone = false;
let added: (out: unknown) => void = () => undefined;
beforeEach(() => {
  resetCtl();
  folderGone = false;
  ctl.flags['host.codePair'] = true;
  useStore.setState({ ...defaultState(), route: { name: 'settings', section: 'connections', tab: 'other' } }, true);
  Object.assign(responses, {
    'host.access': true,
    'host.onAccess': (cb: (allowed: boolean) => void) => ((pushAccess = cb), () => undefined),
    'host.machines': () => Promise.resolve({ machines: [], resolved: true }),
    'host.onMachines': () => () => undefined,
    'host.onInstallStep': () => () => undefined,
    'host.onSignin': () => () => undefined,
    'host.onPrompt': () => () => undefined,
    'host.onBoot': () => () => undefined,
    'host.bootStart': () => new Promise(() => undefined),
    'host.bootDeny': () => Promise.resolve(),
    'host.discover': () => Promise.resolve([]),
    'host.add': () => new Promise((r) => (added = r)),
    'host.pair': () => Promise.resolve(),
    'host.fsList': (_id: string, q: { path?: string }) =>
      Promise.resolve(
        folderGone && q.path
          ? { error: { code: 'directory_missing', message: 'gone' } }
          : { value: { path: q.path ?? '/home/me', roots: ['/home/me'], entries: [] } },
      ),
    'host.onCloneProgress': () => () => undefined,
    'host.cancelAddByCode': () => undefined,
    'host.onAddByCodeProgress': () => () => undefined,
    'host.addByCode': () => Promise.resolve({ ok: true, id: 'code:1', name: 'Studio', safety: '12 34' }),
  });
  calls.length = 0;
});

const made = (name: string) => calls.filter((c) => c[0] === name);
const toasts = () => made('toast').map((c) => c[1]);
const picked = () => made('setNewChatHostFolder').map((c) => c[2]);
const went = () => made('navigate').map((c) => c[1]);
const field = (root: Element) => root.querySelector('input[aria-label="Machine"]') as HTMLInputElement;
const ssh = (over = {}) => ({ kind: 'ssh', destination: 'lab', folder: '/srv/app', activate: true, ...over });
const code = (over = {}) => ({ kind: 'code', code: 'ABCDEFGH', folder: '', activate: true, ...over });
const open = async (t: { after(fn: () => unknown): void }) => {
  const view = await renderMachines();
  t.after(() => view.unmount());
  await flush();
  return view;
};
const offer = async (link: unknown) => {
  await act(async () => offerConnectionLink(link));
  await flush();
};
const ok = { ok: true, paired: true, error: '', id: 'ssh:lab', steps: [] };

test('an ssh link fills Add a machine and adds nothing until Add is clicked; then its folder is the new chat’s', async (t) => {
  const view = await open(t);
  await offer(ssh());
  assert.equal(field(view.host).value, 'lab');
  assert.match(text(view.host.querySelector('[role=note]')), /From a link\. Check the address, then click Add\. Then opens \/srv\/app\./);
  assert.equal(made('host.add').length, 0);
  assert.notEqual(document.activeElement, field(view.host), 'a stray Enter adds nothing');
  assert.deepEqual(went().at(-1), { name: 'settings', section: 'connections', tab: 'other' });
  await click(button(view.host, 'Add'));
  assert.equal(made('host.add').length, 1);
  await act(async () => added(ok));
  await waitFor(() => picked().includes('/srv/app'));
  assert.deepEqual(went().at(-1), { name: 'home' });
});

test('activate=false only remembers the folder; no folder picker', async (t) => {
  const view = await open(t);
  await offer(ssh({ activate: false }));
  await click(button(view.host, 'Add'));
  await act(async () => added(ok));
  await waitFor(() => useStore.getState().prefs.hostFolders['ssh:lab'] === '/srv/app');
  await flush();
  assert.deepEqual(picked(), []);
  assert.equal(made('pickNewChatHost').length, 0);
  assert.doesNotMatch(text(view.host), /Folder on lab/);
});

test('a folder the machine does not have is said, and the picker opens instead; another machine gets no linked folder', async (t) => {
  folderGone = true;
  const view = await open(t);
  await offer(ssh());
  await click(button(view.host, 'Add'));
  await act(async () => added(ok));
  await waitFor(() => /Folder on lab/.test(text(view.host)));
  assert.ok(toasts().some((s: string) => s === '/srv/app: That folder is not on this machine.'));
});

test('a machine the person typed instead gets no linked folder', async (t) => {
  const view = await open(t);
  await offer(ssh());
  await setValue(field(view.host), 'other');
  await click(button(view.host, 'Add'));
  await act(async () => added({ ...ok, id: 'ssh:other' }));
  await waitFor(() => /Folder on other/.test(text(view.host)));
  assert.equal(made('host.fsList').filter((c) => c[2]?.path === '/srv/app').length, 0);
});

test('a machine paired by a pasted code opens the linked folder too', async (t) => {
  const view = await open(t);
  await offer(ssh());
  await click(button(view.host, 'Add'));
  await act(async () => added({ ...ok, paired: false }));
  await setValue(view.host.querySelector('input[aria-label="Pairing code"]') as HTMLInputElement, 'ABCD');
  await click(button(view.host, 'Pair'));
  await waitFor(() => picked().includes('/srv/app'));
});

test('a link changes nothing while add UI is open or working, and applies again once it is closed', async (t) => {
  const view = await open(t);
  await offer(ssh({ folder: '' }));
  // open and idle: what the person may be typing is not overwritten
  await setValue(field(view.host), 'typed');
  calls.length = 0;
  for (const link of [ssh({ destination: 'evil' }), { kind: 'invalid' }, { kind: 'tab', tab: 'other' }, code()]) await offer(link);
  assert.deepEqual(toasts(), Array(4).fill(BUSY));
  assert.deepEqual(went(), [], 'no navigation, which would unmount a sheet');
  assert.equal(field(view.host).value, 'typed');
  // an install keeps running with the sheet closed
  await click(button(view.host, 'Add'));
  await click(view.host.querySelector('button[aria-label="Close"]')!);
  calls.length = 0;
  await offer(ssh({ destination: 'evil' }));
  assert.deepEqual(toasts(), [BUSY]);
  await act(async () => added({ ...ok, ok: false, paired: false, error: 'no' }));
  await offer(ssh({ destination: 'next', folder: '' }));
  assert.equal(field(view.host).value, 'next');
});

test('a link changes nothing under any dialog, one of another surface too', async (t) => {
  await open(t);
  const dialog = document.createElement('div');
  dialog.className = 'sketch-backdrop';
  document.body.append(dialog);
  t.after(() => dialog.remove());
  calls.length = 0;
  await offer({ kind: 'tab', tab: 'other' });
  assert.deepEqual([toasts(), went()], [[BUSY], []]);
});

test('a link arriving after Add by command was closed starts no new command', async (t) => {
  const view = await open(t);
  await offer(ssh({ folder: '' }));
  await click(button(view.host.querySelector('.machine-sheet-links')!, 'Any network (add by command)'));
  await click(view.host.querySelector('button[aria-label="Close"]')!);
  calls.length = 0;
  await offer(ssh({ destination: 'after', folder: '' }));
  assert.equal(field(view.host).value, 'after');
  assert.equal(made('host.bootStart').length, 0);
});

test('a link’s fields end when the sheet is closed', async (t) => {
  const view = await open(t);
  await offer(ssh());
  await click(view.host.querySelector('button[aria-label="Close"]')!);
  await click(button(view.host, 'Add machine'));
  await flush();
  // with pairing by code on, Add machine opens the code dialog; SSH is its link
  await click(button(view.host, 'Or connect over SSH'));
  assert.equal(view.host.querySelector('[role=note]'), null);
});

test('a code link fills the eight boxes and pairs only on Pair; its folder opens on Done', async (t) => {
  const view = await open(t);
  await offer(code({ folder: '/w' }));
  const boxes = [...view.host.querySelectorAll<HTMLInputElement>('input.code-box')];
  assert.equal(boxes.map((b) => b.value).join(''), 'ABCDEFGH');
  assert.equal(document.activeElement?.textContent, 'Cancel');
  await setValue(boxes[0], 'Z');
  assert.equal(made('host.addByCode').length, 0, 'editing a box sends nothing either');
  await offer(code({ code: 'ZZZZZZZZ' }));
  assert.ok(toasts().includes(BUSY));
  await click(button(view.host, 'Pair'));
  assert.equal(made('host.addByCode')[0][1], 'ZBCDEFGH');
  await waitFor(() => /Studio is added/.test(text(view.host)));
  assert.equal(made('host.fsList').length, 0);
  await click(button(view.host, 'Done'));
  await waitFor(() => picked().includes('/w'));
});

test('Cancel closes a code link’s dialog and pairs nothing; Done without a folder just closes', async (t) => {
  const view = await open(t);
  await offer(code());
  await click(button(view.host, 'Cancel'));
  assert.equal(view.host.querySelector('input.code-box'), null);
  await offer(code());
  await click(button(view.host, 'Pair'));
  await waitFor(() => /Studio is added/.test(text(view.host)));
  await click(button(view.host, 'Done'));
  assert.equal(made('host.fsList').length, 0);
  assert.equal(view.host.querySelector('input.code-box'), null);
});

test('a bad link, a tab link, pairing by code off, and no Host each say or show what happens', async (t) => {
  const view = await open(t);
  await offer({ kind: 'invalid' });
  assert.ok(toasts().includes(BAD_LINK));
  await offer({ kind: 'tab', tab: 'other' });
  assert.deepEqual(went().at(-1), { name: 'settings', section: 'connections', tab: 'other' });
  ctl.flags['host.codePair'] = false;
  await offer(code());
  assert.ok(toasts().includes(NO_CODE_PAIRING));
  assert.equal(view.host.querySelector('input.code-box'), null);
  assert.equal(pendingConnectionLink(), null);
});

test('without Host access an ssh link says what to do and opens nothing', async (t) => {
  const view = await open(t);
  await act(async () => pushAccess(false));
  t.after(() => act(async () => pushAccess(true)));
  await offer(ssh());
  await waitFor(() => toasts().includes(NO_MACHINES));
  assert.deepEqual(went().at(-1), { name: 'settings', section: 'connections', tab: 'this-mac' });
  assert.equal(view.host.querySelector('input[aria-label="Machine"]'), null);
});
