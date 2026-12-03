// Holding Chrome's file-name step for an agent's download (chrome-extension/src/downloads.mjs): read and sent to MoPilot, Chrome's copy dropped only once MoPilot says it has the file; else Chrome's download goes on, and a Save dialog left waiting is reported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeChromeApi } from './support/chrome-extension-kit.ts';
import { until } from './support/chrome-relay-kit.ts';
import { b64, flush, handTimers } from './support/chrome-download-kit.ts';

const { Downloads, WAIT_MS, MAX_BUFFERED, VERDICT_MS }: any = await import('../electron/chrome-extension/src/downloads.mjs');
const protocol: any = await import('../electron/chrome-extension/src/protocol.mjs');

/* ---------- extension: holding Chrome's file-name step ---------- */

function saver(o: any = {}) {
  const chrome: any = fakeChromeApi();
  const sent: any[] = [];
  const logged: string[] = [];
  const timers = handTimers();
  const owners = new Map<number, string>([[7, 'chat-a']]);
  const d = new Downloads({
    chrome,
    owner: (tabId: number) => owners.get(tabId),
    send: (m: any) => sent.push(m),
    log: (what: string) => logged.push(what),
    saves: () => true,
    timers,
    ...o,
  });
  // a link the agent clicked: its tab reports the GET, then the download
  const begin = (id: number, url = 'https://a.example/f.mp4', method = 'GET') => {
    d.cdp({ tabId: 7 }, 'Network.requestWillBeSent', { request: { url, method } });
    d.cdp({ tabId: 7 }, 'Page.downloadWillBegin', { url, frameId: 'F', suggestedFilename: 'f.mp4' });
    d.created({ id, url, state: 'in_progress', filename: '', mime: 'video/mp4' });
  };
  const states = () => sent.map((m) => m.params[0].state);
  return { chrome, sent, logged, timers, d, begin, states, owners };
}

/** A tab's debugger serving `bytes` as one stream, `chunk` bytes per read. */
function streaming(bytes: Buffer, chunk = 4) {
  let at = 0;
  return async (_t: number, method: string) => {
    if (method === 'Network.loadNetworkResource')
      return { resource: { success: true, stream: 'S', headers: { 'content-length': String(bytes.length) } } };
    if (method === 'IO.read') {
      const part = bytes.subarray(at, at + chunk);
      at += part.length;
      return { data: part.toString('base64'), base64Encoded: true, eof: at >= bytes.length };
    }
    return {};
  };
}

test('extension downloads: a download of a chat tab is read and sent to MoPilot while Chrome waits, then Chrome copy is cancelled and erased (no Save dialog)', async () => {
  const { chrome, sent, d, begin, states } = saver({ cdp: streaming(Buffer.from('0123456789')) });
  begin(1);
  let suggested = 0;
  const held = d.determining(
    { id: 1, url: 'https://a.example/f.mp4', filename: '/Users/u/Downloads/f.mp4', mime: 'video/mp4' },
    () => suggested++,
  );
  assert.equal(held, true, 'the listener tells Chrome to wait');
  await until(() => states().includes('saved'));
  await flush();
  assert.deepEqual(states(), ['in_progress', 'saving', 'data', 'data', 'data', 'saved']);
  const saving = sent[1].params[0];
  assert.equal(saving.filename, 'f.mp4');
  assert.equal(saving.totalBytes, 10);
  assert.equal(sent[1].chat, 'chat-a');
  assert.equal(
    Buffer.concat(sent.filter((m) => m.params[0].state === 'data').map((m) => Buffer.from(m.params[0].data, 'base64'))).toString(),
    '0123456789',
  );
  // Chrome's copy stays until MoPilot says it has the file; another chat's word, or another id, settles nothing
  const cancels = () => chrome.log.filter((c: any[]) => c[0] === 'downloads.cancel' || c[0] === 'downloads.erase');
  assert.deepEqual(cancels(), []);
  d.verdict('chat-b', { id: 1, ok: true });
  d.verdict('chat-a', { id: 99, ok: true });
  d.verdict('chat-a', undefined);
  await flush();
  assert.deepEqual(cancels(), []);
  d.verdict('chat-a', { id: 1, ok: true });
  await until(() => cancels().length === 2);
  assert.equal(suggested, 0, 'Chrome never names the file, so it never asks where to save it');
  assert.deepEqual(cancels(), [
    ['downloads.cancel', 1],
    ['downloads.erase', { id: 1 }],
  ]);
  assert.equal(d.tracked.has(1), false);
  // Chrome's report of its cancelled copy goes to nobody
  await d.changed({ id: 1, state: { current: 'interrupted' } });
  assert.equal(sent.length, 6);
});

test('extension downloads: MoPilot saying it could not write the file, or not answering, leaves Chrome download to go on', async () => {
  for (const settle of ['refused', 'silent', 'gone'] as const) {
    const s = saver({ cdp: streaming(Buffer.from('abc')) });
    s.begin(1);
    let suggested = 0;
    s.d.determining({ id: 1, url: 'https://a.example/f.mp4', mime: 'video/mp4' }, () => suggested++);
    await until(() => s.states().includes('saved'));
    if (settle === 'refused') s.d.verdict('chat-a', { id: 1, ok: false });
    else if (settle === 'silent')
      await s.timers.run(); // VERDICT_MS passes
    else {
      // Chrome ended the download meanwhile: a late "written" cancels nothing
      const t = s.d.tracked.get(1);
      s.d.verdict('chat-a', { id: 1, ok: true });
      s.d.tracked.set(1, { ...t });
    }
    await until(() => suggested === 1);
    assert.equal(
      s.chrome.log.some((c: any[]) => c[0] === 'downloads.cancel'),
      false,
      `${settle}: Chrome's copy kept`,
    );
  }
  assert.ok(VERDICT_MS >= 10_000);
  // Chrome ended the download while the word was on its way: the word still settles it at once (no 30 s wait)
  const e = saver({ cdp: streaming(Buffer.from('abc')) });
  e.begin(2);
  let n = 0;
  e.d.determining({ id: 2, url: 'https://a.example/f.mp4', mime: 'video/mp4' }, () => n++);
  await until(() => e.states().includes('saved'));
  e.d.tracked.delete(2);
  e.d.verdict('chat-b', { id: 2, ok: true });
  await flush();
  assert.equal(n, 0, "another chat's word settles nothing");
  e.d.verdict('chat-a', { id: 2, ok: true });
  await until(() => n === 1);
  assert.equal(
    e.chrome.log.some((c: any[]) => c[0] === 'downloads.cancel'),
    false,
  );
});

test('extension downloads: only a GET answer or a file the page made is read again; a POST answer, or one whose method is unknown, goes on in Chrome', async () => {
  for (const [url, method, taken] of [
    ['https://a.example/export', 'POST', false],
    ['https://a.example/export', '', false],
    ['blob:https://a.example/1', '', true],
    ['data:text/plain,hi', '', true],
  ] as const) {
    const cdp = async (_t: number, m: string) =>
      m === 'Page.createIsolatedWorld' ? { executionContextId: 1 } : m === 'Runtime.evaluate' ? { result: { value: 0 } } : {};
    const s = saver({ cdp });
    if (method) s.begin(1, url, method);
    else {
      s.d.cdp({ tabId: 7 }, 'Page.downloadWillBegin', { url, frameId: 'F' });
      s.d.created({ id: 1, url });
    }
    let n = 0;
    assert.equal(
      s.d.determining({ id: 1, url }, () => n++),
      taken,
      `${method || 'no method'} ${url}`,
    );
  }
  // an item Chrome names no address for opens nothing: Chrome's download goes on
  const nameless = saver({ cdp: streaming(Buffer.from('x')) });
  nameless.begin(5);
  let k = 0;
  nameless.d.determining({ id: 5 }, () => k++);
  await until(() => k === 1);
  assert.deepEqual(nameless.states(), ['in_progress']);
  // the remembered methods are capped, oldest first; a request seen again moves to the end
  const s = saver();
  for (let i = 0; i < 205; i++) s.d.cdp({ tabId: 7 }, 'Network.requestWillBeSent', { request: { url: `https://a/${i}`, method: 'GET' } });
  s.d.cdp({ tabId: 7 }, 'Network.requestWillBeSent', { request: { url: 'https://a/10', method: 'POST' } });
  assert.equal(s.d.methods.size, 200);
  assert.equal(s.d.methods.has('7 https://a/0'), false);
  assert.equal([...s.d.methods.keys()].at(-1), '7 https://a/10');
  assert.equal(s.d.methods.get('7 https://a/10'), 'POST');
  // a request event without an address, or with no method, records what it can
  s.d.cdp({ tabId: 7 }, 'Network.requestWillBeSent', { request: {} });
  s.d.cdp({ tabId: 7 }, 'Network.requestWillBeSent', { request: { url: 'https://a/m' } });
  assert.equal(s.d.methods.get('7 https://a/m'), '');
});

test('extension downloads: one the user began, one MoPilot does not save, or one without a frame goes on in Chrome at once', async () => {
  // not a chat tab's download
  const a = saver({ cdp: streaming(Buffer.from('x')) });
  let n = 0;
  assert.equal(
    a.d.determining({ id: 50, url: 'https://u.example/own.pdf' }, () => n++),
    false,
  );
  assert.equal(
    a.d.determining(null, () => n++),
    false,
  );
  assert.equal(n, 2);
  assert.equal(a.sent.length, 0);
  // an older MoPilot (no save capability), or no debugger access: Chrome's download, watched for its dialog
  for (const o of [
    { saves: () => false, cdp: streaming(Buffer.from('x')) },
    { saves: undefined, cdp: streaming(Buffer.from('x')) },
    { cdp: undefined },
  ]) {
    const b = saver(o);
    b.begin(2);
    let m = 0;
    assert.equal(
      b.d.determining({ id: 2, url: 'https://a.example/f.mp4' }, () => m++),
      false,
    );
    assert.equal(m, 1);
    assert.deepEqual(b.states(), ['in_progress']);
  }
  // a begin event without its frame can't be fetched for that frame
  const c = saver({ cdp: streaming(Buffer.from('x')) });
  c.d.cdp({ tabId: 7 }, 'Page.downloadWillBegin', { url: 'https://a.example/g' });
  c.d.created({ id: 3, url: 'https://a.example/g' });
  let k = 0;
  assert.equal(
    c.d.determining({ id: 3, url: 'https://a.example/g' }, () => k++),
    false,
  );
  assert.equal(k, 1);
});

test('extension downloads: a download Chrome took over that still has no file name after WAIT_MS is reported waiting on its Save dialog', async () => {
  const refused = async () => ({ resource: { success: false, httpStatusCode: 403 } });
  const { chrome, d, begin, timers, states, logged } = saver({ cdp: refused });
  begin(4);
  let suggested = 0;
  assert.equal(
    d.determining({ id: 4, url: 'https://a.example/f.mp4', filename: '/D/f.mp4' }, () => suggested++),
    true,
  );
  await until(() => suggested === 1);
  assert.deepEqual(states(), ['in_progress'], 'nothing was read: no save steps');
  // Chrome's dialog is up: in progress, no file name
  chrome.downloads.items.set(4, { id: 4, url: 'https://a.example/f.mp4', state: 'in_progress', filename: '' });
  await timers.run();
  assert.deepEqual(states(), ['in_progress', 'waiting']);
  assert.ok(WAIT_MS > 0);
  // the user answered: the file name comes, then the end, as before
  chrome.downloads.items.set(4, { id: 4, url: 'https://a.example/f.mp4', state: 'in_progress', filename: '/D/f.mp4' });
  await d.changed({ id: 4, filename: { current: '/D/f.mp4' } });
  chrome.downloads.items.set(4, { id: 4, url: 'https://a.example/f.mp4', state: 'complete', filename: '/D/f.mp4' });
  await d.changed({ id: 4, state: { current: 'complete' } });
  assert.deepEqual(states(), ['in_progress', 'waiting', 'in_progress', 'complete']);

  // one Chrome named at once (no dialog), one that ended, one gone from Chrome, and a failed read: no waiting report
  for (const item of [{ state: 'in_progress', filename: '/D/g' }, { state: 'interrupted', filename: '' }, null]) {
    const s = saver({ cdp: refused });
    s.begin(5);
    s.d.determining({ id: 5, url: 'https://a.example/f.mp4' }, () => undefined);
    await until(() => s.timers !== undefined);
    await flush();
    if (item) s.chrome.downloads.items.set(5, { id: 5, ...item });
    await s.timers.run();
    assert.equal(s.states().includes('waiting'), false);
  }
  const f = saver({ cdp: refused });
  f.begin(6);
  f.d.determining({ id: 6, url: 'https://a.example/f.mp4' }, () => undefined);
  await flush();
  f.chrome.fail['downloads.search'] = new Error('gone');
  await f.timers.run();
  assert.deepEqual(f.logged, ['read a download']);
  // it ended before the check: nothing to say
  const g = saver({ cdp: refused });
  g.begin(7);
  g.d.determining({ id: 7, url: 'https://a.example/f.mp4' }, () => undefined);
  await flush();
  g.d.tracked.delete(7);
  await g.timers.run();
  assert.deepEqual(g.states(), ['in_progress']);
  assert.deepEqual(logged, []);
});

test('extension downloads: a source that fails to open or to read midway gives the download back to Chrome', async () => {
  // opening throws (a refused command): logged, Chrome goes on, no save steps
  const a = saver({ cdp: async () => Promise.reject(new Error('Not allowed')) });
  a.begin(1);
  let n = 0;
  a.d.determining({ id: 1, url: 'https://a.example/f.mp4' }, () => n++);
  await until(() => n === 1);
  assert.deepEqual(a.logged, ['open a download through the tab']);
  assert.deepEqual(a.states(), ['in_progress']);
  // a read fails after a slice went: MoPilot drops what it wrote, Chrome goes on
  let reads = 0;
  const midway = async (_t: number, method: string) => {
    if (method === 'Network.loadNetworkResource') return { resource: { success: true, stream: 'S' } };
    if (method === 'IO.read') {
      if (reads++) throw new Error('detached');
      return { data: b64('ab'), base64Encoded: true, eof: false };
    }
    if (method === 'IO.close') throw new Error('no such stream');
    return {};
  };
  const b = saver({ cdp: midway });
  b.begin(2);
  let m = 0;
  b.d.determining({ id: 2, url: 'https://a.example/f.mp4' }, () => m++);
  await until(() => m === 1);
  assert.deepEqual(b.states(), ['in_progress', 'saving', 'data', 'save_failed']);
  assert.deepEqual(b.logged, ['read a download through the tab', 'close a download source']);
  assert.equal(b.d.tracked.has(2), true, 'still Chrome download, still reported');
  assert.equal(
    b.chrome.log.some((c: any[]) => c[0] === 'downloads.cancel'),
    false,
  );
  // MoPilot's connection went (no more saving) between slices
  let on = true;
  // the socket is full once a slice went, so reading pauses there until the timers run
  const box: any = {};
  const c = saver({
    cdp: streaming(Buffer.from('0123456789')),
    saves: () => on,
    buffered: () => (on && box.c?.states().includes('data') ? MAX_BUFFERED + 1 : 0),
  });
  box.c = c;
  c.begin(3);
  let k = 0;
  c.d.determining({ id: 3, url: 'https://a.example/f.mp4' }, () => k++);
  await until(() => c.states().includes('data'));
  on = false;
  await c.timers.run();
  await until(() => k === 1);
  assert.equal(c.states().at(-1), 'save_failed');
});

test('extension downloads: the download ending while its source opens, and Chrome refusing the cancel', async () => {
  // it ended (Chrome's own report) while the source opened: the source is closed, Chrome's goes on
  let open: (v: any) => void = () => undefined;
  const closes: string[] = [];
  const slow = (_t: number, method: string, p: any) => {
    if (method === 'IO.close') return Promise.resolve(void closes.push(p.handle));
    return new Promise((r) => (open = r));
  };
  const a = saver({ cdp: slow });
  a.begin(1);
  let n = 0;
  a.d.determining({ id: 1, url: 'https://a.example/f.mp4' }, () => n++);
  await flush();
  a.d.tracked.delete(1);
  open({ resource: { success: true, stream: 'S9' } });
  await until(() => n === 1);
  assert.deepEqual(closes, ['S9']);
  // ... and a source whose close fails then
  const b = saver({
    cdp: async (_t: number, method: string) => {
      if (method === 'IO.close') throw new Error('gone');
      return { resource: { success: true, stream: 'S' } };
    },
  });
  b.begin(2);
  b.d.tracked.set(2, { ...b.d.tracked.get(2) });
  const t = b.d.tracked.get(2);
  let m = 0;
  b.d.determining({ id: 2, url: 'https://a.example/f.mp4' }, () => m++);
  b.d.tracked.set(2, { ...t });
  await until(() => m === 1);
  assert.deepEqual(b.logged, ['close a download source']);
  // all of it went, but Chrome refuses to cancel its copy: logged, still saved (no dialog: it was never named)
  const c = saver({ cdp: streaming(Buffer.from('ok')) });
  c.chrome.fail['downloads.cancel'] = new Error('Download must be in progress');
  c.begin(3);
  let k = 0;
  c.d.determining({ id: 3, url: 'https://a.example/f.mp4', filename: '' }, () => k++);
  await until(() => c.states().includes('saved'));
  c.d.verdict('chat-a', { id: 3, ok: true });
  await until(() => c.logged.length === 1);

  assert.equal(k, 0);
  assert.deepEqual(c.logged, ["cancel Chrome's copy of a saved download"]);
  // a nameless item falls back to its address for the name on main's side: the extension sends ''
  assert.equal(c.sent[1].params[0].filename, '');
});

test('extension downloads: reading pauses while MoPilot has not taken what was sent', async () => {
  let buffered = MAX_BUFFERED + 1;
  const s = saver({ cdp: streaming(Buffer.from('abcd'), 4), buffered: () => buffered });
  s.begin(1);
  s.d.determining({ id: 1, url: 'https://a.example/f.mp4' }, () => undefined);
  await flush();
  await flush();
  assert.deepEqual(s.states(), ['in_progress', 'saving'], 'no slice read while the socket is full');
  buffered = 0;
  await s.timers.run();
  await until(() => s.states().includes('saved'));
  // the real timers when none are given
  const real = new Downloads({ chrome: fakeChromeApi(), owner: () => undefined, send: () => undefined, log: () => undefined });
  assert.equal(real.timers, globalThis);
});

test('extension background: Chrome file-name step reaches the downloads, which read through the tab debugger while MoPilot saves', async (t) => {
  const { startBackground }: any = await import('../electron/chrome-extension/src/background.mjs');
  const { webcrypto } = await import('node:crypto');
  const chrome: any = fakeChromeApi();
  const g = { chrome, WebSocket: class {}, crypto: webcrypto, setTimeout, clearTimeout, setInterval, clearInterval };
  const bg = startBackground(g);
  t.after(() => bg.client.dispose());
  await bg.ready;
  // no socket yet: nothing buffered
  assert.equal(bg.client.buffered(), 0);
  bg.client.ws = { bufferedAmount: 1234 };
  assert.equal(bg.client.buffered(), 1234);
  bg.client.ws = null;
  bg.sessions.owner.set(7, 'chat-a');
  const sent: any[] = [];
  bg.client.send = (m: any) => sent.push(m);
  // a download nobody matched goes on at once
  let suggested = 0;
  const [held] = chrome.downloads.onDeterminingFilename.fire({ id: 1, url: 'https://u.example/own' }, () => suggested++);
  assert.equal(held, false);
  assert.equal(suggested, 1);
  // a chat tab's download while MoPilot saves: read through chrome.debugger on that tab
  bg.client.downloadSaves = true;
  chrome.cdp['Network.loadNetworkResource'] = { resource: { success: true, stream: 'S' } };
  chrome.cdp['IO.read'] = { data: b64('hi'), base64Encoded: true, eof: true };
  chrome.debugger.onEvent.fire({ tabId: 7 }, 'Network.requestWillBeSent', { request: { url: 'https://a.example/f', method: 'GET' } });
  chrome.debugger.onEvent.fire({ tabId: 7 }, 'Page.downloadWillBegin', { url: 'https://a.example/f', frameId: 'F' });
  chrome.downloads.onCreated.fire({ id: 2, url: 'https://a.example/f' });
  const [wait] = chrome.downloads.onDeterminingFilename.fire({ id: 2, url: 'https://a.example/f', filename: '/D/f' }, () => suggested++);
  assert.equal(wait, true);
  await until(() => sent.some((m) => m.params[0].state === 'saved'));
  assert.ok(chrome.log.some((c: any[]) => c[0] === 'debugger.sendCommand' && c[1].tabId === 7 && c[2] === 'Network.loadNetworkResource'));
  // MoPilot's word reaches the downloads through the client (client.mjs): only then does Chrome's copy go
  bg.client.o.downloadSaved('chat-a', { id: 2, ok: true });
  await until(() => chrome.log.some((c: any[]) => c[0] === 'downloads.cancel'));
  assert.equal(suggested, 1);
});

/* ---------- protocol ---------- */

test('protocol: the download-save capability counts only when given once among strings', () => {
  assert.equal(protocol.DOWNLOAD_SAVE_CAPABILITY, 'agent-download-save-v1');
  assert.equal(protocol.hasDownloadSaveCapability([protocol.DOWNLOAD_SAVE_CAPABILITY]), true);
  assert.equal(protocol.hasDownloadSaveCapability([protocol.DOWNLOAD_SAVE_CAPABILITY, protocol.DOWNLOAD_SAVE_CAPABILITY]), false);
  assert.equal(protocol.hasDownloadSaveCapability([1, protocol.DOWNLOAD_SAVE_CAPABILITY]), false);
  assert.equal(protocol.hasDownloadSaveCapability(undefined), false);
  assert.equal(protocol.hasDownloadSaveCapability([]), false);
});
