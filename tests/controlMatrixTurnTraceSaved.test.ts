// What a saved turn trace offers (devtools/traceGif.cjs, traceBudget.cjs, app/turnTraces.cjs): Save as GIF from its frames through the GIF recorder's encoder, a page with a password field never in them, and Delete all replays that leaves the trace being recorded, written, shown or saved alone.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { TurnTraces } = require('../electron/capabilities/browser/devtools/turnTrace.cjs');
const { saveTraceGif, sampled } = require('../electron/capabilities/browser/devtools/traceGif.cjs');
const { deleteAllTraces } = require('../electron/capabilities/browser/devtools/traceBudget.cjs');
const { createTurnTraces } = require('../electron/app/turnTraces.cjs');
const { KEEP_MS } = require('../electron/capabilities/browser/chatFolders.cjs');

const dirs: string[] = [];
after(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-saved-'));
  dirs.push(d);
  return d;
};
const jpeg = (pad = 0, w = 64, h = 40) =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0xff, 0xd9]),
    Buffer.alloc(pad),
  ]);
/** Images that decode every frame to a flat 8x4 bitmap whose color is its byte length. */
const images = {
  fromBuffer: (buf: Buffer) => {
    const img: any = {
      getSize: () => ({ width: 8, height: 4 }),
      resize: () => img,
      toBitmap: () => Buffer.alloc(8 * 4 * 4, buf.length % 251),
    };
    return img;
  },
};

function fakeTab(o: { password?: boolean; chatId?: string } = {}) {
  const dbg = new EventEmitter();
  const tab: any = {
    id: 't1',
    chatId: o.chatId ?? 'c1',
    url: 'https://a.example/',
    console: [],
    backend: { debugger: dbg },
    sent: [] as string[],
    send: async (method: string) => {
      tab.sent.push(method);
      if (method === 'Runtime.evaluate') return { result: { value: o.password === true } };
      if (method === 'Page.captureScreenshot') return { data: jpeg(10).toString('base64') };
      return {};
    },
  };
  let n = 0;
  tab.paint = () => dbg.emit('message', {}, 'Page.screencastFrame', { data: jpeg(20 + ++n).toString('base64'), sessionId: 1 }, '');
  return tab;
}

/** A saved trace folder `dir/browser-traces/<chat>/<id>` with `n` frames. */
function savedTrace(dir: string, chat: string, id: string, n = 3, extra: object = {}) {
  const t = path.join(dir, 'browser-traces', chat, id);
  fs.mkdirSync(path.join(t, 'frames'), { recursive: true });
  const frames = Array.from({ length: n }, (_, i) => ({ file: `frames/${String(i + 1).padStart(5, '0')}.jpg`, at: 1000 * (i + 1) }));
  for (const [i, f] of frames.entries()) fs.writeFileSync(path.join(t, f.file), jpeg(10 * (i + 1)));
  fs.writeFileSync(path.join(t, 'trace.json'), JSON.stringify({ id, frames, bytes: 100, ...extra }));
  return t;
}

/** What the save dialog was asked, and what the user answers (a file, or null: cancelled). */
type Dialog = { answer: string | null; asked: { window: unknown; options: any }[]; hold?: Promise<void> };

function wire(dir: string, o: { dialog?: Dialog; window?: unknown; on?: boolean } = {}) {
  const handlers: Record<string, any> = {};
  const sent: [string, unknown][] = [];
  const d = o.dialog ?? { answer: null, asked: [] };
  const ask = async (...a: any[]) => {
    const [window, options] = a.length === 2 ? a : [null, a[0]];
    d.asked.push({ window, options });
    await d.hold;
    return d.answer ? { canceled: false, filePath: d.answer } : { canceled: true };
  };
  const wired = createTurnTraces({
    ipcMain: { handle: (ch: string, fn: any) => (handlers[ch] = fn) },
    hostTabs: { local: {}, onTurnEnd: () => undefined },
    dir,
    isFlagEnabled: () => true,
    readState: () => ({ prefs: { browserTurnTrace: o.on ?? true } }),
    browserGrants: { riskOf: () => ({ level: 'normal' }) },
    broadcastAll: (ch: string, p: unknown) => sent.push([ch, p]),
    electron: {
      app: { getPath: () => '/Downloads' },
      dialog: { showSaveDialog: ask },
      BrowserWindow: { fromWebContents: () => o.window ?? null },
      nativeImage: { createFromBuffer: images.fromBuffer },
    },
  });
  return { wired, handlers, sent, dialog: d };
}

test('CM-X43: Save as GIF encodes the trace’s frames in order, at most the recorder’s frame count, and a page with a password field is in none of them', async () => {
  const dir = tmp();
  let clock = 1_700_000_000_000;
  const traces = new TurnTraces({
    enabled: () => true,
    root: (chatId: string) => path.join(dir, chatId),
    now: () => clock,
    onSaved: () => undefined,
  });
  const normal = fakeTab();
  const pw = fakeTab({ password: true });
  const step = (tab: any) =>
    traces.wrap({ name: 'browser_find', handler: async () => (await traces.touch(tab), 'ok') }).handler({}, { chatId: 'c1' });
  await step(normal);
  for (let i = 0; i < 3; i++) {
    clock += 300;
    normal.paint();
  }
  const painted = traces.chats.get('c1').frames.frames.length;
  clock += 300;
  // the same turn moves to a tab with a password field: its frames and its last screenshot are left out
  await step(pw);
  pw.paint();
  clock += 300;
  pw.paint();
  const shots = pw.sent.filter((m: string) => m === 'Page.captureScreenshot').length;
  const summary = await traces.endTurn('c1');
  assert.ok(painted >= 3);
  assert.equal(shots, 0, 'no screenshot of the password page');
  assert.equal(summary.frames, painted, 'its frames never reached the trace');
  const traceDir = path.join(dir, 'c1', summary.id);
  assert.equal(fs.readdirSync(path.join(traceDir, 'frames')).length, painted, 'nor its files');
  // the GIF is made of those frames and no others
  const file = path.join(dir, 'out.gif');
  const r = await saveTraceGif({ images, dir: traceDir, file });
  assert.deepEqual({ file: r.file, frames: r.frames }, { file, frames: painted });
  const gif = fs.readFileSync(file);
  assert.equal(gif.subarray(0, 6).toString(), 'GIF89a');
  assert.equal(r.bytes, gif.length);
});

test('CM-X43: Save as GIF thins a long trace evenly, keeps its first and last frame, skips files that are not frames, and says when there are none', async () => {
  assert.deepEqual(sampled([1, 2, 3], 5), [1, 2, 3]);
  assert.deepEqual(sampled([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 4), [0, 3, 6, 9]);
  const dir = tmp();
  const t = savedTrace(dir, 'c1', 'long', 20);
  const r = await saveTraceGif({ images, dir: t, file: path.join(dir, 'a.gif'), maxFrames: 5 });
  // frames of one color in a row make one GIF frame: the colors differ here, so five stay
  assert.equal(r.frames, 5);
  // a trace.json that names a file outside its frames folder is not read
  const odd = savedTrace(dir, 'c1', 'odd', 2);
  const meta = JSON.parse(fs.readFileSync(path.join(odd, 'trace.json'), 'utf8'));
  meta.frames.push({ file: '../../../secret.txt', at: 9000 }, null, { at: 1 });
  fs.writeFileSync(path.join(odd, 'trace.json'), JSON.stringify(meta));
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'x');
  assert.equal((await saveTraceGif({ images, dir: odd, file: path.join(dir, 'b.gif') })).frames, 2);
  // a big GIF is encoded again from every other frame
  const small = await saveTraceGif({ images, dir: t, file: path.join(dir, 'c.gif'), maxBytes: 1 });
  assert.equal(small.frames, 2, 'only the first and last frame are left when nothing fits');
  const empty = savedTrace(dir, 'c1', 'empty', 0);
  await assert.rejects(saveTraceGif({ images, dir: empty, file: path.join(dir, 'd.gif') }), /no frames/);
  const none = savedTrace(dir, 'c1', 'none', 0);
  fs.writeFileSync(path.join(none, 'trace.json'), JSON.stringify({ frames: 'x' }));
  await assert.rejects(saveTraceGif({ images, dir: none, file: path.join(dir, 'e.gif') }), /no frames/);
});

test('CM-X43: browser:saveTraceGif asks where in the Replay’s window, writes the file, does nothing when cancelled, and refuses what is not a saved trace', async () => {
  const dir = tmp();
  savedTrace(dir, 'c1', 'good', 3);
  const out = path.join(dir, 'picked.gif');
  const win = { id: 'win' };
  const { handlers, dialog } = wire(dir, { dialog: { answer: out, asked: [] }, window: win });
  const e = { sender: {} };
  const r = await handlers['browser:saveTraceGif'](e, 'c1', 'good');
  assert.deepEqual({ file: r.file, frames: r.frames }, { file: out, frames: 3 });
  assert.equal(dialog.asked[0].window, win);
  assert.equal(dialog.asked[0].options.defaultPath, path.join('/Downloads', 'replay-good.gif'));
  assert.deepEqual(dialog.asked[0].options.filters, [{ name: 'GIF', extensions: ['gif'] }]);
  assert.ok(fs.existsSync(out));
  dialog.answer = null;
  fs.rmSync(out);
  assert.equal(await handlers['browser:saveTraceGif'](e, 'c1', 'good'), null);
  assert.ok(!fs.existsSync(out), 'cancelled: no file');
  for (const [chat, id] of [
    ['', 'good'],
    [5, 'good'],
    ['c1', 5],
    ['c1', '../x'],
    ['c1', 'missing'],
  ])
    await assert.rejects(handlers['browser:saveTraceGif'](e, chat, id), /No such replay/);
  assert.equal(dialog.asked.length, 2, 'no dialog for a trace that is not there');
  // a call from no window asks without a parent
  const bare = wire(dir, { dialog: { answer: null, asked: [] } });
  await bare.handlers['browser:saveTraceGif'](e, 'c1', 'good');
  assert.equal(bare.dialog.asked[0].window, null);
});

test('CM-X44: Delete all replays removes every saved trace but the ones recording, being written, shown or saved as a GIF, and tells windows', async () => {
  const dir = tmp();
  const old = savedTrace(dir, 'c1', '2026-01-01T00-00-00-000Z');
  const other = savedTrace(dir, 'c2', '2026-01-02T00-00-00-000Z');
  const shown = savedTrace(dir, 'c3', '2026-01-03T00-00-00-000Z');
  const reading = savedTrace(dir, 'c3', '2026-01-04T00-00-00-000Z');
  const recording = savedTrace(dir, 'c4', '2026-01-05T00-00-00-000Z');
  const writing = savedTrace(dir, 'c5', '2026-01-06T00-00-00-000Z');
  let release: () => void = () => undefined;
  // the user is still choosing a file for the GIF of `reading`
  const slow: Dialog = { answer: null, asked: [], hold: new Promise<void>((r) => (release = r)) };
  const { wired, handlers, sent } = wire(dir, { dialog: slow });
  wired.chats.set('c4', { dir: recording } as any);
  wired.saving.add(writing);
  handlers['browser:watchTrace']({ sender: { id: 1, once: () => undefined } }, 'c3', path.basename(shown));
  const gif = handlers['browser:saveTraceGif']({}, 'c3', path.basename(reading));
  await new Promise((r) => setImmediate(r));
  const r = await handlers['browser:deleteTraces']();
  assert.deepEqual(r, { deleted: 2, kept: 4 });
  assert.deepEqual(sent, [['browser:tracesDeleted', null]]);
  assert.ok(!fs.existsSync(old) && !fs.existsSync(other));
  assert.ok(!fs.existsSync(path.dirname(old)) && !fs.existsSync(path.dirname(other)), 'a chat folder left empty goes');
  for (const kept of [shown, reading, recording, writing]) assert.ok(fs.existsSync(kept), kept);
  release();
  await gif;
  // nothing left to delete: windows are not told
  wired.chats.clear();
  wired.saving.clear();
  wired.watched.clear();
  assert.deepEqual(await handlers['browser:deleteTraces'](), { deleted: 4, kept: 0 });
  assert.deepEqual(await handlers['browser:deleteTraces'](), { deleted: 0, kept: 0 });
  assert.equal(sent.length, 2);
  assert.ok(!fs.existsSync(path.join(dir, 'browser-traces', 'c3')));
});

test('CM-X44: Delete all replays works with recording off, and a missing or odd folder is no failure', async () => {
  const dir = tmp();
  const t = savedTrace(dir, 'c1', '2026-01-01T00-00-00-000Z');
  const { handlers } = wire(dir, { on: false });
  assert.deepEqual(await handlers['browser:deleteTraces'](), { deleted: 1, kept: 0 });
  assert.ok(!fs.existsSync(t));
  assert.deepEqual(await deleteAllTraces({ base: path.join(dir, 'nothing'), keep: new Set() }), { deleted: 0, kept: 0 });
  // a file where a chat folder should be, and a chat folder that goes while it is listed
  fs.writeFileSync(path.join(dir, 'browser-traces', 'stray'), 'x');
  assert.deepEqual(await deleteAllTraces({ base: path.join(dir, 'browser-traces'), keep: new Set() }), { deleted: 0, kept: 0 });
  const bare = new TurnTraces({ enabled: () => true, root: () => null, onSaved: () => undefined });
  assert.deepEqual(await bare.deleteAll(), { deleted: 0, kept: 0 });
  assert.equal(await bare.holding('c1', 'x', async () => 1), undefined);
  const withRoot = new TurnTraces({ enabled: () => true, root: (c: string) => path.join(dir, c), onSaved: () => undefined });
  assert.equal(await withRoot.holding('c1', 'a/b', async () => 1), undefined);
  assert.equal(await withRoot.holding('c1', 'ok', async () => 1), 1);
  await assert.rejects(
    withRoot.holding('c1', 'ok', async () => Promise.reject(new Error('x'))),
    /x/,
  );
  assert.equal(withRoot.reading.size, 0, 'held only while the call runs');
  const twice = withRoot.holding('c1', 'ok', async () => {
    withRoot.holding('c1', 'ok', async () => undefined);
    assert.equal(withRoot.reading.get(path.join(dir, 'c1', 'ok')), 2);
  });
  await twice;
});

test('CM-X44: a replay is kept as long as the settings row says', () => {
  assert.equal(KEEP_MS, 7 * 86_400_000);
});

test('CM-X41: browser:watchTrace holds a window’s Replay and lets go when it closes or its window goes', async () => {
  const dir = tmp();
  const handlers: Record<string, any> = {};
  const wired = createTurnTraces({
    ipcMain: { handle: (ch: string, fn: any) => (handlers[ch] = fn) },
    hostTabs: { local: {}, onTurnEnd: () => undefined },
    dir,
    isFlagEnabled: () => true,
    readState: () => ({ prefs: { browserTurnTrace: true } }),
    browserGrants: { riskOf: () => ({ level: 'normal' }) },
    broadcastAll: () => undefined,
    electron: {} as any,
  });
  let destroyed: (() => void) | null = null;
  const e = { sender: { id: 7, once: (_ev: string, fn: () => void) => (destroyed = fn) } };
  handlers['browser:watchTrace'](e, 'c1', '2026-01-01T00-00-00-000Z');
  assert.deepEqual([...wired.watched.values()], [path.join(dir, 'browser-traces', 'c1', '2026-01-01T00-00-00-000Z')]);
  (destroyed as any)();
  assert.equal(wired.watched.size, 0);
  handlers['browser:watchTrace'](e, 'c1', '2026-01-01T00-00-00-000Z');
  handlers['browser:watchTrace'](e, 'c1', null);
  assert.equal(wired.watched.size, 0);
  // no sender, a bad chat id: nothing is held
  handlers['browser:watchTrace']({}, 5, 'x');
  assert.equal(wired.watched.size, 0);
  handlers['browser:watchTrace'](undefined, 'c1', 'x');
  assert.equal(wired.watched.size, 1);
});
