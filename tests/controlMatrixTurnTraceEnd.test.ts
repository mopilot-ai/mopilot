// Turn traces overlapping and switched off (devtools/turnTrace.cjs, videoRecorder.cjs, traceBudget.cjs, app/turnTraces.cjs): a turn that ends while the next begins, the setting going off mid-turn, the eviction's keep list and the Replay's destroyed listener.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { TurnTraces } = require('../electron/capabilities/browser/devtools/turnTrace.cjs');
const { evictOldest } = require('../electron/capabilities/browser/devtools/traceBudget.cjs');
const { createTurnTraces } = require('../electron/app/turnTraces.cjs');

const dirs: string[] = [];
after(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-end-'));
  dirs.push(d);
  return d;
};
const jpeg = (pad = 0, w = 64, h = 40) =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0xff, 0xd9]),
    Buffer.alloc(pad),
  ]);

/** A tab that answers like a CDP page. */
function fakeTab() {
  const dbg = new EventEmitter();
  const sent: { method: string }[] = [];
  const tab: any = {
    id: 't1',
    chatId: 'c1',
    url: 'https://a.example/',
    console: [],
    backend: { debugger: dbg },
    sent,
    send: async (method: string) => {
      sent.push({ method });
      if (method === 'Runtime.evaluate') return { result: { value: false } };
      if (method === 'Page.captureScreenshot') return { data: jpeg(10).toString('base64') };
      return {};
    },
  };
  return tab;
}
const count = (tab: any, method: string) => tab.sent.filter((s: any) => s.method === method).length;

function rig() {
  const root = tmp();
  let clock = 1_700_000_000_000;
  const state = { on: true };
  const saved: string[] = [];
  const traces = new TurnTraces({
    enabled: () => state.on,
    root: (chatId: string) => path.join(root, chatId),
    now: () => clock,
    onSaved: (chatId: string) => void saved.push(chatId),
  });
  return { traces, root, state, saved, advance: (ms: number) => (clock += ms) };
}

/** One browser step on `tab`: the page gate's touch inside a wrapped tool. */
const step = (traces: any, tab: any) =>
  traces.wrap({ name: 'browser_find', handler: async () => (await traces.touch(tab), 'ok') }).handler({}, { chatId: tab.chatId });

/** Waits for a background delete of the folder. */
const gone = (dir: string) => waitFor(() => !fs.existsSync(dir), `${dir} to be deleted`);

test('CM-X45: a turn that ends while the chat starts its next turn leaves the next turn’s recording alone', async () => {
  const { traces, advance } = rig();
  const tab = fakeTab();
  await step(traces, tab);
  advance(2000);
  const first = traces.chats.get('c1');
  const ending = traces.endTurn('c1');
  // the next turn's first call arrives while the ended turn takes its last frame
  advance(10);
  await step(traces, tab);
  const second = traces.chats.get('c1');
  assert.notEqual(second, first);
  const summary = await ending;
  assert.ok(summary && summary.frames >= 1, 'the ended turn was saved with its frames');
  // the new turn still records: its recording is alive and takes frames
  assert.ok(traces.video.chats.get('c1'), 'the next turn’s recording is still running');
  advance(2000);
  await step(traces, tab);
  assert.ok(second.frames.frames.length >= 2, 'the next turn keeps getting frames');
  await traces.endTurn('c1');
});

test('CM-X45: a screenshot still on its way when its turn was saved is dropped: no frame file is left that no list and no size names', async () => {
  const { traces, advance } = rig();
  const tab = fakeTab();
  await step(traces, tab);
  advance(2000);
  // the turn is stopped while this call's screenshot is on its way
  const send = tab.send;
  let arrive = (_: any) => {};
  tab.send = (method: string) => {
    if (method !== 'Page.captureScreenshot') return send(method);
    tab.send = send;
    return new Promise((resolve) => (arrive = resolve));
  };
  const late = step(traces, tab);
  await new Promise((resolve) => setImmediate(resolve));
  const summary = await traces.endTurn('c1');
  advance(2000);
  arrive({ data: jpeg(10).toString('base64') });
  await late;
  const [trace] = traces.list('c1');
  assert.equal(summary.frames, 2, 'the first action’s and the turn’s last');
  assert.deepEqual(
    fs.readdirSync(path.join(trace.dir, 'frames')),
    trace.frames.map((f: any) => path.basename(f.file)),
  );
});

test('CM-X46: switching the setting off in the middle of a turn stops the capture and deletes what the turn had', async () => {
  const { traces, root, state, advance } = rig();
  const tab = fakeTab();
  await step(traces, tab);
  const dir = traces.chats.get('c1').dir;
  assert.ok(fs.existsSync(dir));
  const shots = count(tab, 'Page.captureScreenshot');
  state.on = false;
  advance(2000);
  await step(traces, tab);
  assert.equal(count(tab, 'Page.captureScreenshot'), shots, 'no screenshot after it went off');
  assert.equal(traces.chats.size, 0);
  assert.equal(traces.video.chats.size, 0);
  assert.equal(await traces.endTurn('c1'), null);
  await gone(dir);
  assert.equal(fs.existsSync(dir), false, 'the unfinished trace is deleted');
  assert.deepEqual(fs.existsSync(path.join(root, 'c1')) ? fs.readdirSync(path.join(root, 'c1')) : [], []);
  // switched off after the last call, before the turn ends: nothing is saved either
  state.on = true;
  advance(2000);
  await step(traces, tab);
  const dir2 = traces.chats.get('c1').dir;
  state.on = false;
  assert.equal(await traces.endTurn('c1'), null);
  await gone(dir2);
  assert.equal(fs.existsSync(dir2), false);
});

test('CM-X46: switching the setting off while the turn’s last picture is on its way keeps nothing of the turn', async () => {
  const { traces, state, advance, saved } = rig();
  const tab = fakeTab();
  await step(traces, tab);
  const dir = traces.chats.get('c1').dir;
  const answer = tab.send;
  let arrive = () => undefined as void;
  tab.send = async (method: string) => {
    const r = await answer(method);
    if (method === 'Page.captureScreenshot') await new Promise<void>((resolve) => (arrive = resolve));
    return r;
  };
  advance(2000);
  const ending = traces.endTurn('c1');
  await waitFor(() => count(tab, 'Page.captureScreenshot') === 2, 'the last picture to be asked for');
  state.on = false;
  arrive();
  assert.equal(await ending, null);
  assert.equal(fs.existsSync(dir), false);
  assert.deepEqual(saved, [], 'no window is told of a replay');
});

test('CM-X46: the eviction asks which traces to keep again before each delete', async () => {
  const base = tmp();
  for (const id of ['a', 'b']) {
    fs.mkdirSync(path.join(base, 'c', id), { recursive: true });
    fs.writeFileSync(path.join(base, 'c', id, 'f'), Buffer.alloc(1000));
  }
  let asked = 0;
  // `a` becomes watched after the run began: it is asked about again and kept
  const gone = await evictOldest({ base, cap: 1500, keep: () => new Set(++asked > 0 ? [path.join(base, 'c', 'a')] : []) });
  assert.equal(gone, 1);
  assert.deepEqual(fs.readdirSync(path.join(base, 'c')), ['a']);
});

test('CM-X46: a window that opens many Replays gets one destroyed listener', () => {
  const dir = tmp();
  const handlers: Record<string, any> = {};
  createTurnTraces({
    ipcMain: { handle: (ch: string, fn: any) => (handlers[ch] = fn) },
    hostTabs: { local: {}, onTurnEnd: () => undefined },
    dir,
    isFlagEnabled: () => true,
    readState: () => ({ prefs: { browserTurnTrace: true } }),
    browserGrants: { riskOf: () => ({ level: 'normal' }) },
    broadcastAll: () => undefined,
    electron: {} as any,
  });
  const fns: (() => void)[] = [];
  const e = { sender: { id: 9, once: (_ev: string, fn: () => void) => fns.push(fn) } };
  for (let i = 0; i < 12; i++) handlers['browser:watchTrace'](e, 'c1', `t${i}`);
  assert.equal(fns.length, 1);
  fns[0]();
  handlers['browser:watchTrace'](e, 'c1', 't1');
  assert.equal(fns.length, 2, 'a window that closed its listener may set one again');
});
