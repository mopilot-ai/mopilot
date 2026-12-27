// The terminal panel's restore file in main: each window's record handed back once, capped, plain text only, a gone folder
// starting in home, and a window that goes (closed, reloaded, or quit) leaving its record for the next window to take.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  createTerminalRestore,
  register,
  PANE_TEXT,
  FILE_BYTES,
  MAX_TABS,
  MAX_RECORDS,
  KEEP_MS,
} = require('../electron/platform/terminalRestore.cjs');
const ipcTerminals = require('../electron/app/ipc/terminals.cjs');

const dirOf = () => fs.mkdtempSync(path.join(os.tmpdir(), 'term-restore-'));
const tab = (id: string, cwd: string, extra: any = {}) => ({
  id,
  cwd,
  title: id,
  layout: { pane: id },
  focused: id,
  scrollback: {},
  ...extra,
});

function setup(t: any, opts: any = {}) {
  const dir = dirOf();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'terminal-restore.json');
  const timers: (() => void)[] = [];
  let clock = opts.clock ?? 1000;
  const make = () =>
    createTerminalRestore({
      file,
      home: '/home/me',
      now: () => clock,
      schedule: (fn: () => void) => {
        timers.push(fn);
        return () => timers.splice(timers.indexOf(fn), 1);
      },
    });
  return { dir, file, timers, make, tick: (ms: number) => (clock += ms) };
}

test('a record saved in one run comes back once in the next, the newest first, with its layout and text', (t) => {
  const { dir, file, timers, make, tick } = setup(t);
  const first = make();
  assert.equal(first.take('bottom', 'wc1'), null, 'nothing saved yet');
  first.save('bottom', 'wc1', {
    active: 'b',
    tabs: [
      tab('a', dir, { scrollback: { a: '$ ls\nfile' } }),
      tab('b', dir, {
        layout: { dir: 'row', a: { pane: 'b' }, b: { pane: 'p' }, ratio: 0.3 },
        focused: 'p',
        scrollback: { b: 'left', p: 'right', stray: 'not a pane' },
      }),
    ],
  });
  tick(10);
  first.save('bottom', 'wc2', { active: null, tabs: [tab('c', dir)] });
  assert.equal(timers.length, 1, 'writes are coalesced');
  timers[0]();
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(disk.records.length, 2);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'the scrollback is the user’s alone');

  const next = make();
  const newest = next.take('bottom', 'wc9');
  assert.deepEqual(newest, { active: 'c', tabs: [tab('c', dir, { title: 'c' })] });
  const older = next.take('bottom', 'wc10');
  assert.equal(older.active, 'b');
  assert.deepEqual(older.tabs[1].layout, { dir: 'row', a: { pane: 'b' }, b: { pane: 'p' }, ratio: 0.3 });
  assert.equal(older.tabs[1].focused, 'p');
  assert.deepEqual(older.tabs[1].scrollback, { b: 'left', p: 'right' });
  assert.equal(next.take('bottom', 'wc11'), null, 'each record comes back once');
  assert.equal(next.take('side', 'wc11'), null, 'another surface has none');
});

test('a reloaded window gets its own record back before an earlier run’s', (t) => {
  const { dir, make } = setup(t);
  const earlier = make();
  earlier.save('bottom', 'wc1', { tabs: [tab('old', dir)] });
  earlier.flush();
  const now = make();
  now.save('bottom', 'wc1', { tabs: [tab('mine', dir)] });
  assert.equal(now.take('bottom', 'wc1').tabs[0].id, 'mine');
  assert.equal(now.take('bottom', 'wc1').tabs[0].id, 'old');
  // an empty record of the window's own is no record
  now.save('bottom', 'wc1', { tabs: [] });
  assert.equal(now.take('bottom', 'wc1'), null);
});

test('a folder deleted since starts the shell in home and says which folder is gone', (t) => {
  const { dir, make } = setup(t);
  const store = make();
  store.save('bottom', 'wc1', { tabs: [tab('a', path.join(dir, 'deleted')), tab('b', dir)] });
  const back = store.take('bottom', 'wc1');
  assert.equal(back.tabs[0].cwd, '/home/me');
  assert.equal(back.tabs[0].missing, path.join(dir, 'deleted'));
  assert.equal(back.tabs[1].missing, undefined);
});

test('saved text is plain lines, each pane capped, and malformed tabs and layouts are dropped', (t) => {
  const { dir, make } = setup(t);
  const store = make();
  const tabs = [
    tab('a', dir, { scrollback: { a: `\x1b]0;evil\x07\x1b[31mred\x1b[0m\ttab\nnext\u009b` } }),
    tab('big', dir, { scrollback: { big: 'x'.repeat(PANE_TEXT + 10) } }),
    { id: '', cwd: dir },
    { id: 'nocwd' },
    tab('badlayout', dir, { layout: { dir: 'row', a: { pane: 'x' }, b: { pane: 'x' } } }),
    tab('deep', dir, { layout: { dir: 'row', a: { pane: 'p' }, b: { pane: 'q' }, ratio: 'wide' }, focused: 'nope' }),
    tab('nolayout', dir, { layout: undefined }),
    tab('baddir', dir, { layout: { dir: 'up', a: { pane: 'p' }, b: { pane: 'q' } } }),
    tab('notobject', dir, { layout: 3 }),
    { id: 'untitled', cwd: dir },
    tab('escfolder', `${dir}/x\u001b]0;pwn\u0007`),
    tab('esctitle', dir, { title: 'a\u001b[6n\nb' }),
    ...Array.from({ length: MAX_TABS + 5 }, (_, i) => tab(`extra${i}`, dir)),
  ];
  store.save('bottom', 'wc1', { active: 'missing', tabs });
  const back = store.take('bottom', 'wc1');
  assert.equal(back.tabs.length, MAX_TABS - 6, 'at most MAX_TABS were kept, the bad ones then dropped');
  assert.equal(back.active, 'a', 'an active tab that is not kept falls back to the first');
  assert.equal(back.tabs[0].scrollback.a, ']0;evil[31mred[0m\ttab\nnext');
  assert.equal(back.tabs[1].scrollback.big.length, PANE_TEXT);
  const deep = back.tabs.find((x: any) => x.id === 'deep');
  assert.equal(deep.layout.ratio, 0.5);
  assert.equal(deep.focused, 'p');
  assert.deepEqual(back.tabs.find((x: any) => x.id === 'nolayout').layout, { pane: 'nolayout' });
  assert.equal(back.tabs.find((x: any) => x.id === 'untitled').title, '');
  assert.equal(back.tabs.find((x: any) => x.id === 'esctitle').title, 'a[6n b');
  assert.equal(
    back.tabs.some((x: any) => x.id === 'escfolder'),
    false,
    'a folder with a control character is not kept',
  );
  assert.equal(
    back.tabs.some((x: any) => ['badlayout', 'baddir', 'notobject'].includes(x.id)),
    false,
  );
  // a layout with more panes than a tab may hold
  let many: any = { pane: 'p0' };
  for (let i = 1; i < 20; i++) many = { dir: 'row', a: many, b: { pane: `p${i}` } };
  store.save('bottom', 'wc2', { tabs: [tab('many', dir, { layout: many })], active: 'many' });
  assert.equal(store.take('bottom', 'wc2'), null);
  store.save('bottom', 'wc3', null);
  assert.equal(store.take('bottom', 'wc3'), null);
});

test('the file stays under its cap: the oldest records lose their text first, then whole records go', (t) => {
  const { dir, file, make, tick } = setup(t);
  const store = make();
  const big = (id: string) => tab(id, dir, { scrollback: { [id]: 'y'.repeat(PANE_TEXT) } });
  for (let w = 0; w < 4; w++) {
    store.save('bottom', `wc${w}`, { tabs: Array.from({ length: MAX_TABS }, (_, i) => big(`w${w}t${i}`)) });
    tick(1);
  }
  store.flush();
  const kept = JSON.parse(fs.readFileSync(file, 'utf8')).records;
  assert.ok(fs.statSync(file).size <= FILE_BYTES);
  assert.equal(kept.length, 4);
  assert.deepEqual(kept[0].tabs[0].scrollback, {}, 'the oldest record lost its text');
  assert.equal(Object.keys(kept[3].tabs[0].scrollback).length, 1, 'the newest kept its text');

  // layouts alone too big, counted in bytes (a CJK folder is three per character): whole records go, oldest first
  const wide = (w: number, i: number) => {
    // sixteen panes, four splits deep
    const tree = (from: number, n: number): any =>
      n === 1 ? { pane: `${'の'.repeat(190)}${w}-${i}-${from}` } : { dir: 'row', a: tree(from, n / 2), b: tree(from + n / 2, n / 2) };
    const layout = tree(0, 16);
    return tab(`${w}-${i}`, `/${'フ'.repeat(4000)}`, { layout, title: 'タ'.repeat(200) });
  };
  const crowd = make();
  for (let w = 0; w < 30; w++) {
    crowd.save('bottom', `wc${w}`, { tabs: Array.from({ length: MAX_TABS }, (_, i) => wide(w, i)) });
    tick(1);
  }
  crowd.flush();
  const left = JSON.parse(fs.readFileSync(file, 'utf8')).records;
  assert.ok(fs.statSync(file).size <= FILE_BYTES);
  assert.ok(left.length < MAX_RECORDS, 'some of the newest records went for their size');
  assert.equal(left.at(-1).tabs[0].id, '29-0', 'the newest record stays');
});

test('a window that goes leaves its record for the next window, this run or the next; at most MAX_RECORDS are kept', (t) => {
  const { dir, file, make, tick } = setup(t);
  const store = make();
  store.save('bottom', 'wc1', { tabs: [tab('a', dir)] });
  store.save('side', 'wc1', { tabs: [tab('s', dir)] });
  store.save('bottom', 'wc1', { tabs: [tab('a2', dir)] });
  store.save('bottom', 'wc2', { tabs: [tab('b', dir)] });
  store.save('bottom', 'wc3', { tabs: [] });
  store.release('wc1');
  store.release('wc3');
  store.release('wc7');
  // a new window in this run takes the closed one's tabs; the open window keeps its own
  assert.equal(store.take('bottom', 'wc9').tabs[0].id, 'a2');
  assert.equal(store.take('side', 'wc9').tabs[0].id, 's');
  assert.equal(store.take('bottom', 'wc10'), null);
  store.flush();
  assert.deepEqual(
    JSON.parse(fs.readFileSync(file, 'utf8')).records.map((r: any) => r.tabs[0].id),
    ['b'],
  );
  const many = make();
  for (let w = 0; w < MAX_RECORDS + 3; w++) {
    many.save('bottom', `wc${w}`, { tabs: [tab(`t${w}`, dir)] });
    tick(1);
  }
  many.flush();
  const kept = JSON.parse(fs.readFileSync(file, 'utf8')).records;
  assert.equal(kept.length, MAX_RECORDS);
  assert.equal(kept[0].tabs[0].id, 't3', 'the oldest went');
  tick(KEEP_MS + 1);
  assert.equal(make().take('bottom', 'wc3'), null, 'too old');

  fs.writeFileSync(file, '{not json');
  assert.equal(make().take('bottom', 'wc1'), null);
  fs.writeFileSync(file, JSON.stringify({ records: [{ surface: 3, savedAt: Date.now() }, null, { surface: 'bottom' }] }));
  assert.equal(make().take('bottom', 'wc1'), null);
  fs.writeFileSync(file, JSON.stringify({ records: 'nope' }));
  assert.equal(make().take('bottom', 'wc1'), null);
  fs.writeFileSync(file, 'null');
  assert.equal(make().take('bottom', 'wc1'), null);
});

test('a write that fails is noted, not thrown', (t) => {
  const { dir, make } = setup(t);
  const store = createTerminalRestore({
    file: path.join(dir, 'missing-dir', 'x', 'f.json'),
    fsm: {
      ...fs,
      writeFileSync: () => {
        throw new Error('disk full');
      },
    },
    schedule: () => () => {},
  });
  store.save('bottom', 'wc1', { tabs: [tab('a', dir)] });
  assert.doesNotThrow(() => store.flush());
  assert.ok(make());
});

test('the default timer writes the file on its own', async (t) => {
  const dir = dirOf();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'f.json');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = createTerminalRestore({ file });
  store.save('bottom', 'wc1', { tabs: [tab('a', dir)] });
  t.mock.timers.tick(2000);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).records.length, 1);
  store.save('bottom', 'wc1', { tabs: [] });
  store.flush();
  t.mock.timers.tick(2000);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).records.length, 0);
});

/** A fake ipcMain and a sender that can be destroyed. */
function fakeIpc() {
  const handlers: Record<string, any> = {};
  const listeners: Record<string, any> = {};
  return {
    handlers,
    listeners,
    ipcMain: { handle: (ch: string, fn: any) => (handlers[ch] = fn), on: (ch: string, fn: any) => (listeners[ch] = fn) },
    sender(id: number) {
      let gone: (() => void) | null = null;
      return { id, once: (_ev: string, fn: () => void) => (gone = fn), destroy: () => gone?.() };
    },
  };
}

test('IPC: a window takes and saves its own record; when it goes, its record is the next window’s', (t) => {
  const { dir, make } = setup(t);
  const store = make();
  const ipc = fakeIpc();
  register(ipc.ipcMain, store);
  const w1 = ipc.sender(1);
  ipc.listeners['platform:terminals:save']({ sender: w1 }, 'bottom', { tabs: [tab('a', dir)] });
  ipc.listeners['platform:terminals:save']({ sender: w1 }, 42, { tabs: [tab('x', dir)] });
  assert.equal(ipc.handlers['platform:terminals:take']({ sender: w1 }, 'bottom').tabs[0].id, 'a');
  assert.equal(ipc.handlers['platform:terminals:take']({ sender: w1 }, 7), null);
  ipc.listeners['platform:terminals:save']({ sender: w1 }, 'bottom', { tabs: [tab('b', dir)] });
  w1.destroy();
  const w2 = ipc.sender(2);
  assert.equal(ipc.handlers['platform:terminals:take']({ sender: w2 }, 'bottom').tabs[0].id, 'b');
});

test('the IPC module keeps userData/terminal-restore.json and writes it at will-quit', (t) => {
  const dir = dirOf();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const events: Record<string, () => void> = {};
  const app = { getPath: (k: string) => (k === 'userData' ? dir : ''), on: (ev: string, fn: () => void) => (events[ev] = fn) };
  const ipc = fakeIpc();
  const store = ipcTerminals.register(ipc.ipcMain, { app });
  const w = ipc.sender(5);
  ipc.listeners['platform:terminals:save']({ sender: w }, 'bottom', { tabs: [tab('a', dir)] });
  // closing the last window is how Windows and Linux quit: its tabs are still written
  w.destroy();
  events['will-quit']();
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'terminal-restore.json'), 'utf8'));
  assert.equal(saved.records[0].tabs[0].id, 'a');
  assert.ok(store);
});

test('clearing stopped terminals’ lines takes earlier runs’ and closed windows’ text, never an open window’s', (t) => {
  const { dir, make, file } = setup(t);
  const lines = (text: string) => tab('a', dir, { scrollback: { a: text } });
  const before = make();
  before.save('bottom', 'wc1', { tabs: [lines('old run')] });
  before.release('wc1');
  before.flush();
  const store = make();
  const ipc = fakeIpc();
  register(ipc.ipcMain, store);
  store.save('bottom', 'wc2', { tabs: [lines('open now!')] });
  store.save('bottom', 'wc3', { tabs: [lines('shut')] });
  store.release('wc3');
  assert.equal(ipc.handlers['platform:terminals:stoppedBytes'](), 11);
  ipc.handlers['platform:terminals:clearStopped']();
  assert.equal(store.stoppedBytes(), 0);
  const kept = fs.readFileSync(file, 'utf8');
  assert.ok(!kept.includes('old run') && !kept.includes('shut') && kept.includes('open now!'), 'written at once');
  // the tabs still come back, without their lines, and the open window's record is as it was
  assert.deepEqual(store.take('bottom', 'wc4')?.tabs[0].scrollback, {});
  assert.equal(store.take('bottom', 'wc2')?.tabs[0].scrollback.a, 'open now!');
});
