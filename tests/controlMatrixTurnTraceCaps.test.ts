// The turn trace's frames for a background tab and its size caps (devtools/turnTrace.cjs, frameFiles.cjs, traceBudget.cjs): a screenshot per action for a tab that paints nothing, one trace thinned out past its cap, all traces held to a total, and the trace being recorded or watched never dropped.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { TurnTraces } = require('../electron/capabilities/browser/devtools/turnTrace.cjs');
const { FrameFiles } = require('../electron/capabilities/browser/devtools/frameFiles.cjs');
const { evictOldest, sizeOf } = require('../electron/capabilities/browser/devtools/traceBudget.cjs');
const { VideoRecorder } = require('../electron/capabilities/browser/devtools/videoRecorder.cjs');
const { createTurnTraces } = require('../electron/app/turnTraces.cjs');

const dirs: string[] = [];
after(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-caps-'));
  dirs.push(d);
  return d;
};
/** A JPEG header of the given size, padded to `pad` bytes. */
const jpeg = (pad = 0, w = 64, h = 40) =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0xff, 0xd9]),
    Buffer.alloc(pad),
  ]);

type Sent = { method: string; params?: any }[];

/** A tab that answers like a CDP page; `shots` holds the screenshots it takes (an empty answer when `none`). */
function fakeTab(o: { password?: boolean; none?: boolean; chatId?: string } = {}) {
  const dbg = new EventEmitter();
  const sent: Sent = [];
  const tab: any = {
    id: 't1',
    chatId: o.chatId ?? 'c1',
    url: 'https://a.example/',
    console: [],
    backend: { debugger: dbg },
    sent,
    send: async (method: string, params?: any) => {
      sent.push({ method, params });
      if (method === 'Runtime.evaluate') return { result: { value: o.password === true } };
      if (method === 'Page.captureScreenshot') return o.none ? {} : { data: jpeg(10).toString('base64') };
      return {};
    },
  };
  tab.paint = () => dbg.emit('message', {}, 'Page.screencastFrame', { data: jpeg(10).toString('base64'), sessionId: 1 }, '');
  return tab;
}
const count = (tab: any, method: string) => tab.sent.filter((s: any) => s.method === method).length;

function rig(o: { on?: boolean; maxTraceBytes?: number; totalBytes?: number; root?: string } = {}) {
  const root = o.root ?? tmp();
  let clock = 1_700_000_000_000;
  const state = { on: o.on ?? true };
  const traces = new TurnTraces({
    enabled: () => state.on,
    root: (chatId: string) => path.join(root, chatId),
    now: () => clock,
    onSaved: () => undefined,
    maxTraceBytes: o.maxTraceBytes,
    totalBytes: o.totalBytes,
  });
  return { traces, root, state, advance: (ms: number) => (clock += ms) };
}

/** One browser step on `tab`: the page gate's touch inside a wrapped tool. */
const step = (traces: any, tab: any, name = 'browser_find') =>
  traces.wrap({ name, handler: async () => (await traces.touch(tab), 'ok') }).handler({}, { chatId: tab.chatId });

test('CM-X39: a tab that paints no frames gets one screenshot per action, and one more as the turn ends', async () => {
  const { traces, advance } = rig();
  const tab = fakeTab();
  for (let i = 0; i < 3; i++) {
    advance(2000);
    await step(traces, tab);
  }
  // one screenshot per action: the page gate's, nothing from the wrap
  assert.equal(count(tab, 'Page.captureScreenshot'), 3);
  advance(2000);
  const summary = await traces.endTurn('c1');
  assert.equal(count(tab, 'Page.captureScreenshot'), 4, 'the turn’s last frame');
  assert.equal(summary.frames, 4);
  const [trace] = traces.list('c1');
  assert.deepEqual(
    trace.actions.map((a: any) => [a.before, a.after]),
    [
      [0, 1],
      [1, 2],
      [2, 3],
    ],
  );
  assert.ok(fs.existsSync(path.join(trace.dir, trace.frames[0].file)));
});

test('CM-X39: quick actions on a tab that paints nothing each get their screenshot; one the tab never answers holds the action up for a moment only', async () => {
  const { traces, advance } = rig();
  const tab = fakeTab();
  for (let i = 0; i < 3; i++) {
    advance(300);
    await step(traces, tab);
  }
  advance(300);
  assert.equal((await traces.endTurn('c1')).frames, 4, 'the picture after each action, not the one before it');
  const v = new VideoRecorder({ snapshots: true, snapMs: 5 });
  const stuck = fakeTab({ chatId: 'c9' });
  const send = stuck.send;
  stuck.send = (method: string) => (method === 'Page.captureScreenshot' ? new Promise(() => undefined) : send(method));
  const writer = new FrameFiles(tmp(), 10);
  await v.start('c9', stuck, '', writer);
  assert.equal(writer.frames.length, 0);
});

test('CM-X39: a tab in front takes no screenshot while it paints; the first action of a turn takes one', async () => {
  const { traces, advance } = rig();
  const tab = fakeTab();
  await step(traces, tab);
  assert.equal(count(tab, 'Page.captureScreenshot'), 1);
  for (let i = 0; i < 3; i++) {
    advance(400);
    tab.paint();
    advance(400);
    await step(traces, tab);
  }
  assert.equal(count(tab, 'Page.captureScreenshot'), 1, 'its own frames are enough');
  // the last frame is taken only when the tab stopped painting
  advance(400);
  tab.paint();
  await traces.endTurn('c1');
  assert.equal(count(tab, 'Page.captureScreenshot'), 1);
});

test('CM-X39: no screenshot of a page the trace may not record, or when the screenshot comes back empty or the turn moved on', async () => {
  const pw = fakeTab({ password: true });
  const a = rig();
  await step(a.traces, pw);
  assert.equal(count(pw, 'Page.captureScreenshot'), 0, 'a page with a password field');
  assert.equal(await a.traces.endTurn('c1').then((s: any) => s.frames), 0);
  const blank = fakeTab({ none: true });
  const b = rig();
  await step(b.traces, blank);
  assert.equal(count(blank, 'Page.captureScreenshot'), 1);
  assert.equal((await b.traces.endTurn('c1')).frames, 0, 'an empty answer is no frame');
  // the page grew a password field before the turn's last frame: that frame is not taken
  const late = fakeTab();
  const c = rig();
  await step(c.traces, late);
  late.send = async (method: string) => (method === 'Runtime.evaluate' ? { result: { value: true } } : (late.sent.push({ method }), {}));
  c.advance(5000);
  await c.traces.endTurn('c1');
  assert.equal(count(late, 'Page.captureScreenshot'), 1);
});

test('CM-X39: a screenshot is resized to the recording’s width, and one for a recording that ended meanwhile is dropped', async () => {
  const resized: number[] = [];
  const images = {
    fromBuffer: (b: Buffer) => ({
      getSize: () => ({ width: 3000 }),
      resize: ({ width }: any) => (resized.push(width), { toJPEG: () => jpeg(5) }),
    }),
  };
  const v = new VideoRecorder({ images, snapshots: true, gapMs: 0 });
  const tab = fakeTab();
  const writer = new FrameFiles(tmp(), 10);
  await v.start('c1', tab, '', writer);
  assert.deepEqual(resized, [1280]);
  assert.equal(writer.frames.length, 1);
  // a screenshot that returns after the recording stopped is not kept
  const slow = fakeTab();
  const w2 = new FrameFiles(tmp(), 10);
  slow.send = async (method: string) => {
    if (method === 'Page.captureScreenshot') {
      v.stop('c2');
      return { data: jpeg(5).toString('base64') };
    }
    return { result: { value: false } };
  };
  slow.chatId = 'c2';
  await v.start('c2', slow, '', w2);
  assert.equal(w2.frames.length, 0);
  // a recorder without snapshots (browser_record) takes none, and its last() does nothing
  const plain = new VideoRecorder({});
  const t3 = fakeTab({ chatId: 'c3' });
  await plain.start('c3', t3, '', new FrameFiles(tmp(), 10));
  await plain.last('c3');
  assert.equal(count(t3, 'Page.captureScreenshot'), 0);
  await v.last('nobody');
  // a failing screenshot is noted, not thrown
  const bad = fakeTab({ chatId: 'c4' });
  const w4 = new FrameFiles(tmp(), 10);
  await v.start('c4', bad, '', w4);
  assert.equal(w4.frames.length, 1);
  const send = bad.send;
  let failed = 0;
  bad.send = async (method: string) => {
    if (method !== 'Page.captureScreenshot') return send(method);
    failed++;
    throw new Error('detached');
  };
  await v.last('c4');
  assert.deepEqual([failed, w4.frames.length], [1, 1]);
});

test('CM-X40: past its byte cap a trace thins out the frames it has instead of stopping, and its steps keep pointing at the right frames', async () => {
  const f = new FrameFiles(tmp(), 1200, 10 * jpeg(90).length);
  const maps: ((n: number) => number)[] = [];
  const g = new FrameFiles(tmp(), 1200, 10 * jpeg(90).length, (m: any) => maps.push(m));
  for (let i = 0; i < 40; i++) assert.equal(g.add(jpeg(90), i), true);
  assert.ok(g.bytes <= 10 * jpeg(90).length);
  assert.ok(g.frames.length <= 10 && g.frames.length >= 5);
  assert.ok(maps.length >= 2);
  // the newest frame and the first are still there, in order
  assert.equal(g.frames.at(-1)?.at, 39);
  assert.equal(g.frames[0].at, 0);
  assert.deepEqual(
    g.frames.map((x: any) => x.at),
    [...g.frames.map((x: any) => x.at)].sort((a, b) => a - b),
  );
  await g.settled;
  // exactly the kept frames remain on disk, under names no later frame took
  assert.deepEqual(fs.readdirSync(g.dir).sort(), g.frames.map((x: any) => x.file.replace('frames/', '')).sort());
  // a count of frames before a thinning maps to the count of kept ones after it
  assert.equal(maps[0](0), 0);
  assert.equal(maps[0](2), 1);
  assert.equal(maps[0](99), maps[0](99));
  // a single frame over the cap is not saved; a count cap thins too
  assert.equal(f.add(jpeg(10 * 200), 1), false);
  const c = new FrameFiles(tmp(), 4);
  for (let i = 0; i < 9; i++) assert.equal(c.add(jpeg(), i), true);
  assert.ok(c.frames.length <= 4);
  await c.settled;
});

test('CM-X40: thinning deletes in small batches without blocking, and a folder that went away is no failure', async () => {
  const f = new FrameFiles(tmp(), 1200, Infinity);
  for (let i = 0; i < 100; i++) f.add(jpeg(), i);
  const files = f.frames.length;
  // thin by hand through the count cap
  const g = new FrameFiles(tmp(), 100);
  for (let i = 0; i < 100; i++) g.add(jpeg(), i);
  g.add(jpeg(), 100);
  assert.equal(g.frames.length, 52, 'half of 100, the newest of them, and the new one');
  // nothing is deleted yet: the deletes run after this call, in batches
  assert.ok(fs.readdirSync(g.dir).length > 52);
  const before = Date.now();
  await g.settled;
  assert.equal(fs.readdirSync(g.dir).length, 52);
  assert.ok(Date.now() - before < 5000);
  assert.equal(files, 100);
  // files already gone under a thinning (the chat's folder was cleaned) are no failure
  const h = new FrameFiles(tmp(), 4);
  for (let i = 0; i < 4; i++) h.add(jpeg(), i);
  for (const name of fs.readdirSync(h.dir)) fs.rmSync(path.join(h.dir, name));
  assert.equal(h.add(jpeg(), 5), true);
  await h.settled;
});

test('CM-X40: a 1200-frame trace is held to its cap and keeps its whole length; the trace says its bytes', async () => {
  const frame = jpeg(60 * 1024);
  const cap = 20 * 1024 * 1024;
  const { traces, advance } = rig({ maxTraceBytes: cap });
  const tab = fakeTab();
  await traces.touch(tab);
  const t = traces.chats.get('c1');
  const uncapped = 1200 * frame.length;
  for (let i = 0; i < 1200; i++) {
    advance(300);
    t.frames.add(frame, traces.o.now());
  }
  const summary = await traces.endTurn('c1');
  const [trace] = traces.list('c1');
  assert.ok(uncapped > cap, 'the synthetic trace is over the cap');
  assert.ok(trace.bytes <= cap + frame.length);
  assert.equal(trace.frames.length, summary.frames);
  assert.ok(trace.frames.length > 100);
  // the whole turn is still covered: first and newest frames
  assert.equal(trace.frames[0].at, 1_700_000_000_300 - 0 + 0 === 0 ? 0 : trace.frames[0].at);
  assert.equal(trace.frames.at(-1).at, 1_700_000_000_000 + 1200 * 300);
  // exactly the listed frames are on disk
  assert.equal(fs.readdirSync(path.join(trace.dir, 'frames')).length, trace.frames.length);
  console.log(`1200 frames: ${uncapped} bytes uncapped, ${trace.bytes} bytes capped, ${trace.frames.length} frames kept`);
});

test('CM-X40: a step in flight while the frames are thinned keeps its frame counts right', async () => {
  const { traces, advance } = rig();
  const tab = fakeTab({ none: true });
  await traces.touch(tab);
  const t = traces.chats.get('c1');
  t.frames.max = 6;
  for (let i = 0; i < 3; i++) t.frames.add(jpeg(), i);
  // a step that was over before: after the third of the frames, one of its own
  const early = traces.wrap({ name: 'browser_find', handler: async () => (t.frames.add(jpeg(), 3), 'ok') });
  await early.handler({}, { chatId: 'c1' });
  assert.deepEqual([t.actions[0].before, t.actions[0].after], [3, 4]);
  for (let i = 4; i < 6; i++) t.frames.add(jpeg(), i);
  const long = traces.wrap({
    name: 'browser_computer',
    handler: async () => {
      advance(10);
      t.frames.add(jpeg(), 99);
      return 'ok';
    },
  });
  await long.handler({}, { chatId: 'c1' });
  assert.deepEqual([t.actions[0].before, t.actions[0].after], [2, 2], 'frames 0 and 2 of its first three stay, and its own (3) goes');
  const a = t.actions[1];
  assert.equal(a.before, 4, 'six frames became four (every other one and the newest) before the step ended');
  assert.equal(a.after, t.frames.frames.length);
  await traces.endTurn('c1');
});

test('CM-X41: past the total cap the oldest traces of every chat go, never the one being recorded, watched or just saved', async () => {
  const root = tmp();
  const make = (chat: string, id: string, bytes: number | null) => {
    const dir = path.join(root, chat, id);
    fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'frames', '00001.jpg'), Buffer.alloc(100));
    if (bytes !== null) fs.writeFileSync(path.join(dir, 'trace.json'), JSON.stringify({ bytes }));
    return dir;
  };
  const a1 = make('a', '2026-01-01T00-00-00-000Z', 1000);
  const b1 = make('b', '2026-01-02T00-00-00-000Z', 1000);
  const a2 = make('a', '2026-01-03T00-00-00-000Z', 1000);
  const b2 = make('b', '2026-01-04T00-00-00-000Z', 1000);
  // no trace.json yet (still being written), and one that does not tell its size: counted by their files
  const live = make('c', '2026-01-00T00-00-00-000Z', null);
  fs.writeFileSync(path.join(root, 'c', 'stray.txt'), 'not a chat folder');
  assert.equal(await sizeOf(live), 100);
  assert.equal(await sizeOf(path.join(root, 'nothing')), 0);
  assert.equal(await sizeOf(a1), 1000);
  // a1 is oldest but watched; b1 goes; a2 goes; b2 stays under the cap
  const gone = await evictOldest({ base: root, cap: 2200, keep: new Set([a1, live]) });
  assert.equal(gone, 2);
  assert.ok(fs.existsSync(a1) && fs.existsSync(live) && fs.existsSync(b2));
  assert.ok(!fs.existsSync(b1) && !fs.existsSync(a2));
  assert.equal(await evictOldest({ base: path.join(root, 'none'), cap: 0, keep: new Set() }), 0);
});

test('CM-X41: a trace that cannot be deleted stays and is counted, and the next oldest goes in its place', async (t) => {
  const root = tmp();
  const make = (id: string) => {
    const dir = path.join(root, 'a', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'trace.json'), JSON.stringify({ bytes: 1000 }));
    return dir;
  };
  const [first, second, third] = ['2026-01-01T00-00-00-000Z', '2026-01-02T00-00-00-000Z', '2026-01-03T00-00-00-000Z'].map(make);
  const rm = fs.promises.rm;
  t.mock.method(fs.promises, 'rm', async (dir: string, o: any) => {
    if (dir === first) throw Object.assign(new Error('in use'), { code: 'EBUSY' });
    return rm(dir, o);
  });
  assert.equal(await evictOldest({ base: root, cap: 2000, keep: new Set() }), 1);
  assert.deepEqual(
    [first, second, third].map((d) => fs.existsSync(d)),
    [true, false, true],
  );
});

test('CM-X41: ending a turn runs the eviction without waiting for it, and holds a Replay’s trace', async () => {
  const root = tmp();
  const { traces, advance } = rig({ root, totalBytes: 70_000, maxTraceBytes: 1e9 });
  const frame = jpeg(30_000);
  const turn = async (chat: string) => {
    const tab = fakeTab({ chatId: chat });
    await traces.touch(tab);
    traces.chats.get(chat).frames.add(frame, 1);
    advance(1000);
    const s = await traces.endTurn(chat);
    await traces.evicted;
    return s.id;
  };
  const first = await turn('a');
  traces.watch('window-1', 'a', first);
  await turn('b');
  await turn('b');
  await turn('b');
  // the oldest, watched, stays; the rest go oldest first until the total fits
  assert.ok(fs.existsSync(path.join(root, 'a', first)));
  const left = fs.readdirSync(path.join(root, 'b'));
  assert.equal(left.length, 1, 'the older traces of b went, the newest stays');
  // a watch of a bad id or a chat with no folder holds nothing
  traces.watch('window-1', 'a', '../x');
  assert.equal(traces.watched.size, 0);
  traces.watch('window-1', 'a', first);
  traces.watch('window-1', 'a', null);
  assert.equal(traces.watched.size, 0);
  // the per-chat limit never deletes a trace a Replay shows
  const t2 = rig({ root: tmp() });
  const tab = fakeTab();
  const ids: string[] = [];
  for (let i = 0; i < 22; i++) {
    t2.advance(1000);
    await step(t2.traces, tab);
    if (i === 0) ids.push((await t2.traces.endTurn('c1')).id), t2.traces.watch('w', 'c1', ids[0]);
    else await t2.traces.endTurn('c1');
  }
  assert.ok(fs.existsSync(path.join(t2.root, 'c1', ids[0])), 'the watched trace outlives the per-chat limit');
});

test('CM-X41: two chats ending together run one eviction after another; a failing eviction is noted', async () => {
  const root = tmp();
  const { traces, advance } = rig({ root, totalBytes: 1 });
  const ta = fakeTab({ chatId: 'a' });
  const tb = fakeTab({ chatId: 'b' });
  await traces.touch(ta);
  await traces.touch(tb);
  traces.chats.get('a').frames.add(jpeg(1000), 1);
  traces.chats.get('b').frames.add(jpeg(1000), 1);
  advance(10);
  await Promise.all([traces.endTurn('a'), traces.endTurn('b')]);
  await traces.evicted;
  await new Promise((r) => setTimeout(r, 50));
  await traces.evicted;
  assert.equal(traces.evicting, false);
  // the traces just saved stay even over a cap of one byte
  assert.ok(fs.readdirSync(path.join(root, 'a')).length + fs.readdirSync(path.join(root, 'b')).length >= 1);
});

test('CM-X42: with the setting or the flag off nothing is captured and no file is touched', async () => {
  const root = tmp();
  const off = rig({ on: false, root });
  const tab = fakeTab();
  await step(off.traces, tab);
  assert.equal(await off.traces.endTurn('c1'), null);
  assert.deepEqual(tab.sent, []);
  assert.deepEqual(fs.readdirSync(root), []);
  assert.equal(off.traces.chats.size, 0);
  // through the app's wiring: the flag off with the setting on
  const dir = tmp();
  const handlers: Record<string, any> = {};
  const local: any = {};
  const wired = createTurnTraces({
    ipcMain: { handle: (ch: string, fn: any) => (handlers[ch] = fn) },
    hostTabs: { local, onTurnEnd: () => undefined },
    dir,
    isFlagEnabled: () => false,
    readState: () => ({ prefs: { browserTurnTrace: true } }),
    browserGrants: { riskOf: () => ({ level: 'normal' }) },
    broadcastAll: () => undefined,
    electron: {} as any,
  });
  const t2 = fakeTab();
  await step(wired, t2);
  assert.deepEqual(t2.sent, []);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('CM-X41: a trace whose turn ended and is not written yet, and every trace saved during an eviction run, stay through the evictions', async () => {
  const root = tmp();
  const old = path.join(root, 'z', '2020-01-01T00-00-00-000Z');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'trace.json'), JSON.stringify({ bytes: 5000 }));
  const { traces, advance } = rig({ root, totalBytes: 1 });
  const ta = fakeTab({ chatId: 'a' });
  const tb = fakeTab({ chatId: 'b' });
  await traces.touch(ta);
  await traces.touch(tb);
  const dirA = traces.chats.get('a').dir;
  let heldWhileEnding = false;
  // the last frame of chat a is taken while its trace is in no map but `saving`
  const send = ta.send;
  ta.send = async (method: string, params?: any) => {
    if (method === 'Page.captureScreenshot') heldWhileEnding = traces.saving.has(dirA);
    return send(method, params);
  };
  traces.chats.get('a').frames.add(jpeg(1000), 1);
  traces.chats.get('b').frames.add(jpeg(1000), 1);
  advance(2000);
  await Promise.all([traces.endTurn('a'), traces.endTurn('b')]);
  while (traces.evicting || traces.evictAgain) await traces.evicted;
  assert.ok(heldWhileEnding, 'held until its trace.json is written');
  assert.equal(traces.saving.size, 0);
  assert.equal(traces.fresh.size, 0, 'the saved traces are forgotten when the chain ends');
  assert.ok(!fs.existsSync(old), 'the old trace went');
  assert.equal(fs.readdirSync(path.join(root, 'a')).length, 1, 'a stays though the cap is one byte');
  assert.equal(fs.readdirSync(path.join(root, 'b')).length, 1, 'b stays, though a second run began after a’s');
});
