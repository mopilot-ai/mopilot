// src/session/harness/terminal.ts: terminal chats as a window sees them: their rows and status (only what hooks said),
// starting, stopping and renaming through main, and a terminal view onto a terminal main owns, each byte once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, impl, listeners, callsOf, resetAll, flush } from './support/store-harness.ts';

const { store: S, resetState } = await loadStore();
const T = await import('../src/session/harness/terminal.ts');
const { terminalLabelOf } = await import('../src/harness/terminalLabels.ts');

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
  createdAt: 2000,
  updatedAt: 3000,
  ...over,
});
const init = () => {
  resetState();
  resetAll();
  T.useTerminalChats.setState({ views: {}, agents: null });
};

test('a row reads working or waiting only while its agent runs and its hooks say so', () => {
  assert.deepEqual(T.threadStatusOf({ process: 'exited', status: 'working' }), { type: 'idle' });
  assert.deepEqual(T.threadStatusOf({ process: 'idle', status: null }), { type: 'idle' });
  assert.deepEqual(T.threadStatusOf({ process: 'running', status: 'working' }), { type: 'active', activeFlags: [] });
  assert.deepEqual(T.threadStatusOf({ process: 'running', status: 'waiting' }), { type: 'active', activeFlags: ['waitingOnUserInput'] });
  assert.deepEqual(T.threadStatusOf({ process: 'running', status: 'done' }), { type: 'idle' });
  assert.deepEqual(T.threadStatusOf({ process: 'running', status: null }), { type: 'idle' });
});

test('main’s list makes rows for chats started in a terminal, keeps archived ones out, and notes every label', async () => {
  init();
  S.useStore.setState({ claudeArchived: { 'terminal:aider:gone': 1 } } as any);
  impl['terminalChats.list'] = async () => [
    view({ status: 'working' }),
    view({ key: 'terminal:aider:gone', chatId: 'terminal:aider:gone' }),
    // a terminal segment of another chat: that chat has its own row
    view({ key: 'terminal:claude:seg', chatId: 'claude:c1', label: 'Claude Code (mine)' }),
  ];
  await T.loadTerminalThreads();
  const s = S.useStore.getState();
  assert.equal(s.threads[KEY].name, 'Aider');
  assert.deepEqual(s.threads[KEY].status, { type: 'active', activeFlags: [] });
  assert.equal(s.threadOrder.filter((id: string) => id === KEY).length, 1);
  assert.equal(s.threads['terminal:aider:gone'], undefined);
  assert.equal(s.threads['claude:c1'], undefined);
  assert.equal(s.runtime[KEY].loaded, true);
  assert.equal(terminalLabelOf('terminal:claude:seg'), 'Claude Code (mine)');
  // listed again with no name of its own: the title, else the label
  S.useStore.setState((st: any) => ({ threads: { ...st.threads, [KEY]: { ...st.threads[KEY], name: null } } }));
  impl['terminalChats.list'] = async () => [view({ title: 'From title' })];
  await T.loadTerminalThreads();
  assert.equal(S.useStore.getState().threads[KEY].name, 'From title');
  S.useStore.setState((st: any) => ({ threads: { ...st.threads, [KEY]: { ...st.threads[KEY], name: null } } }));
  impl['terminalChats.list'] = async () => [view()];
  await T.loadTerminalThreads();
  assert.equal(S.useStore.getState().threads[KEY].name, 'Aider');
  // listed again: the row keeps its name and takes the new status
  S.useStore.setState((st: any) => ({ threads: { ...st.threads, [KEY]: { ...st.threads[KEY], name: 'Renamed' } } }));
  impl['terminalChats.list'] = async () => [view({ process: 'exited' })];
  await T.loadTerminalThreads();
  assert.equal(S.useStore.getState().threads[KEY].name, 'Renamed');
  assert.deepEqual(S.useStore.getState().threads[KEY].status, { type: 'idle' });
  // a list main can't give leaves the rows as they are
  impl['terminalChats.list'] = async () => {
    throw new Error('gone');
  };
  const warn = console.warn;
  console.warn = () => undefined;
  await T.loadTerminalThreads();
  console.warn = warn;
  assert.equal(S.useStore.getState().threads[KEY].name, 'Renamed');
  impl['terminalChats.list'] = async () => [view(), view({ key: 'terminal:aider:gone', chatId: 'terminal:aider:gone' })];
  S.useStore.setState({ claudeArchived: { 'terminal:aider:gone': 1 } } as any);
  assert.deepEqual(
    (await T.archivedTerminalThreads()).map((t: any) => t.id),
    ['terminal:aider:gone'],
  );
});

test('main’s change to a terminal updates its row, and a chat whose current segment is another keeps its own', async () => {
  init();
  impl['terminalChats.list'] = async () => [view()];
  T.startTerminal();
  T.startTerminal();
  assert.equal(callsOf('terminalChats.onState').length, 1);
  await flush();
  listeners['terminalChats.onState'](view({ status: 'waiting', title: 'Fix it' }));
  assert.deepEqual(S.useStore.getState().threads[KEY].status, { type: 'active', activeFlags: ['waitingOnUserInput'] });
  assert.equal(T.useTerminalChats.getState().views[KEY].title, 'Fix it');
  S.useStore.setState({
    segments: {
      [KEY]: [
        { harness: 'terminal:aider', nativeId: KEY },
        { harness: 'claude', nativeId: 'claude:x' },
      ],
    },
  } as any);
  T.adoptTerminal(view({ status: 'working' }));
  assert.deepEqual(S.useStore.getState().threads[KEY].status, { type: 'active', activeFlags: ['waitingOnUserInput'] });
  // a row with no name of its own takes the terminal's title, else its agent's label
  S.useStore.setState((st: any) => ({ segments: {}, threads: { ...st.threads, [KEY]: { ...st.threads[KEY], name: null } } }));
  T.adoptTerminal(view({ title: 'Titled' }));
  assert.equal(S.useStore.getState().threads[KEY].name, 'Titled');
  S.useStore.setState((st: any) => ({ threads: { ...st.threads, [KEY]: { ...st.threads[KEY], name: null } } }));
  T.adoptTerminal(view());
  assert.equal(S.useStore.getState().threads[KEY].name, 'Aider');
  // a terminal with no row changes no row
  T.adoptTerminal(view({ key: 'terminal:aider:none', chatId: 'terminal:aider:none' }));
  assert.equal(S.useStore.getState().threads['terminal:aider:none'], undefined);
});

test('a new terminal chat gets its row and starts its agent; one main can’t make says why and makes nothing', async () => {
  init();
  impl['terminalChats.create'] = async (key: string) => ({ ok: true, view: view({ key, chatId: key, process: 'idle' }) });
  impl['terminalChats.start'] = async (key: string) => ({ ok: true, view: view({ key, chatId: key }) });
  const id = await T.startTerminalThread({ cwd: '/repo', projectId: 'p1', agent: 'aider' });
  assert.match(id, /^terminal:aider:[0-9a-f-]{36}$/);
  assert.equal(S.useStore.getState().threads[id].projectId, 'p1');
  assert.deepEqual(callsOf('terminalChats.create')[0], [id, { cwd: '/repo' }]);
  await flush();
  assert.equal(T.useTerminalChats.getState().views[id].process, 'running');
  const plain = await T.startTerminalThread({ cwd: '/repo', agent: 'aider' });
  assert.equal(S.useStore.getState().threads[plain].projectId, null);
  impl['terminalChats.create'] = async () => ({ ok: false, error: 'That terminal agent is no longer set up.' });
  await assert.rejects(T.startTerminalThread({ cwd: '/repo', agent: 'u-x' }), /no longer set up/);
});

test('Start again says why it failed; Stop, rename and the agent list go to main', async () => {
  init();
  const toasts: any[] = [];
  S.useStore.subscribe((s: any) => s.toasts && toasts.push(...s.toasts));
  impl['terminalChats.start'] = async () => ({ ok: false, error: 'Aider couldn’t start: not found' });
  assert.equal(await T.startTerminalAgent(KEY), false);
  impl['terminalChats.start'] = async () => {
    throw new Error('ipc down');
  };
  assert.equal(await T.startTerminalAgent(KEY, { resume: true }), false);
  assert.deepEqual(callsOf('terminalChats.start').at(-1), [KEY, { resume: true }]);
  const said = JSON.stringify(S.useStore.getState().toasts ?? toasts);
  assert.match(said, /couldn’t start|Couldn't start the terminal/);
  impl['terminalChats.stop'] = async () => true;
  assert.equal(await T.stopTerminal(KEY), true);
  impl['terminalChats.rename'] = async () => true;
  assert.equal(await T.renameTerminal(KEY, 'x'), true);
  impl['terminalChats.agents'] = async () => [
    { id: 'aider', label: 'Aider', preset: true, command: 'aider', found: true, hooks: null, resume: false },
  ];
  await T.refreshTerminalAgents();
  assert.equal(T.useTerminalChats.getState().agents?.[0].id, 'aider');
  impl['terminalChats.agents'] = async () => {
    throw new Error('no');
  };
  await T.refreshTerminalAgents();
  assert.equal(T.useTerminalChats.getState().agents?.length, 1);
});

test('a terminal view takes the kept output, then each later byte once, and closing it leaves the agent running', async () => {
  init();
  let attach: (v: any) => void = () => undefined;
  impl['terminalChats.attach'] = () => new Promise((r) => (attach = r));
  const got: string[] = [];
  const errors: string[] = [];
  const io = T.terminalTransport(KEY)(
    { id: 'x', cwd: '', title: '' },
    { cols: 80, rows: 24 },
    {
      data: (d: string) => got.push(d),
      exit: () => undefined,
      error: (m: string) => errors.push(m),
    },
  );
  const onData = listeners['terminalChats.onData'];
  // before the kept output: one chunk it already holds, one after it
  onData({ key: KEY, data: 'abc', end: 3 });
  onData({ key: KEY, data: 'def', end: 6 });
  onData({ key: 'terminal:aider:other', data: 'zzz', end: 3 });
  attach({ view: view(), output: 'xxabc', end: 3 });
  await flush();
  assert.deepEqual(got, ['xxabc', 'def']);
  onData({ key: KEY, data: 'ghij', end: 10 });
  onData({ key: KEY, data: 'ij', end: 10 });
  assert.deepEqual(got, ['xxabc', 'def', 'ghij']);
  io.write('q');
  io.resize(90, 30);
  assert.deepEqual(callsOf('terminalChats.write').at(-1), [KEY, 'q']);
  assert.deepEqual(callsOf('terminalChats.resize').at(-1), [KEY, 90, 30]);
  // Start again starts at the size the view last had
  impl['terminalChats.start'] = async () => ({ ok: true, view: view() });
  await T.startTerminalAgent(KEY);
  assert.deepEqual(callsOf('terminalChats.start').at(-1), [KEY, { cols: 90, rows: 30, resume: false }]);
  io.close();
  // a terminal main no longer has, a failed attach, and an answer after close
  impl['terminalChats.attach'] = async () => null;
  T.terminalTransport(KEY)(
    { id: 'x', cwd: '', title: '' },
    { cols: 80, rows: 24 },
    { data: () => undefined, exit: () => undefined, error: (m: string) => errors.push(m) },
  );
  impl['terminalChats.attach'] = async () => {
    throw new Error('Error invoking remote method: boom');
  };
  T.terminalTransport(KEY)(
    { id: 'x', cwd: '', title: '' },
    { cols: 80, rows: 24 },
    { data: () => undefined, exit: () => undefined, error: (m: string) => errors.push(m) },
  );
  impl['terminalChats.attach'] = async () => ({ view: view(), output: 'late', end: 4 });
  const closed = T.terminalTransport(KEY)(
    { id: 'x', cwd: '', title: '' },
    { cols: 80, rows: 24 },
    { data: (d: string) => errors.push(d), exit: () => undefined, error: () => undefined },
  );
  closed.close();
  impl['terminalChats.attach'] = async () => {
    throw new Error('late failure');
  };
  const closed2 = T.terminalTransport(KEY)(
    { id: 'x', cwd: '', title: '' },
    { cols: 80, rows: 24 },
    { data: () => undefined, exit: () => undefined, error: (m: string) => errors.push(m) },
  );
  closed2.close();
  await flush();
  assert.equal(errors.length, 2);
  assert.equal(errors[0], 'This terminal chat is gone');
  assert.match(errors[1], /boom/);
});
