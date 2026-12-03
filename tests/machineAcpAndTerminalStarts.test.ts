// New chats that involve a machine or a terminal agent: an ACP agent's chat on a machine starts with the row picked on the draft, a terminal agent picked with a machine runs there, and a user's own terminal agent is enough to open the app.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { loadStore, resetAll, impl, callsOf, flush } from './support/store-harness.ts';

const { store: S, resetState } = await loadStore();
const T = await import('../src/session/harness/terminal.ts');
// the terminal chats' part of the native bridge, as the window declares it: a machine is one of the things a new terminal may name
await import('../src/lib/native/terminalChats.ts');
const st = () => S.useStore.getState();
const set = S.useStore.setState;
const lastToast = () => st().toasts.at(-1)?.text;

const view = (key: string, over: any = {}) => ({
  key,
  chatId: key,
  agent: 'u-mine',
  label: 'mine · build-box',
  cwd: '/home/me',
  title: null,
  process: 'running',
  exitCode: null,
  status: null,
  hooks: false,
  session: null,
  resumes: null,
  createdAt: 2000,
  updatedAt: 3000,
  ...over,
});

beforeEach(() => {
  resetState();
  resetAll();
  T.useTerminalChats.setState({ views: {}, agents: null });
  set({ conn: 'ready', home: '/home/me', route: { name: 'home' } });
});

test("a user's own terminal agent is something that can run a chat: the app opens with no other agent", () => {
  impl['flags.isEnabled'] = () => false;
  set({ basicHarnesses: [] });
  assert.equal(S.anyHarnessUsable(), false);
  // rows that are no agent (no command, an id that is no user agent's) do not count
  set({
    prefs: {
      ...st().prefs,
      terminalAgents: [
        { id: 'u-empty', label: 'Empty', command: ' ' },
        { id: 'claude', label: 'x', command: 'x' },
      ] as any,
    },
  });
  assert.equal(S.anyHarnessUsable(), false);
  set({ prefs: { ...st().prefs, terminalAgents: [{ id: 'u-mine', label: 'mine', command: 'my-agent' }] } });
  assert.equal(S.anyHarnessUsable(), true);
});

test('an ACP agent’s chat on a machine starts with the row picked on the draft, and with none when nothing was picked', async () => {
  impl['acp.startHostAcpThread'] = async (o: any) => `acp:${o.harness}:${Math.random()}`;
  const draft = { id: 'box', name: 'build-box', path: '/home/u/app', agent: 'opencode' };
  const base = {
    newChatProjectId: null,
    newChatCwd: null,
    prefs: { ...st().prefs, defaultHarness: 'acp:opencode' as const, hostPicks: {} },
    basicHarnesses: [
      {
        id: 'opencode',
        state: 'unsupported',
        permissionModes: { plan: 'read-only', 'mopilot-ask': 'default', 'mopilot-full': 'full-access' },
      },
    ] as any,
  };
  set({ ...base, newChatHost: { ...draft, permission: { hostId: 'box', harness: 'opencode', value: 'full-access' } } });
  const picked = (await S.createChatThread('hello'))!;
  assert.deepEqual(st().chatConfig[picked].hostPermission, { hostId: 'box', harness: 'opencode', value: 'full-access' });
  // no pick, and a pick made for another agent of the machine: the chat is sent no mode and starts in the agent's own
  set({ ...base, newChatHost: draft });
  const plain = (await S.createChatThread('hello'))!;
  assert.equal(st().chatConfig[plain]?.hostPermission, undefined);
  set({ ...base, newChatHost: { ...draft, permission: { hostId: 'box', harness: 'claude', value: 'full-access' } } });
  const other = (await S.createChatThread('hello'))!;
  assert.equal(st().chatConfig[other]?.hostPermission, undefined);
  // a row no mode of the agent stands for, and an agent this app lists no rows for, carry nothing
  set({ ...base, newChatHost: { ...draft, permission: { hostId: 'box', harness: 'opencode', value: 'auto-review' } } });
  const unmapped = (await S.createChatThread('hello'))!;
  assert.equal(st().chatConfig[unmapped]?.hostPermission, undefined);
  set({ ...base, basicHarnesses: [], newChatHost: { ...draft, permission: { hostId: 'box', harness: 'opencode', value: 'full-access' } } });
  const unlisted = (await S.createChatThread('hello'))!;
  assert.equal(st().chatConfig[unlisted]?.hostPermission, undefined);
});

test('a terminal agent picked with a machine runs there: the terminal is made here, with the machine’s ssh destination and folder', async () => {
  impl['terminalChats.create'] = async (key: string) => ({ ok: true, view: view(key, { process: 'idle' }) });
  impl['terminalChats.start'] = async (key: string) => ({ ok: true, view: view(key) });
  set({ newChatProjectId: null, newChatCwd: null, newChatHost: { id: 'ssh:me@box:2222', name: 'build-box', path: '/srv/app' } });
  const id = (await S.startTerminalChat('u-mine', 'mine'))!;
  assert.match(id, /^terminal:u-mine:/);
  assert.deepEqual(callsOf('terminalChats.create')[0], [
    id,
    { cwd: '/home/me', machine: { name: 'build-box', target: 'me@box:2222', folder: '/srv/app' } },
  ]);
  assert.deepEqual(st().route, { name: 'thread', id });
  await flush();
  assert.equal(T.useTerminalChats.getState().views[id].process, 'running');
  // with no home folder known yet, the local ssh starts at the root
  set({ home: null, route: { name: 'home' }, newChatHost: { id: 'ssh:box', name: 'box', path: '/srv' } });
  const rootless = (await S.startTerminalChat('u-mine', 'mine'))!;
  assert.equal((callsOf('terminalChats.create').at(-1) as any)[1].cwd, '/');
  assert.deepEqual(st().route, { name: 'thread', id: rootless });
});

test('a terminal chat on a machine needs ssh to it and a folder there, and says so; a failed start says why', async () => {
  impl['terminalChats.create'] = async (key: string) => ({ ok: true, view: view(key) });
  impl['terminalChats.start'] = async (key: string) => ({ ok: true, view: view(key) });
  // a machine added by command, or a cloud one, has no ssh from here
  set({ newChatHost: { id: 'relay:abc', name: 'far-box', path: '/srv' } });
  assert.equal(await S.startTerminalChat('u-mine', 'mine'), null);
  assert.equal(lastToast(), 'A terminal chat needs ssh to far-box, which was not added over ssh.');
  // no folder picked there yet: the draft stays, and the person is asked for one (an offline machine is named as such)
  set({ newChatHost: { id: 'ssh:box', name: 'box', path: '' } });
  assert.equal(await S.startTerminalChat('u-mine', 'mine'), null);
  assert.equal(lastToast(), 'Pick a folder on box.');
  assert.equal(callsOf('terminalChats.create').length, 0);
  // main could not make it
  impl['terminalChats.create'] = async () => ({ ok: false, error: 'That machine cannot run a terminal chat.' });
  set({ newChatHost: { id: 'ssh:box', name: 'box', path: '/srv' } });
  assert.equal(await S.startTerminalChat('u-mine', 'mine'), null);
  assert.equal(lastToast(), 'Failed to start chat: That machine cannot run a terminal chat.');
  assert.deepEqual(st().route, { name: 'home' });
});

test('a temporary draft still refuses a terminal chat, machine or not', async () => {
  set({ newChatTemporary: true, newChatHost: null });
  assert.equal(await S.startTerminalChat('u-mine', 'mine'), null);
  assert.equal(lastToast(), 'A terminal chat is kept: turn off Temporary.');
  set({ newChatTemporary: true, newChatHost: { id: 'ssh:box', name: 'box', path: '/srv' } });
  assert.equal(await S.startTerminalChat('u-mine', 'mine'), null);
  assert.equal(callsOf('terminalChats.create').length, 0);
});

test('a terminal thread names its machine to main only when it has one', async () => {
  impl['terminalChats.create'] = async (key: string) => ({ ok: true, view: view(key, { process: 'idle' }) });
  impl['terminalChats.start'] = async (key: string) => ({ ok: true, view: view(key) });
  const here = await T.startTerminalThread({ cwd: '/repo', agent: 'u-mine' });
  assert.deepEqual(callsOf('terminalChats.create')[0], [here, { cwd: '/repo' }]);
  const machine = { name: 'box', target: 'box', folder: '' };
  const there = await T.startTerminalThread({ cwd: '/home/me', agent: 'u-mine', machine });
  assert.deepEqual(callsOf('terminalChats.create')[1], [there, { cwd: '/home/me', machine }]);
});
