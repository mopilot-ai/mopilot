// What the window's shared chat code does for a terminal chat (docs/terminal-chats.md): each per-family table answers for
// `terminal`, so a terminal chat opens, archives, restores, renames, stops and reads its status without being taken for
// a Codex chat, and an action only a structured chat has says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, impl, callsOf, resetAll, flush, listeners } from './support/store-harness.ts';

const { store: S, resetState } = await loadStore();
const KEY = 'terminal:aider:t1';
const view = (over: any = {}) => ({
  key: KEY,
  chatId: KEY,
  agent: 'aider',
  label: 'Aider',
  cwd: '/repo',
  title: null,
  process: 'running',
  exitCode: null,
  status: null,
  hooks: false,
  session: null,
  resumes: null,
  createdAt: 1,
  updatedAt: 2,
  ...over,
});
const init = (state: any = {}) => {
  resetState();
  resetAll();
  S.useStore.setState(state);
};
const toasts = () => JSON.stringify(S.useStore.getState().toasts ?? []);

test('a terminal id reads as the terminal family, never as Codex, with its agent’s label and no first-tier harness', async () => {
  const fam = await import('../src/harness/family.ts');
  const types = await import('../src/harness/types.ts');
  const reg = await import('../src/harness/registry.ts');
  const labels = await import('../src/harness/terminalLabels.ts');
  assert.equal(fam.currentFamily(null, KEY), 'terminal');
  assert.equal(fam.currentFamily([{ harness: 'terminal:aider', nativeId: KEY } as any], 'claude:c1'), 'terminal');
  assert.equal(fam.harnessFamily('codex' as any, KEY), 'terminal');
  assert.equal(fam.firstTierOf('terminal'), null);
  assert.equal(fam.HARNESS_TRAITS.terminal.everydayModel([]), null);
  assert.equal(fam.HARNESS_TRAITS.terminal.planUnits('Max'), null);
  assert.equal(types.isTerminalThread(KEY), true);
  assert.equal(types.isTerminalThread(null), false);
  assert.equal(types.isCodexThread(KEY), false);
  assert.equal(types.hasThreadPullRequest(KEY), false);
  assert.equal(reg.harnessKindOf(KEY), 'terminal:aider');
  assert.equal(reg.harnessKindOf('terminal:'), 'terminal:');
  assert.equal(reg.harnessLabelOf(KEY), 'Aider');
  labels.noteTerminalLabel(KEY, '');
  labels.noteTerminalLabel(KEY, 'Aider (mine)');
  assert.equal(labels.terminalLabelOf(KEY), 'Aider (mine)');
  assert.equal(labels.terminalLabelOf('claude:c1'), null);
  init();
  assert.equal(S.chatHarnessLabel(KEY), 'Aider (mine)');
  assert.equal(S.blockedReason(KEY, 'goal'), null);
});

test('a new terminal chat starts in the draft’s folder on this Mac, and refuses a temporary chat and a machine it has no ssh to', async () => {
  const { startTerminalChat } = await import('../src/store/send.ts');
  init({ newChatTemporary: true });
  assert.equal(await startTerminalChat('aider', 'Aider'), null);
  assert.match(toasts(), /turn off Temporary/);
  // a machine added over ssh runs the agent there (tests/machineAcpAndTerminalStarts.test.ts); one reached another way cannot
  init({ newChatHost: { id: 'm1', name: 'Box', path: '/srv' } });
  assert.equal(await startTerminalChat('aider', 'Aider'), null);
  assert.match(toasts(), /needs ssh to Box/);
  init({ newChatCwd: '/repo', newChatProjectId: 'none' });
  impl['terminalChats.create'] = async (key: string) => ({ ok: true, view: view({ key, chatId: key, process: 'idle' }) });
  impl['terminalChats.start'] = async (key: string) => ({ ok: true, view: view({ key, chatId: key }) });
  // a chat with no project gets a folder of its own, as any new chat does
  impl['fs.mkdirProjectless'] = async () => ({ ok: true, path: '/chats/aider' });
  const id = await startTerminalChat('aider', 'Aider');
  assert.match(String(id), /^terminal:aider:/, toasts());
  assert.equal(S.useStore.getState().route.id, id);
  assert.deepEqual(callsOf('terminalChats.create')[0][1], { cwd: '/chats/aider' });
});

test('renaming a terminal chat keeps its name with the terminal, and says when it couldn’t', async () => {
  init({ threads: { [KEY]: { id: KEY, name: 'Old' } } });
  impl['terminalChats.rename'] = async () => true;
  await S.renameThread(KEY, 'New');
  assert.equal(S.useStore.getState().threads[KEY].name, 'New');
  impl['terminalChats.rename'] = async () => false;
  await S.renameThread(KEY, 'Gone');
  assert.equal(S.useStore.getState().threads[KEY].name, 'New');
  assert.match(toasts(), /terminal chat is gone/);
  impl['terminalChats.rename'] = async () => {
    throw new Error('main down');
  };
  await S.renameThread(KEY, 'Down');
  assert.match(toasts(), /main down/);
});

test('archiving ends its agent and keeps its scrollback; restoring lists the terminal chats again', async () => {
  init({ threads: { [KEY]: { id: KEY, cwd: '/repo', name: 'T' } }, threadOrder: [KEY] });
  impl['terminalChats.stop'] = async () => true;
  impl['terminalChats.list'] = async () => [view()];
  await S.archiveThread(KEY);
  assert.deepEqual(callsOf('terminalChats.stop').at(-1), [KEY]);
  S.useStore.setState({ archived: [] } as any);
  await S.unarchiveThread(KEY);
  await flush();
  assert.ok(callsOf('terminalChats.list').length >= 1);
});

test('opening, stopping, reviewing and reading a terminal chat do only what its terminal can', async () => {
  init({ threads: { [KEY]: { id: KEY, cwd: '/repo' } }, runtime: { [KEY]: { activeTurnId: 'x', turns: [] } } });
  await S.openThread(KEY);
  assert.equal(callsOf('api.threadRead').length, 0);
  impl['terminalChats.stop'] = async () => true;
  await S.interrupt(KEY);
  assert.deepEqual(callsOf('terminalChats.stop').at(-1), [KEY]);
  assert.equal(await S.startReview(KEY, { kind: 'uncommitted' } as any), false);
  assert.match(toasts(), /agent's own review command/);
  const { HARNESS_DOWN } = await import('../src/store/harnessDown.ts');
  assert.equal(HARNESS_DOWN.terminal.down(S.useStore.getState()), false);
  const { retryOpen } = await import('../src/store/chatRetry.ts');
  await retryOpen(KEY);
  assert.equal(S.useStore.getState().runtime[KEY].loading, false);
  const way = S.limitNoteWay(KEY);
  assert.match(way.text, /^Aider.* reached a limit\. Its terminal says what to do\.$/);
  assert.equal(way.action.label, 'Harness settings');
});

test('its tasks, agents and background moves are none of MoPilot’s', async () => {
  init();
  const { wireAgentSurfaces, moveToBackground } = await import('../src/store/agentWiring.ts');
  wireAgentSurfaces();
  const { taskOutputReader, stopBackgroundTask } = await import('../src/store/backgroundTasks.ts');
  assert.equal(taskOutputReader(KEY), null);
  assert.equal(await stopBackgroundTask(KEY, { id: 'b', type: null } as any), false);
  const { loadAgentThread, agentThread } = await import('../src/store/agentThreads.ts');
  await loadAgentThread(KEY, { key: 'a', source: { kind: 'terminal', key: KEY } } as any);
  assert.deepEqual(agentThread(KEY, 'a').items, []);
  assert.equal(await moveToBackground(KEY), false);
});

test('an archived terminal chat is listed from main, and a restore in another window lists it again', async () => {
  init({ conn: 'ready', claudeArchived: { [KEY]: 5 } });
  impl['claude.loadArchivedClaudeInfo'] = async () => {};
  impl['claude.archivedClaudeThreads'] = () => [];
  impl['acp.archivedAcpThreads'] = async () => [];
  impl['terminalChats.list'] = async () => [view()];
  await S.loadArchived();
  assert.deepEqual(
    S.useStore.getState().archived.map((t: any) => t.id),
    [KEY],
  );
  const { followArchive } = await import('../src/store/remoteArchive.ts');
  S.useStore.setState({ archived: [] } as any);
  followArchive(KEY, { kind: 'terminal:aider', segments: null, meta: { archived: null } } as any);
  await flush();
  assert.ok(callsOf('terminalChats.list').length >= 2);
});

test('a harness run of a terminal agent is looked for again with nothing to restart', async () => {
  const { recheckHarness, followHarnessRuns } = await import('../src/session/harness/harnessRuns.ts');
  assert.equal(await recheckHarness('terminal:aider'), undefined);
  impl['harnessRuns.list'] = async () => [];
  followHarnessRuns();
  listeners['harnessRuns.onState']?.([{ id: 'r', kind: 'terminal:aider', checked: true, state: 'exited' }]);
  await flush();
});

test('a terminal chat started in a project belongs to that project', async () => {
  init();
  const { startNewChat } = await import('../src/store/chatCreation.ts');
  impl['terminalChats.create'] = async (key: string) => ({ ok: true, view: view({ key, chatId: key, process: 'idle' }) });
  impl['terminalChats.start'] = async (key: string) => ({ ok: true, view: view({ key, chatId: key }) });
  const id = await startNewChat('terminal', {
    cwd: '/repo',
    proj: { id: 'p1' } as any,
    ephemeral: undefined,
    basic: null,
    terminal: 'aider',
  });
  assert.equal(S.useStore.getState().threads[id].projectId, 'p1');
});
