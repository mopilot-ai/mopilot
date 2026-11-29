// electron/harness/terminal/{chats,store,hooks}.cjs: a terminal chat's pty main owns, its kept scrollback, its hooks'
// status, and what a restart leaves (nothing runs by itself).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { TerminalChats } = require('../electron/harness/terminal/chats.cjs');
const { TerminalStore, capScrollback, recordOf } = require('../electron/harness/terminal/store.cjs');
const { hookArgs, readEvents, writeHookScripts, shQuote, SCRIPTS } = require('../electron/harness/terminal/hooks.cjs');
const { TERMINAL_TURNS, TERMINAL_SEND } = require('../electron/harness/terminalTurns.cjs');

const KEY = 'terminal:claude:s1';

function timers() {
  const pending = new Map<number, () => void>();
  let id = 0;
  return {
    setTimeout: (fn: () => void) => (pending.set(++id, fn), id),
    clearTimeout: (n: number) => pending.delete(n),
    setInterval: (fn: () => void) => (pending.set(++id, fn), id),
    clearInterval: (n: number) => pending.delete(n),
    run: () => [...pending.entries()].forEach(([, fn]) => fn()),
    size: () => pending.size,
  };
}

function fixture({ users = [] as unknown[], platform = 'darwin', spawnThrows = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'term-chats-'));
  const store = new TerminalStore(path.join(dir, 'terminal-chats'));
  const spawned: { id: string; opts: any; handlers: any }[] = [];
  const written: string[] = [];
  const killed: string[] = [];
  const pty = {
    spawn: (id: string, opts: any, handlers: any) => {
      if (spawnThrows) throw new Error('ENOENT spawn claude');
      spawned.push({ id, opts, handlers });
    },
    write: (_id: string, d: string) => written.push(d),
    resize: (id: string, c: number, r: number) => written.push(`resize ${id} ${c}x${r}`),
    kill: (id: string) => (killed.push(id), true),
  };
  const sent: { channel: string; payload: any }[] = [];
  const notes: any[] = [];
  const unread: string[] = [];
  let viewing = false;
  const t = timers();
  const deferred: (() => void)[] = [];
  let now = 1000;
  const chats = new TerminalChats({
    store,
    pty,
    scripts: () => ({ sh: '/h/hook.sh', ps1: 'C:\\h\\hook.ps1' }),
    users: () => users,
    shell: () => '/bin/zsh',
    broadcast: (channel: string, payload: any) => sent.push({ channel, payload }),
    notify: (kind: string, chatId: string, opts: any) => notes.push({ kind, chatId, ...opts }),
    viewing: () => viewing,
    markUnread: (id: string) => unread.push(id),
    platform,
    now: () => now,
    timers: t,
    defer: (fn: () => void) => deferred.push(fn),
  });
  return {
    dir,
    store,
    chats,
    spawned,
    written,
    killed,
    sent,
    notes,
    unread,
    timers: t,
    view: (on: boolean) => (viewing = on),
    /** the end of the tick: gathered output goes out */
    flushTick: () => deferred.splice(0).forEach((fn) => fn()),
    tick: (ms: number) => (now += ms),
    events: (...lines: unknown[]) => fs.appendFileSync(store.eventsFile(KEY), lines.map((l) => `${JSON.stringify(l)}\n`).join('')),
  };
}

test('a new terminal fixes what it runs and saves it; one already made, an unknown agent or no folder makes nothing', () => {
  const f = fixture();
  const view = f.chats.create(KEY, { cwd: '/repo' });
  assert.equal(view.process, 'idle');
  assert.equal(view.label, 'Claude Code');
  assert.equal(view.hooks, true);
  assert.equal(f.store.read(KEY).launch.argv[0], 'claude');
  assert.equal(f.chats.cwdOf(KEY), '/repo');
  assert.equal(f.chats.cwdOf('terminal:claude:none'), null);
  assert.equal(f.chats.view('terminal:claude:none'), null);
  assert.equal(f.sent.at(-1)!.channel, 'terminalChats:state');
  assert.throws(() => f.chats.create(KEY, { cwd: '/repo' }), /already exists/);
  assert.throws(() => f.chats.create('acp:kimi:x', { cwd: '/repo' }), /not a terminal chat/);
  assert.throws(() => f.chats.create('terminal:u-gone:x', { cwd: '/repo' }), /no longer set up/);
  assert.throws(() => f.chats.create('terminal:aider:x', { cwd: '' }), /needs a folder/);
  assert.deepEqual(
    f.chats.list().map((v: any) => v.key),
    [KEY],
  );
});

test('starting runs the agent with its hooks in the folder, joins one running, and streams and keeps its output', () => {
  const f = fixture();
  f.chats.create(KEY, { cwd: '/repo', chatId: 'claude:c1', title: 'Mine' });
  const r = f.chats.start(KEY, { cols: 100, rows: 30 });
  assert.equal(r.ok, true);
  assert.equal(r.view.process, 'running');
  const [{ id, opts, handlers }] = f.spawned;
  assert.equal(id, `terminal-chat:${KEY}`);
  assert.equal(opts.command[0], 'claude');
  assert.equal(opts.command[1], '--settings');
  assert.equal(opts.cwd, '/repo');
  assert.equal(opts.env.MOPILOT_CHAT_ID, 'claude:c1');
  assert.equal(opts.env.MOPILOT_TERMINAL_EVENTS, f.store.eventsFile(KEY));
  // a second start joins it
  assert.equal(f.chats.start(KEY).ok, true);
  assert.equal(f.spawned.length, 1);
  handlers.onData('hello ');
  handlers.onData('world');
  // the chunks of one tick go to windows as one
  assert.equal(f.sent.filter((s) => s.channel === 'terminalChats:data').length, 0);
  f.flushTick();
  assert.deepEqual(
    f.sent.filter((s) => s.channel === 'terminalChats:data').map((s) => s.payload),
    [{ key: KEY, data: 'hello world', end: 11 }],
  );
  // a flush with nothing gathered sends nothing; one for a terminal since removed sends nothing either
  f.chats.flush(f.chats.live.get(KEY));
  handlers.onData('!');
  const stale = f.chats.live.get(KEY);
  f.chats.live.delete(KEY);
  f.chats.flush(stale);
  f.chats.live.set(KEY, stale);
  assert.equal(f.sent.filter((s) => s.channel === 'terminalChats:data').length, 1);
  assert.deepEqual(f.chats.attach(KEY).output, 'hello world!');
  assert.equal(f.chats.attach('terminal:claude:none'), null);
  f.chats.write(KEY, 'ls\r');
  f.chats.resize(KEY, 90, 20);
  assert.deepEqual(f.written, ['ls\r', `resize terminal-chat:${KEY} 90x20`]);
});

test('hook events drive working, waiting and done; done and exit notify and mark unread only when nobody is looking', async () => {
  const f = fixture();
  f.chats.create(KEY, { cwd: '/repo' });
  f.chats.start(KEY);
  const { handlers } = f.spawned[0];
  f.events({ hook_event_name: 'SessionStart', session_id: 'abc' });
  f.chats.readHooks(f.chats.live.get(KEY));
  assert.equal(f.store.read(KEY).session, 'abc');
  f.events({ hook_event_name: 'UserPromptSubmit', session_id: 'abc' });
  f.timers.run();
  assert.equal(f.chats.view(KEY).status, 'working');
  // an event that says nothing new publishes nothing
  const before = f.sent.length;
  f.events({ hook_event_name: 'PostToolUse', session_id: 'abc' }, { hook_event_name: 'PreCompact' });
  f.timers.run();
  assert.equal(f.sent.length, before);
  f.events({ hook_event_name: 'Notification', session_id: 'abc', message: 'Claude needs your permission' });
  f.timers.run();
  assert.equal(f.notes.at(-1).kind, 'approval');
  assert.equal(f.notes.at(-1).body, 'Claude needs your permission');
  f.events({ hook_event_name: 'Notification', session_id: 'abc', message: 'Claude needs your permission' });
  f.events({ hook_event_name: 'Stop', session_id: 'abc' });
  f.timers.run();
  assert.equal(f.chats.view(KEY).status, 'done');
  assert.deepEqual(f.notes.at(-1), { kind: 'turn', chatId: KEY, title: 'Claude Code', body: 'Claude Code finished', viewing: false });
  assert.deepEqual(f.unread, [KEY]);
  f.view(true);
  f.events({ hook_event_name: 'Notification', session_id: 'abc' }, { hook_event_name: 'Stop', session_id: 'abc' });
  f.timers.run();
  assert.equal(f.notes.at(-2).body, 'Claude Code is waiting for you');
  assert.equal(f.unread.length, 1);
  // a partial line waits for its newline
  fs.appendFileSync(f.store.eventsFile(KEY), '{"hook_event_name":"UserPr');
  f.timers.run();
  assert.equal(f.chats.view(KEY).status, 'done');
  fs.appendFileSync(f.store.eventsFile(KEY), 'omptSubmit"}\n');
  f.timers.run();
  assert.equal(f.chats.view(KEY).status, 'working');
  f.view(false);
  handlers.onExit({ exitCode: 2, killed: false });
  const view = f.chats.view(KEY);
  assert.equal(view.process, 'exited');
  assert.equal(view.exitCode, 2);
  assert.equal(view.status, null);
  assert.equal(f.notes.at(-1).body, 'Claude Code exited with code 2');
  assert.equal(f.store.read(KEY).lastExit.code, 2);
  assert.equal(f.timers.size(), 0);
  // once started again, the earlier process's output and exit are not the new one's
  f.chats.start(KEY);
  handlers.onData('late');
  handlers.onExit({ exitCode: 1, killed: false });
  assert.equal(f.chats.attach(KEY).output, '');
  assert.equal(f.chats.view(KEY).process, 'running');
});

test('after a restart a terminal is shown from its scrollback and starts again only when asked, resuming its session', async () => {
  const f = fixture();
  f.chats.create(KEY, { cwd: '/repo' });
  f.chats.start(KEY);
  f.spawned[0].handlers.onData('line one\r\nline two');
  // the scrollback is saved shortly after output
  f.timers.run();
  await new Promise((r) => setTimeout(r, 20));
  f.events({ hook_event_name: 'SessionStart', session_id: 'abc' });
  f.spawned[0].handlers.onExit({ exitCode: 0, killed: false });
  assert.equal(f.notes.at(-1).body, 'Claude Code exited');
  await new Promise((r) => setTimeout(r, 20));
  // a new run of MoPilot: a new service over the same folder
  const again = new TerminalChats({ ...f.chats.o, timers: timers() });
  const restored = again.view(KEY);
  assert.equal(restored.process, 'idle');
  assert.equal(restored.exitCode, 0);
  assert.equal(restored.session, 'abc');
  assert.equal(again.attach(KEY).output, 'line one\r\nline two');
  assert.equal(f.spawned.length, 1);
  // writes and resizes go nowhere while nothing runs
  again.write(KEY, 'x');
  again.resize(KEY, 1, 1);
  assert.equal(again.stop(KEY), false);
  assert.equal(f.written.length, 0);
  assert.equal(again.start(KEY, { resume: true }).ok, true);
  assert.deepEqual(f.spawned[1].opts.command.slice(0, 4), ['claude', '--resume', 'abc', '--settings']);
  // the launch itself is unchanged: a later session is the one resumed, and Start again starts afresh
  assert.equal(again.view(KEY).resumes, null);
  assert.equal(again.stop(KEY), true);
  assert.deepEqual(f.killed, [`terminal-chat:${KEY}`]);
  f.spawned[1].handlers.onExit({ exitCode: 0, killed: true });
  again.applyEvent(again.live.get(KEY), { status: null, session: 'def', message: null });
  again.start(KEY, { resume: true });
  assert.deepEqual(f.spawned[2].opts.command.slice(0, 3), ['claude', '--resume', 'def']);
  f.spawned[2].handlers.onExit({ exitCode: 0, killed: false });
  again.start(KEY);
  assert.deepEqual(f.spawned[3].opts.command.slice(0, 2), ['claude', '--settings']);
});

test('Codex says each finished turn, and Enter after one reads as running again', () => {
  const f = fixture();
  const key = 'terminal:codex:c1';
  f.chats.create(key, { cwd: '/repo' });
  f.chats.start(key);
  assert.deepEqual(f.spawned[0].opts.command.slice(0, 2), ['codex', '-c']);
  const t = f.chats.live.get(key);
  const done = { status: 'done', session: 'th1', message: 'All set' };
  f.chats.applyEvent(t, done);
  f.chats.applyEvent(t, done);
  assert.deepEqual(
    f.notes.map((n: any) => n.body),
    ['All set', 'All set'],
  );
  f.chats.write(key, 'more please\r');
  assert.equal(f.chats.view(key).status, null);
  // typing while it isn't done changes nothing
  f.chats.write(key, 'x');
  f.chats.applyEvent(t, null);
  assert.deepEqual(f.written, ['more please\r', 'x']);
});

test('the same answer to a query from two views reaches the agent once', () => {
  const f = fixture();
  f.chats.create(KEY, { cwd: '/repo' });
  f.chats.start(KEY);
  f.chats.write(KEY, '\x1b[12;3R');
  f.chats.write(KEY, '\x1b[12;3R');
  f.tick(300);
  f.chats.write(KEY, '\x1b[12;3R');
  f.chats.write(KEY, '\x1b[?1;2c');
  assert.deepEqual(f.written, ['\x1b[12;3R', '\x1b[12;3R', '\x1b[?1;2c']);
});

test('quitting saves what runs now, and a chat deleted while its scrollback saves gets no folder back', async () => {
  const f = fixture();
  f.chats.create(KEY, { cwd: '/repo' });
  f.chats.create('terminal:aider:idle', { cwd: '/repo' });
  f.chats.start(KEY);
  f.spawned[0].handlers.onData('unsaved tail');
  f.chats.closeAll();
  assert.equal(f.timers.size(), 0);
  assert.equal(f.store.readScrollback(KEY), 'unsaved tail');
  assert.equal(f.store.read(KEY).lastExit.code, null);
  const g = fixture();
  g.chats.create(KEY, { cwd: '/repo' });
  g.chats.start(KEY);
  g.spawned[0].handlers.onData('secret');
  const t = g.chats.live.get(KEY);
  g.chats.saveScrollback(t);
  g.chats.remove(KEY);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(fs.existsSync(g.store.folder(KEY)), false);
  assert.equal(await g.store.writeScrollback(KEY, 'x'), false);
  g.store.writeScrollbackSync(KEY, 'x');
  assert.equal(fs.existsSync(g.store.folder(KEY)), false);
});

test('an events line cut inside a character waits whole for its newline', () => {
  const f = fixture();
  f.chats.create(KEY, { cwd: '/repo' });
  f.store.resetEvents(KEY);
  const line = Buffer.from(`${JSON.stringify({ hook_event_name: 'Stop', session_id: 'abc', cwd: '/项目' })}\n`);
  const cut = line.indexOf(Buffer.from('项')) + 1;
  fs.appendFileSync(f.store.eventsFile(KEY), line.subarray(0, cut));
  assert.deepEqual(f.store.readEventsFrom(KEY, 0), { text: '', end: 0 });
  fs.appendFileSync(f.store.eventsFile(KEY), line.subarray(cut));
  assert.deepEqual(JSON.parse(f.store.readEventsFrom(KEY, 0).text).cwd, '/项目');
});

test('a user command runs through the login shell; PowerShell on Windows', () => {
  const users = [{ id: 'u-x', label: 'Mine', command: 'mine --go' }];
  const mac = fixture({ users });
  mac.chats.create('terminal:u-x:1', { cwd: '/r' });
  mac.chats.start('terminal:u-x:1');
  assert.deepEqual(mac.spawned[0].opts.command, ['/bin/zsh', '-lc', 'mine --go']);
  const win = fixture({ users, platform: 'win32' });
  win.chats.create('terminal:u-x:1', { cwd: 'C:\\r' });
  win.chats.start('terminal:u-x:1');
  assert.deepEqual(win.spawned[0].opts.command, ['/bin/zsh', '-NoLogo', '-Command', 'mine --go']);
  // an agent without hooks reads no events file, and its end is said from its exit alone
  assert.equal(win.timers.size(), 0);
  win.chats.readHooks(win.chats.live.get('terminal:u-x:1'));
  // output still waiting to be saved is saved with the exit, its timer let go
  win.spawned[0].handlers.onData('bye');
  win.spawned[0].handlers.onExit({ exitCode: undefined, killed: false });
  assert.equal(win.timers.size(), 0);
  assert.equal(win.chats.view('terminal:u-x:1').exitCode, null);
  assert.equal(win.notes.at(-1).body, 'Mine exited');
});

test('an events file that cannot be started again still starts the agent, whose status then goes unheard', () => {
  const f = fixture();
  f.chats.create(KEY, { cwd: '/repo' });
  f.store.resetEvents = () => {
    throw new Error('EACCES');
  };
  assert.equal(f.chats.start(KEY).ok, true);
  assert.equal(f.spawned.length, 1);
});

test('a start that fails says why in a sentence; a closed service, a gone terminal and a spawn error start nothing', () => {
  const f = fixture({ spawnThrows: true });
  f.chats.create(KEY, { cwd: '/repo' });
  const r = f.chats.start(KEY);
  assert.equal(r.ok, false);
  assert.match(r.error, /^Claude Code couldn't start: /);
  assert.equal(f.chats.view(KEY).process, 'idle');
  assert.deepEqual(f.chats.start('terminal:claude:gone'), { ok: false, error: 'That terminal chat is gone.' });
  f.chats.closeAll();
  assert.deepEqual(f.chats.start(KEY), { ok: false, error: 'MoPilot is closing.' });
});

test('quitting ends every running agent without saying it finished; removing forgets the terminal and its folder', () => {
  const f = fixture();
  f.chats.create(KEY, { cwd: '/repo' });
  f.chats.create('terminal:aider:a', { cwd: '/repo' });
  f.chats.start(KEY);
  f.chats.closeAll();
  assert.deepEqual(f.killed, [`terminal-chat:${KEY}`]);
  f.spawned[0].handlers.onExit({ exitCode: 0, killed: true });
  assert.equal(f.notes.length, 0);
  const g = fixture();
  g.chats.create(KEY, { cwd: '/repo' });
  g.chats.start(KEY);
  g.spawned[0].handlers.onData('x');
  g.chats.remove(KEY);
  assert.deepEqual(g.killed, [`terminal-chat:${KEY}`]);
  assert.equal(g.chats.view(KEY), null);
  assert.equal(g.timers.size(), 0);
  g.chats.create('terminal:aider:a', { cwd: '/r' });
  g.chats.remove('terminal:aider:a');
  g.chats.remove('terminal:aider:none');
  assert.equal(fs.existsSync(g.store.folder(KEY)), false);
});

test('rename keeps the title with the terminal; one not known renames nothing; a record that fails to save is noted', () => {
  const f = fixture();
  f.chats.create(KEY, { cwd: '/repo' });
  assert.equal(f.chats.rename(KEY, '  Fix tests '), true);
  assert.equal(f.store.read(KEY).title, 'Fix tests');
  assert.equal(f.chats.rename(KEY, ' '), true);
  assert.equal(f.store.read(KEY).title, null);
  assert.equal(f.chats.rename('terminal:claude:none', 'x'), false);
  const t = f.chats.live.get(KEY);
  t.rec = { ...t.rec, key: '\0bad' };
  f.store.write = () => {
    throw new Error('EACCES');
  };
  f.chats.saveRecord(t);
});

test('the store caps scrollback at a line start and reads back only records of their own folder', async () => {
  assert.equal(capScrollback('abc', 10), 'abc');
  assert.equal(capScrollback('aaaa\nbbbb\ncc', 8), 'bbbb\ncc');
  assert.equal(capScrollback('x'.repeat(12), 5), 'xxxxx');
  assert.equal(capScrollback('aaaaa\n', 3), 'aa\n');
  const rec = { key: KEY, launch: { agent: 'claude', argv: ['claude'], hooks: 'claude' }, cwd: '/r', lastExit: { code: 'x', at: 'y' } };
  assert.deepEqual(recordOf(rec, KEY), {
    key: KEY,
    chatId: KEY,
    launch: { agent: 'claude', label: 'claude', argv: ['claude'], command: null, hooks: 'claude', resumes: null },
    cwd: '/r',
    title: null,
    session: null,
    createdAt: 0,
    updatedAt: 0,
    lastExit: { code: null, at: 0 },
  });
  assert.equal(recordOf(rec, 'terminal:claude:other'), null);
  assert.equal(recordOf(null, KEY), null);
  assert.equal(recordOf({ ...rec, cwd: '' }, KEY), null);
  assert.equal(recordOf({ ...rec, launch: null }, KEY), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'term-store-'));
  const missing = new TerminalStore(path.join(dir, 'none'));
  assert.deepEqual(missing.list(), []);
  assert.equal(missing.readScrollback(KEY), '');
  assert.deepEqual(missing.readEventsFrom(KEY, 5), { text: '', end: 5 });
  const store = new TerminalStore(dir);
  fs.mkdirSync(path.join(dir, '%E0%A4%A'));
  fs.mkdirSync(path.join(dir, 'unreadable'));
  assert.deepEqual(store.list(), []);
  store.resetEvents(KEY);
  fs.appendFileSync(store.eventsFile(KEY), 'abc\n');
  assert.deepEqual(store.readEventsFrom(KEY, 0), { text: 'abc\n', end: 4 });
  assert.deepEqual(store.readEventsFrom(KEY, 4), { text: '', end: 4 });
  // a file that started again (shorter than where the last read ended) is read from its start next time
  assert.deepEqual(store.readEventsFrom(KEY, 9), { text: '', end: 0 });
  // a folder where the scrollback file should be: the save fails and says false
  fs.mkdirSync(path.join(store.folder(KEY), 'scrollback.log'), { recursive: true });
  assert.equal(await store.writeScrollback(KEY, 'x'), false);
  assert.equal(store.readScrollback(KEY), '');
  // and so does a save at quit, which is noted
  store.writeScrollbackSync(KEY, 'x');
});

test('hooks: Claude Code gets its hook settings, Codex its notify program, others nothing; events are one JSON per line', () => {
  const scripts = { sh: "/a b/it's.sh", ps1: 'C:\\h\\hook.ps1' };
  const [flag, json] = hookArgs('claude', scripts);
  assert.equal(flag, '--settings');
  const settings = JSON.parse(json);
  assert.deepEqual(Object.keys(settings.hooks), ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Notification', 'Stop']);
  assert.equal(settings.hooks.Stop[0].hooks[0].command, `sh ${shQuote("/a b/it's.sh")}`);
  assert.equal(shQuote("it's"), `'it'\\''s'`);
  assert.deepEqual(hookArgs('codex', scripts, 'linux'), ['-c', `notify=${JSON.stringify(['sh', "/a b/it's.sh"])}`]);
  assert.deepEqual(JSON.parse(hookArgs('codex', scripts, 'win32')[1].slice('notify='.length)).slice(-2), ['-File', 'C:\\h\\hook.ps1']);
  assert.deepEqual(hookArgs(null, scripts), []);
  assert.deepEqual(readEvents('{"a":1}\n\nnot json\n{"b":2}\n'), [{ a: 1 }, { b: 2 }]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'term-hooks-'));
  const written = writeHookScripts(fs, path.join(dir, 'h'));
  assert.equal(fs.readFileSync(written.sh, 'utf8'), SCRIPTS.sh);
  assert.equal(fs.readFileSync(written.ps1, 'utf8'), SCRIPTS.ps1);
});

test('the hook script appends what Codex passes or Claude Code pipes, one line each, and nothing without its file', () => {
  if (process.platform === 'win32') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'term-hook-run-'));
  const { sh } = writeHookScripts(fs, dir);
  const file = path.join(dir, 'events.jsonl');
  const { execFileSync } = require('node:child_process');
  execFileSync('sh', [sh, '{"type":"agent-turn-complete"}'], { env: { ...process.env, MOPILOT_TERMINAL_EVENTS: file } });
  execFileSync('sh', [sh], { input: '{"hook_event_name":\n"Stop"}', env: { ...process.env, MOPILOT_TERMINAL_EVENTS: file } });
  execFileSync('sh', [sh, '{}'], { env: { ...process.env, MOPILOT_TERMINAL_EVENTS: '' } });
  assert.equal(fs.readFileSync(file, 'utf8'), '{"type":"agent-turn-complete"}\n{"hook_event_name":"Stop"}\n');
});

test('the turn adapter refuses every message into a terminal and declares no peer capability, with its reason', async () => {
  assert.deepEqual(await TERMINAL_TURNS.startTurn(), { started: false, error: TERMINAL_SEND });
  assert.deepEqual(await TERMINAL_TURNS.startGoal(), { started: false, error: TERMINAL_SEND });
  assert.deepEqual(await TERMINAL_TURNS.steer(), { started: false, error: TERMINAL_SEND });
  assert.equal(TERMINAL_TURNS.running.has(KEY), false);
  assert.equal(TERMINAL_TURNS.turnOf.get(KEY), undefined);
  assert.deepEqual(TERMINAL_TURNS.peerCapabilities(), { messaging: false, read: false, steer: false, reason: 'terminal_chat' });
});

test('a terminal service given no clock stamps its records with the clock port', () => {
  const f = fixture();
  const { now: _now, timers: _timers, platform: _platform, ...rest } = f.chats.o;
  const plain = new TerminalChats(rest);
  assert.ok(plain.create('terminal:aider:p', { cwd: '/r' }).createdAt > 0);
});
