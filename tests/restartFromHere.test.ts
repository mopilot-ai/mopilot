// Restart from here, as the window and the capability table see it: opencode and Antigravity bind "edit a message" to it, the
// handler holds the choice as the chat's pending switch, and the switched event trims the turns after the cut.
import { test, mock, beforeEach, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { loadStore, resetAll, flush, listeners, bootImpls, impl, callsOf } from './support/store-harness.ts';

const { acpBindings } = createRequire(import.meta.url)('../electron/harness/bindings.cjs');
mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store: S, resetState } = await loadStore();
const st = () => S.useStore.getState();
const { restartFromTurn, branchFromTurn, RESTART_HANDLERS } = await import('../src/session/harness/adapters/restartSemantics.ts');
const { sessionOf, useSessions } = await import('../src/store/session/useSession.ts');
/** The chat's open session, as main told the window. */
const opened = (chatId: string, rewind?: { files: boolean }) =>
  useSessions.setState((s: any) => ({ sessions: { ...s.sessions, [chatId]: { ...sessionOf(chatId), acp: { rewind } } } }));

before(async () => {
  bootImpls();
  await S.boot();
  await flush();
});
beforeEach(() => {
  resetState();
  resetAll();
  impl['session.snapshot'] = async () => null;
});

const turn = (id: string) => ({ id, items: [], status: 'completed' }) as any;

test('opencode and Antigravity edit a message by restarting; other basic harnesses have no edit', () => {
  for (const kind of ['acp:opencode', 'acp:antigravity'])
    assert.deepEqual(acpBindings(null, kind).rewind, { via: 'polyfill', engine: 'restartFromHere' });
  assert.equal(acpBindings(null, 'acp:kimi').rewind.via, 'none');
  for (const kind of ['acp:opencode', 'acp:antigravity']) assert.equal(acpBindings(null, kind).fork.engine, 'restartFromHere');
  assert.equal(acpBindings(null, 'acp:kimi').fork.via, 'none');
  assert.equal(acpBindings(null).rewind.via, 'none');
});

test('editing a message holds a restart from the turns before it as the chat pending switch', async () => {
  S.useStore.setState({
    runtime: { 'acp:opencode:c': { turns: [turn('a'), turn('b'), turn('c')], turnsAbove: 2 } as any },
  });
  assert.equal(await RESTART_HANDLERS.rewind!({ chatId: 'acp:opencode:c', args: 'b' }), true);
  const held = sessionOf('acp:opencode:c').pendingSwitch as any;
  assert.deepEqual([held.harness, held.restart], ['acp:opencode', { keep: 3 }]);
  assert.equal(await restartFromTurn('acp:opencode:c', 'gone'), false);
  assert.equal(await restartFromTurn('nobody', 'a'), false);
});

test('branching from a message starts a new chat from the turns through it', async () => {
  S.useStore.setState({ runtime: { 'acp:opencode:c': { turns: [turn('a'), turn('b'), turn('c')], turnsAbove: 2 } as any } });
  impl['switch.newChatWithSummary'] = async () => 'acp:opencode:new';
  assert.equal(await RESTART_HANDLERS.fork!({ chatId: 'acp:opencode:c', args: 'b' }), 'acp:opencode:new');
  assert.deepEqual(callsOf('switch.newChatWithSummary').at(-1), ['acp:opencode:c', { family: 'acp', basic: 'opencode' }, 4]);
  impl['switch.newChatWithSummary'] = async () => null;
  assert.equal(await branchFromTurn('acp:opencode:c', 'b'), undefined, 'a note that failed makes no chat');
  impl['switch.newChatWithSummary'] = async () => 'acp:opencode:whole';
  assert.equal(await branchFromTurn('acp:opencode:c', ''), 'acp:opencode:whole');
  assert.equal(callsOf('switch.newChatWithSummary').at(-1)![2], undefined, 'no turn named: the whole chat');
  impl['switch.newChatWithSummary'] = async () => null;
  assert.equal(await branchFromTurn('acp:opencode:c', 'gone'), undefined);
  assert.equal(await branchFromTurn('nobody', 'a'), undefined);
  assert.equal(callsOf('switch.newChatWithSummary').length, 3);
});

test('a switched event that restarts drops the turns after the cut, counting the turns above the window', () => {
  S.useStore.setState({ runtime: { c: { turns: [turn('a'), turn('b'), turn('c')], turnsAbove: 2 } as any } });
  listeners['codex.onItem']({
    kind: 'switched',
    chatId: 'c',
    harness: 'acp:opencode',
    key: 'k',
    model: 'm',
    fresh: false,
    start: 3,
    restart: 3,
  });
  mock.timers.tick(100);
  assert.deepEqual(
    st().runtime.c.turns.map((t) => t.id),
    ['a'],
  );
  // a cut above everything the window holds leaves it empty, never a negative slice
  listeners['codex.onItem']({
    kind: 'switched',
    chatId: 'c',
    harness: 'acp:opencode',
    key: 'k',
    model: 'm',
    fresh: false,
    start: 0,
    restart: 0,
  });
  mock.timers.tick(100);
  assert.deepEqual(st().runtime.c.turns, []);
});

test('a chat whose window holds every turn is cut at the restart itself', () => {
  S.useStore.setState({ runtime: { c: { turns: [turn('a'), turn('b'), turn('c')] } as any } });
  listeners['codex.onItem']({
    kind: 'switched',
    chatId: 'c',
    harness: 'acp:opencode',
    key: 'k',
    model: 'm',
    fresh: false,
    start: 2,
    restart: 2,
  });
  mock.timers.tick(100);
  assert.deepEqual(
    st().runtime.c.turns.map((t) => t.id),
    ['a', 'b'],
  );
});

test('a switched event that does not restart keeps every turn', () => {
  S.useStore.setState({ runtime: { c: { turns: [turn('a'), turn('b')] } as any } });
  listeners['codex.onItem']({ kind: 'switched', chatId: 'c', harness: 'acp:opencode', key: 'k', model: 'm', fresh: false, start: 1 });
  mock.timers.tick(100);
  assert.deepEqual(
    st().runtime.c.turns.map((t) => t.id),
    ['a', 'b'],
  );
});

test('the restart chip names the harness and its Undo cancels', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { RestartChip } = await import('../src/components/harnessPicker/RestartChip.tsx');
  let undone = 0;
  const html = renderToStaticMarkup(createElement(RestartChip, { icon: null, label: 'opencode', onUndo: () => undone++ }));
  assert.match(html, /Restarts from here: <b>opencode<\/b>/);
  assert.match(html, /aria-label="Cancel restart"/);
  assert.equal(undone, 0);
});

test('where the open session restores files, the held restart asks for them back', async () => {
  S.useStore.setState({ runtime: { 'acp:opencode:r': { turns: [turn('a'), turn('b')] } as any } });
  opened('acp:opencode:r', { files: true });
  await restartFromTurn('acp:opencode:r', 'b');
  assert.deepEqual((sessionOf('acp:opencode:r').pendingSwitch as any).restart, { keep: 1, restore: true });
  opened('acp:opencode:r', { files: false });
  await restartFromTurn('acp:opencode:r', 'a');
  assert.deepEqual((sessionOf('acp:opencode:r').pendingSwitch as any).restart, { keep: 0 });
});

test('a session that forks itself branches into its fork; otherwise the handoff note does, and a failure says why', async () => {
  S.useStore.setState({ runtime: { 'acp:opencode:f': { turns: [turn('a'), turn('b')] } as any } });
  opened('acp:opencode:f', { files: true });
  const asked: unknown[][] = [];
  impl['proxy.branchNative'] = async (...a: unknown[]) => (asked.push(a), { key: 'acp:opencode:forked' });
  assert.equal(await branchFromTurn('acp:opencode:f', 'a'), 'acp:opencode:forked');
  assert.equal(await branchFromTurn('acp:opencode:f', ''), 'acp:opencode:forked');
  assert.deepEqual(asked, [
    ['acp:opencode:f', 1],
    ['acp:opencode:f', null],
  ]);
  impl['proxy.branchNative'] = async () => ({ error: 'gone' });
  assert.equal(await branchFromTurn('acp:opencode:f', 'a'), undefined);
  assert.ok(st().toasts.some((x: any) => /Couldn't branch: gone/.test(x.text ?? x.msg ?? x.message ?? JSON.stringify(x))));
  impl['proxy.branchNative'] = async () => ({ note: true });
  impl['switch.newChatWithSummary'] = async () => 'acp:opencode:noted';
  assert.equal(await branchFromTurn('acp:opencode:f', 'a'), 'acp:opencode:noted');
});

test('the restart chip says what a rewind will do', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { RestartChip } = await import('../src/components/harnessPicker/RestartChip.tsx');
  const html = (rewind: 'restores' | 'keeps' | 'no-git') =>
    renderToStaticMarkup(createElement(RestartChip, { icon: null, label: 'opencode', onUndo: () => undefined, rewind }));
  assert.match(html('restores'), /Rewinds to here: later messages and their file changes are undone/);
  assert.match(html('keeps'), /files stay as they are/);
  assert.match(html('no-git'), /files stay \(not a git folder\)/);
});

test('a basic chat that was restarted or rewound still branches with its own harness; one that switched harness forks every part', async () => {
  const { forkThread } = await import('../src/store/actions.ts');
  const asked: string[] = [];
  const seg = (harness: string, count: number | null) => ({ harness, nativeId: harness, start: 0, count });
  S.useStore.setState({
    runtime: { 'acp:opencode:g': { turns: [turn('a')], loaded: true } as any },
    segments: { 'acp:opencode:g': [seg('acp:opencode', 0), seg('acp:opencode', null)] as any },
  });
  opened('acp:opencode:g', { files: true });
  // the chat's own harness runs its semantic; a switched chat's fork never asks for it
  impl['run.runSemantic'] = async (id: string, semantic: string) => (asked.push(`${id} ${semantic}`), { ok: true, value: 'new' });
  await forkThread('acp:opencode:g', 'a');
  await flush();
  assert.deepEqual(asked, ['acp:opencode:g fork']);
  // a part on another harness: every part is forked (and an ACP one says it can't)
  S.useStore.setState({ segments: { 'acp:opencode:g': [seg('claude', 1), seg('acp:opencode', null)] as any } });
  await forkThread('acp:opencode:g', 'a');
  await flush();
  assert.deepEqual(asked, ['acp:opencode:g fork']);
});

test('a branch from a session that forks itself is filed in the project the chat is in', async () => {
  for (const [from, thread, filed] of [
    ['acp:opencode:p', { projectId: 'on-thread' }, 'on-thread'],
    ['acp:opencode:q', { projectId: null }, 'remembered'],
  ] as const) {
    S.useStore.setState({
      runtime: { [from]: { turns: [turn('a')] } as any },
      threads: { [from]: { id: from, ...thread } as any },
      chatProject: { [from]: 'remembered' },
    });
    opened(from, { files: true });
    impl['proxy.branchNative'] = async () => ({ key: `${from}-branch` });
    await branchFromTurn(from, 'a');
    assert.equal(st().chatProject[`${from}-branch`], filed);
  }
});
