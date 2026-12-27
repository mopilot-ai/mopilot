// Where an unsent new chat runs once Settings names a machine, on the real store: a machine that reads away later leaves the
// draft where it is, a folder picked by hand stays, and a restart keeps the person's own Run on pick.
import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { act, createElement } from 'react';
import { render } from './support/shell-chrome-kit.ts';
import { mockSource } from './support/stubs.ts';
import { deferred } from './support/async-scenarios.ts';
import { loadStore, callsOf, impl, listeners, resetAll, bootImpls, flush as settle } from './support/store-harness.ts';

mockSource('src/components/composer/HostAwayStrip.tsx', { MachineAwayStrip: () => null });
mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store: S, resetState } = await loadStore();
const { NewChatHostAwayStrip } = await import('../src/components/composer/NewChatHostAwayStrip.tsx');
const { clearNewChatProject } = await import('../src/store/newChatDraft.ts');
// the shortcuts reach two modules whose harness calls the store stand-in doesn't have
mockSource('src/session/harness/billing.ts', { useBilling: () => null });
mockSource('src/session/harness/select.ts', {
  logoutRoute: () => null,
  clearDraftPick: () => null,
  draftPicked: () => null,
  rememberChatSelection: () => null,
  selectionFor: () => null,
  setSelection: () => null,
});
const { useShortcuts } = await import('../src/session/appShortcuts.ts');
const { pickNewChatHost, setNewChatHostFolder, newChatHostPick } = await import('../src/store/projects.ts');
// the timers are mocked: what settles here is promises and effects
const flush = () => act(async () => settle(10));
const state = S.useStore.getState;
const set = S.useStore.setState;

const STUDIO = { id: 'ssh:studio', name: 'Studio' };
const MINI = { id: 'ssh:mini', name: 'Mini' };
const row = (m: { id: string; name: string }, status = 'online') => ({ ...m, status, note: '', agents: [] });
let rows = [row(STUDIO), row(MINI)];
const access = deferred<boolean>();

const prefs = (more: object = {}) => ({
  ...state().prefs,
  newChatMachine: STUDIO,
  lastNewChatHost: null,
  hostFolders: { [STUDIO.id]: '/srv/b' },
  ...more,
});

/** The machines as main now lists them. */
async function machines(next: ReturnType<typeof row>[]) {
  rows = next;
  await act(async () => listeners['host.onMachines']?.({ machines: rows, resolved: true }));
  await flush();
}

beforeEach(() => {
  resetState();
  resetAll();
  bootImpls();
  impl['host.access'] = () => access.promise;
  impl['host.machines'] = async () => ({ machines: rows, resolved: true });
  rows = [row(STUDIO), row(MINI)];
  set({ conn: 'ready', route: { name: 'home' }, home: '/home/me', prefs: prefs(), newChatOnThisMac: false, newChatHost: null });
  set({ drafts: {}, newChatProjectId: 'none', newChatCwd: null, newChatTemporary: false });
});

// first: Host access is read once a window, so only here is it still unanswered
test('the default machine is not given up before main has said whether there are machines', async () => {
  clearNewChatProject(true);
  const v = await render(createElement(NewChatHostAwayStrip));
  await flush();
  assert.equal(newChatHostPick()?.id, STUDIO.id);
  await act(async () => access.resolve(true));
  await flush();
  assert.equal(newChatHostPick()?.id, STUDIO.id);
  await v.unmount();
});

test('a draft on the default machine stays when the machine reads away later, as after sleep', async () => {
  clearNewChatProject(true);
  const v = await render(createElement(NewChatHostAwayStrip));
  await flush();
  await machines([row(STUDIO, 'offline'), row(MINI)]);
  assert.equal(newChatHostPick()?.id, STUDIO.id);
  await v.unmount();
  // New chat is a new draft: a machine that is away then gives way to this computer
  clearNewChatProject(true);
  const again = await render(createElement(NewChatHostAwayStrip));
  await flush();
  assert.equal(newChatHostPick(), null);
  assert.equal(state().newChatProjectId, 'none');
  await again.unmount();
});

test('a folder picked by hand on the default machine is the person’s pick and stays', async () => {
  clearNewChatProject(true);
  setNewChatHostFolder(STUDIO, '/srv/chosen-by-hand');
  rows = [row(STUDIO, 'offline'), row(MINI)];
  const v = await render(createElement(NewChatHostAwayStrip));
  await flush();
  assert.equal(newChatHostPick()?.path, '/srv/chosen-by-hand');
  await v.unmount();
});

/** What the window saved about its new chat, and a fresh window that reads it back. */
async function restart(more: object = {}) {
  mock.timers.tick(300);
  await flush();
  const saved = callsOf('state.write').at(-1)![0];
  const kept = { ...saved, prefs: prefs(more) };
  const typed = state().drafts;
  resetState();
  bootImpls({ 'state.read': async () => kept, 'speech.textDrafts': async () => typed });
  set({ newChatOnThisMac: false, newChatHost: null, drafts: {} });
  await S.boot();
  await flush();
  return newChatHostPick();
}

test('a restart keeps the machine and folder picked by hand over the default', async () => {
  bootImpls();
  await S.boot();
  clearNewChatProject(true);
  pickNewChatHost(MINI);
  setNewChatHostFolder(MINI, '/home/a/app');
  const after = await restart();
  assert.deepEqual([after?.id, after?.path], [MINI.id, '/home/a/app']);
  // and again, from what that window saved
  const twice = await restart();
  assert.deepEqual([twice?.id, twice?.path], [MINI.id, '/home/a/app']);
  // a pick that comes back is checked against the registry like any restored one, never moved for being away
  rows = [row(STUDIO), row(MINI, 'offline')];
  const v = await render(createElement(NewChatHostAwayStrip));
  await flush();
  assert.equal(newChatHostPick()?.id, MINI.id);
  await v.unmount();
});

test('a restart keeps This computer picked by hand, and a default draft follows the setting', async () => {
  bootImpls();
  await S.boot();
  clearNewChatProject(true);
  pickNewChatHost({ id: 'local', name: 'This Mac' });
  assert.equal(await restart(), null);
  assert.equal(await restart(), null);
  // an untouched draft starts where Settings says now
  clearNewChatProject(true);
  assert.equal((await restart())?.id, STUDIO.id);
  assert.equal((await restart({ newChatMachine: MINI }))?.id, MINI.id);
});

/** The window's shortcuts and menu commands, as main sends them. */
async function shortcuts() {
  const Shortcuts = () => (useShortcuts([]), null);
  const v = await render(createElement(Shortcuts));
  const command = async (name: string, arg?: unknown) => {
    await act(async () => void listeners['app.onCommand'](name, arg));
    await flush();
  };
  return { command, unmount: () => v.unmount() };
}
const typing = (text = 'half typed') => set({ drafts: { home: { text, attachments: [] } } });
const where = () => [newChatHostPick()?.id ?? 'local', newChatHostPick()?.path ?? ''];
const HERE = ['local', ''];
/** The new chat page, with what it judges the pick by. */
async function page() {
  const v = await render(createElement(NewChatHostAwayStrip));
  await flush();
  return v;
}

test('a temporary chat stays on this computer, also after a folder was picked on a machine', async () => {
  const t = await shortcuts();
  for (const [newChatMachine, lastNewChatHost] of [
    [null, STUDIO],
    [STUDIO, null],
  ] as const) {
    set({ prefs: prefs({ newChatMachine, lastNewChatHost }), newChatTemporary: false });
    await t.command('new-chat');
    setNewChatHostFolder(STUDIO, '/srv/other');
    await t.command('new-temp-chat');
    assert.deepEqual([where(), state().newChatTemporary], [HERE, true]);
  }
  // one picked in Run on for this draft too
  set({ newChatTemporary: false });
  pickNewChatHost(MINI);
  await t.command('new-temp-chat');
  assert.deepEqual(where(), HERE);
  await t.unmount();
});

const onMini = () => {
  pickNewChatHost(MINI);
  setNewChatHostFolder(MINI, '/home/a/app');
};
const APP = [MINI.id, '/home/a/app'];

/** The message in the box as the composer sends it: the box empties, and one that did not go out comes back. */
async function sendTyped(text: string) {
  set({ drafts: { home: { text: '', attachments: [] } } });
  const sent = (await S.sendMessage(null, text)) !== false;
  if (!sent) typing(text);
  return sent;
}
const takesMessages = () => (impl['proxy.send'] = async () => ({ action: 'started', id: 'm' }));
/** Terminal agents start, here and over ssh. */
function terminals() {
  const terminal = async (key: string) => ({
    ok: true,
    view: { key, chatId: key, agent: 'aider', label: 'Aider', cwd: '/home/me', process: 'running' },
  });
  impl['terminalChats.create'] = terminal;
  impl['terminalChats.start'] = terminal;
  impl['fs.mkdirProjectless'] = async () => ({ ok: true, path: '/home/me/chats/here' });
}
const DEFAULT = [STUDIO.id, '/srv/b'];

test('a pick made for a chat ends when that chat is sent: the next one starts where Settings says', async () => {
  bootImpls();
  await S.boot();
  impl['acp.startHostAcpThread'] = async () => 'acp:codex:sent';
  takesMessages();
  for (const [newChatMachine, next] of [
    [STUDIO, [STUDIO.id, '/srv/b']],
    [{ id: 'local', name: 'This computer' }, HERE],
  ] as const) {
    set({ prefs: prefs({ newChatMachine }) });
    clearNewChatProject(true);
    onMini();
    assert.ok(await sendTyped('hello'));
    assert.deepEqual(where(), next);
    await restart({ newChatMachine });
    assert.deepEqual(where(), next);
  }
  // a terminal chat whose agent runs on the picked machine is that pick's chat too
  set({ prefs: prefs() });
  clearNewChatProject(true);
  onMini();
  terminals();
  assert.ok(await S.createChatThread('Shell', { typed: false, terminal: 'aider' }), 'the terminal chat started');
  assert.deepEqual(where(), [STUDIO.id, '/srv/b']);
  // This computer picked for one chat, with a machine as the default
  set({ prefs: prefs() });
  clearNewChatProject(true);
  pickNewChatHost({ id: 'local', name: 'This Mac' });
  impl['codex.startThread'] = async (p: any) => ({ thread: { id: 'cx-here', cwd: p.cwd } });
  impl['fs.mkdirProjectless'] = async () => ({ ok: true, path: '/home/me/chats/here' });
  assert.equal(await S.createChatThread('here', { typed: false }), 'cx-here');
  await restart();
  assert.deepEqual(where(), [STUDIO.id, '/srv/b']);
});

test('a pick changed while its chat starts, and one no send used, stay for the next chat', async () => {
  bootImpls();
  await S.boot();
  set({ prefs: prefs() });
  const started = deferred<string>();
  impl['acp.startHostAcpThread'] = () => started.promise;
  takesMessages();
  clearNewChatProject(true);
  onMini();
  const sending = sendTyped('hello');
  await flush();
  setNewChatHostFolder(MINI, '/home/a/next');
  started.resolve('acp:codex:sent');
  await sending;
  assert.deepEqual(where(), [MINI.id, '/home/a/next']);
  // a chat started elsewhere (a refused one, continued on a machine) takes nothing from the draft
  impl['acp.startHostAcpThread'] = async () => 'acp:codex:other';
  assert.equal(await S.createHostChatThread({ ...STUDIO, path: '/srv/b' }), 'acp:codex:other');
  assert.deepEqual(where(), [MINI.id, '/home/a/next']);
  // with no default named, the last pick is where the next chat starts anyway
  set({ prefs: prefs({ newChatMachine: null, lastNewChatHost: MINI }) });
  await sendTyped('again');
  assert.deepEqual(where(), [MINI.id, '/home/a/next']);
});

test('a chat started beside a written message leaves the message on the machine picked for it', async () => {
  bootImpls();
  await S.boot();
  set({ prefs: prefs() });
  terminals();
  impl['codex.startThread'] = async (p: any) => ({ thread: { id: 'cx-voice', cwd: p.cwd } });
  clearNewChatProject(true);
  onMini();
  typing();
  assert.ok(await S.createChatThread('Aider', { typed: false, terminal: 'aider' }));
  assert.deepEqual(where(), APP);
  pickNewChatHost({ id: 'local', name: 'This Mac' });
  assert.ok(await S.createChatThread('Aider', { typed: false, terminal: 'aider' }));
  assert.equal(await S.createChatThread('Voice chat', { typed: false }), 'cx-voice');
  assert.deepEqual([where(), state().drafts.home?.text], [HERE, 'half typed']);
  await restart();
  assert.deepEqual(where(), HERE);
});

test('a message main refuses comes back to the machine and folder picked for it', async () => {
  bootImpls();
  await S.boot();
  set({ prefs: prefs() });
  impl['acp.startHostAcpThread'] = async () => 'acp:codex:refused';
  impl['codex.startThread'] = async (p: any) => ({ thread: { id: 'cx-refused', cwd: p.cwd } });
  impl['fs.mkdirProjectless'] = async () => ({ ok: true, path: '/home/me/chats/here' });
  const refuse = () => (impl['proxy.send'] = () => Promise.reject(new Error('refused')));
  for (const [place, at] of [
    [onMini, APP],
    [() => pickNewChatHost({ id: 'local', name: 'This Mac' }), HERE],
  ] as const) {
    refuse();
    set({ drafts: {} });
    clearNewChatProject(true);
    place();
    assert.equal(await sendTyped('try this'), false);
    assert.deepEqual([where(), state().drafts.home?.text], [at, 'try this']);
    // sent again, it goes out and the pick ends with it
    takesMessages();
    assert.ok(await sendTyped('try this'));
    assert.deepEqual(where(), DEFAULT);
  }
  // another machine picked while it was on its way stays
  const answer = deferred<never>();
  impl['proxy.send'] = () => answer.promise;
  onMini();
  const sending = sendTyped('try this');
  await flush();
  assert.deepEqual(where(), APP, 'until the message is taken the pick is its own');
  setNewChatHostFolder(STUDIO, '/srv/other');
  answer.reject(new Error('refused'));
  assert.equal(await sending, false);
  assert.deepEqual(where(), [STUDIO.id, '/srv/other']);
});

test('what the next draft was given while the message was on its way stays', async () => {
  bootImpls();
  await S.boot();
  set({ prefs: prefs() });
  impl['codex.startThread'] = async (p: any) => ({ thread: { id: 'cx-sent', cwd: p.cwd } });
  impl['fs.mkdirProjectless'] = async () => ({ ok: true, path: '/home/me/chats/here' });
  const t = await shortcuts();
  const thisMac = () => pickNewChatHost({ id: 'local', name: 'This Mac' });
  for (const [next, kept] of [
    [() => set({ newChatProjectId: 'p' }), () => assert.equal(state().newChatProjectId, 'p')],
    [() => t.command('new-temp-chat'), () => assert.deepEqual([where(), state().newChatTemporary], [HERE, true])],
    [() => typing('the next one'), () => assert.deepEqual(where(), HERE)],
    // the same computer picked again for the next chat is a pick of its own
    [() => t.command('new-chat').then(thisMac), () => assert.deepEqual([where(), state().newChatOnThisMac], [HERE, true])],
  ] as const) {
    set({ newChatTemporary: false, drafts: {} });
    clearNewChatProject(true);
    thisMac();
    const answer = deferred<object>();
    impl['proxy.send'] = () => answer.promise;
    const sending = sendTyped('first');
    await flush();
    await next();
    answer.resolve({ action: 'started', id: 'm' });
    assert.ok(await sending);
    kept();
  }
  await t.unmount();
});

test('New chat with a message written in a project or for a temporary chat starts where Settings says, the text kept', async () => {
  const t = await shortcuts();
  const savedProjects = [{ id: 'p', name: 'P', roots: [{ path: '/p' }] }] as any;
  const group = { key: 'r', repository: 'r', destinations: [], needsLocation: true } as any;
  for (const [newChatMachine, next] of [
    [STUDIO, DEFAULT],
    [{ id: 'local', name: 'This computer' }, HERE],
  ] as const) {
    for (const draft of [
      { newChatProjectId: 'p', savedProjects },
      // nothing picked: the first project
      { newChatProjectId: null, savedProjects },
      { newChatProjectId: null, newChatCwd: '/home/me/folder' },
      { newChatProjectId: 'none', newChatTemporary: true },
      { newChatProjectId: 'none', newChatRepositoryGroup: group },
    ]) {
      set({ newChatHost: null, newChatCwd: null, newChatOnThisMac: false, savedProjects: [], prefs: prefs({ newChatMachine }), ...draft });
      typing();
      await t.command('new-chat');
      assert.deepEqual(where(), next, JSON.stringify(draft));
      const s = state();
      assert.deepEqual([s.newChatTemporary, s.newChatRepositoryGroup, s.newChatCwd], [false, undefined, null]);
      assert.equal(s.newChatProjectId, next === HERE ? 'none' : null);
      assert.equal(s.drafts.home?.text, 'half typed');
    }
  }
  // the first draft of somebody with no projects is a chat without one already: it stays on this computer
  set({ newChatHost: null, newChatProjectId: null, savedProjects: [], prefs: prefs() });
  await t.command('new-chat');
  assert.deepEqual(where(), HERE);
  await t.unmount();
});

test('New chat goes back to an unsent message where it was; an empty one starts where Settings says', async () => {
  const t = await shortcuts();
  for (const newChatMachine of [STUDIO, { id: 'local', name: 'This computer' }]) {
    set({ prefs: prefs({ newChatMachine }), drafts: {} });
    await t.command('new-chat');
    onMini();
    typing();
    await t.command('new-chat');
    assert.deepEqual(where(), APP);
    // This computer picked by hand
    pickNewChatHost({ id: 'local', name: 'This Mac' });
    await t.command('new-chat');
    assert.deepEqual(where(), HERE);
  }
  // nothing typed: a new chat, where Settings says
  set({ prefs: prefs(), drafts: {} });
  onMini();
  await t.command('new-chat');
  assert.deepEqual(where(), [STUDIO.id, '/srv/b']);
  // a written draft on the default machine is not judged again, so one that has dropped keeps it
  const first = await page();
  typing();
  await machines([row(STUDIO, 'offline'), row(MINI)]);
  await first.unmount();
  await t.command('new-chat');
  const again = await page();
  assert.deepEqual(where(), [STUDIO.id, '/srv/b']);
  await again.unmount();
  // asking for a chat without a project is not going back to the draft
  onMini();
  await t.command('new-standalone');
  assert.deepEqual(where(), [STUDIO.id, '/srv/b']);
  // one that gave way to this computer stays here
  set({ drafts: {} });
  await t.command('new-chat');
  await (await page()).unmount();
  assert.deepEqual(where(), HERE);
  typing();
  await machines([row(STUDIO), row(MINI)]);
  await t.command('new-chat');
  assert.deepEqual(where(), HERE);
  await t.unmount();
});

test('an unsent message stays on its machine over a restart, also when the first check of that machine fails', async () => {
  bootImpls();
  await S.boot();
  set({ prefs: prefs() });
  clearNewChatProject(true);
  const before = await page();
  typing();
  await before.unmount();
  rows = [row(STUDIO, 'offline'), row(MINI)];
  for (let i = 0; i < 2; i++) {
    await restart();
    const v = await page();
    assert.deepEqual(where(), [STUDIO.id, '/srv/b']);
    await v.unmount();
  }
  // with the message gone the draft is a new one again
  set({ drafts: {} });
  await restart();
  await (await page()).unmount();
  assert.deepEqual(where(), HERE);
  // and one that gave way to this computer is not moved off it when the machine answers after a restart
  typing();
  rows = [row(STUDIO), row(MINI)];
  await restart();
  await (await page()).unmount();
  assert.deepEqual(where(), HERE);
});

// last: the link's text reaches the composer on a timer that a later tick would fire
test('New Standalone Chat and a text link start where Settings starts chats without a project', async () => {
  const Shortcuts = () => (useShortcuts([]), null);
  const v = await render(createElement(Shortcuts));
  const command = async (name: string, arg?: unknown) => {
    await act(async () => void listeners['app.onCommand'](name, arg));
    await flush();
  };
  // from a chat in a project
  const inProject = () => set({ newChatProjectId: 'p', newChatHost: null });
  inProject();
  await command('new-standalone');
  assert.equal(newChatHostPick()?.id, STUDIO.id);
  // this computer picked for an earlier draft doesn't carry to a new chat
  set({ newChatOnThisMac: true, newChatHost: null });
  await command('new-standalone');
  assert.equal(newChatHostPick()?.id, STUDIO.id);
  inProject();
  await command('new-chat-link', { text: 'hi' });
  assert.equal(newChatHostPick()?.id, STUDIO.id);
  // a temporary chat is this computer's
  set({ newChatTemporary: true, newChatProjectId: 'p', newChatHost: null });
  await command('new-standalone');
  assert.deepEqual([state().newChatProjectId, newChatHostPick()], ['none', null]);
  // with no machine named, as before: without a project, on this computer
  set({ newChatTemporary: false, newChatProjectId: 'p', prefs: prefs({ newChatMachine: null, lastNewChatHost: MINI }) });
  await command('new-standalone');
  assert.deepEqual([state().newChatProjectId, newChatHostPick()], ['none', null]);
  await v.unmount();
});
