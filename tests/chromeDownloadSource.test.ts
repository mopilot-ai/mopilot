// Where an agent's Chrome download is read from (chrome-extension/src/downloadSource.mjs): a GET answer through the tab's debugger with the frame's cookies, or a file the page made through its own fetch, refused when it can't be read again as it came.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64, handTimers } from './support/chrome-download-kit.ts';

const { openSource, CHUNK, OPEN_MS }: any = await import('../electron/chrome-extension/src/downloadSource.mjs');

test('openSource: an http(s) download streams through Network.loadNetworkResource with the frame cookies; refusals open nothing', async () => {
  const calls: any[] = [];
  let reads = 0;
  const cdp = async (tabId: number, method: string, params: any) => {
    calls.push([tabId, method, params]);
    if (method === 'Network.loadNetworkResource')
      return { resource: { success: true, httpStatusCode: 200, stream: 'S1', headers: { 'content-length': '6' } } };
    if (method === 'IO.read')
      return reads++ ? { data: 'def', base64Encoded: false, eof: true } : { data: b64('abc'), base64Encoded: true, eof: false };
    return {};
  };
  const s = await openSource({ cdp }, { tabId: 7, frameId: 'F', url: 'https://a.example/f.mp4' });
  assert.equal(s.size, 6);
  assert.deepEqual(calls[0], [
    7,
    'Network.loadNetworkResource',
    { frameId: 'F', url: 'https://a.example/f.mp4', options: { disableCache: false, includeCredentials: true } },
  ]);
  assert.deepEqual(await s.read(), { data: b64('abc'), base64: true, eof: false });
  assert.deepEqual(await s.read(), { data: 'def', base64: false, eof: true });
  assert.deepEqual(calls[1], [7, 'IO.read', { handle: 'S1', size: CHUNK }]);
  await s.close();
  assert.deepEqual(calls.at(-1), [7, 'IO.close', { handle: 'S1' }]);

  // a failed status: its stream (if any) is closed, nothing opens
  const closed: any[] = [];
  const refused = async (_t: number, method: string, params: any) => {
    if (method === 'IO.close') return void closed.push(params.handle);
    return { resource: { success: false, httpStatusCode: 403, stream: 'S2' } };
  };
  assert.equal(await openSource({ cdp: refused }, { tabId: 7, frameId: 'F', url: 'https://a.example/x' }), null);
  assert.deepEqual(closed, ['S2']);
  // no stream at all, an empty answer, and no Content-Length (size unknown)
  assert.equal(
    await openSource({ cdp: async () => ({ resource: { success: false } }) }, { tabId: 7, frameId: 'F', url: 'http://a/x' }),
    null,
  );
  assert.equal(await openSource({ cdp: async () => undefined }, { tabId: 7, frameId: 'F', url: 'http://a/x' }), null);
  const unsized = await openSource(
    { cdp: async () => ({ resource: { success: true, stream: 'S3', headers: { 'Content-Length': 'x' } } }) },
    { tabId: 7, frameId: 'F', url: 'http://a/x' },
  );
  assert.equal(unsized.size, 0);
  const noHeaders = await openSource(
    { cdp: async (_t: number, m: string) => (m === 'IO.read' ? {} : { resource: { success: true, stream: 'S4' } }) },
    { tabId: 7, frameId: 'F', url: 'http://a/x' },
  );
  assert.equal(noHeaders.size, 0);
  assert.deepEqual(await noHeaders.read(), { data: '', base64: false, eof: false });
  // a refused answer whose stream can't be closed either: rejects (the caller logs it, and Chrome's download goes on)
  const unclosable = async (_t: number, method: string) => {
    if (method === 'IO.close') throw new Error('no such stream');
    return { resource: { success: false, httpStatusCode: 500, stream: 'S5' } };
  };
  await assert.rejects(openSource({ cdp: unclosable }, { tabId: 7, frameId: 'F', url: 'https://a.example/x' }), /no such stream/);
  // the answer's type against the one Chrome found: the same (any header case, parameters aside) opens, another doesn't
  const typed = (type: string) => async (_t: number, m: string, p: any) =>
    m === 'IO.close' ? void closed.push(p.handle) : { resource: { success: true, stream: 'T', headers: { 'Content-Type': type } } };
  assert.ok(await openSource({ cdp: typed('Video/MP4; codecs=x') }, { tabId: 7, frameId: 'F', url: 'https://a/f', mime: 'video/mp4' }));
  assert.equal(
    await openSource({ cdp: typed('text/html; charset=utf-8') }, { tabId: 7, frameId: 'F', url: 'https://a/f', mime: 'video/mp4' }),
    null,
  );
  assert.equal(closed.at(-1), 'T');
  assert.ok(
    await openSource({ cdp: typed('') }, { tabId: 7, frameId: 'F', url: 'https://a/f', mime: 'video/mp4' }),
    'no type: nothing to compare',
  );
  assert.ok(await openSource({ cdp: typed('text/html') }, { tabId: 7, frameId: 'F', url: 'https://a/f' }), 'Chrome named no type');
  // an address it can't load (ftp, file, chrome) opens nothing and asks nothing
  let asked = 0;
  assert.equal(await openSource({ cdp: async () => (asked++, {}) }, { tabId: 7, frameId: 'F', url: 'ftp://a/x' }), null);
  assert.equal(asked, 0);
});

test('openSource: opening and reading are bounded in time; a refused command rejects', async () => {
  const t = handTimers();
  const pending = openSource({ cdp: () => new Promise(() => undefined), timers: t }, { tabId: 1, frameId: 'F', url: 'https://a/x' });
  await t.run();
  await assert.rejects(pending, /timed out/);
  await assert.rejects(
    openSource({ cdp: async () => Promise.reject(new Error('Not allowed')) }, { tabId: 1, frameId: 'F', url: 'https://a/x' }),
    /Not allowed/,
  );
  assert.equal(OPEN_MS > 0, true);
  // the real clock by default
  const s = await openSource(
    { cdp: async () => ({ resource: { success: true, stream: 'S' } }) },
    { tabId: 1, frameId: 'F', url: 'https://a/x' },
  );
  assert.equal(s.size, 0);
});

test('openSource: a blob: or data: download is read by the page in an isolated world of its frame, one base64 slice at a time', async () => {
  const blob = new Uint8Array(CHUNK + 5).fill(65);
  const evals: string[] = [];
  const cdp = async (_t: number, method: string, params: any) => {
    if (method === 'Page.createIsolatedWorld') {
      assert.deepEqual(params, { frameId: 'F', worldName: 'mopilot-download' });
      return { executionContextId: 9 };
    }
    assert.equal(method, 'Runtime.evaluate');
    assert.equal(params.contextId, 9);
    assert.equal(params.awaitPromise, true);
    evals.push(params.expression);
    if (params.expression.includes('fetch(')) return { result: { value: blob.length } };
    const m = /slice\((\d+), (\d+)\)/.exec(params.expression);
    if (m) return { result: { value: Buffer.from(blob.subarray(Number(m[1]), Number(m[2]))).toString('base64') } };
    return { result: {} };
  };
  const s = await openSource({ cdp }, { tabId: 7, frameId: 'F', url: 'blob:https://a.example/123' });
  assert.equal(s.size, CHUNK + 5);
  assert.match(evals[0], /fetch\("blob:https:\/\/a\.example\/123"\)/);
  const one = await s.read();
  assert.equal(Buffer.from(one.data, 'base64').length, CHUNK);
  assert.equal(one.eof, false);
  const two = await s.read();
  assert.equal(Buffer.from(two.data, 'base64').length, 5);
  assert.equal(two.eof, true);
  await s.close();
  assert.match(evals.at(-1) as string, /delete/);

  // the page's fetch failing, no isolated world, a size that is no size, and an empty value: nothing opens or reads
  const throwing = async (_t: number, method: string) =>
    method === 'Page.createIsolatedWorld'
      ? { executionContextId: 1 }
      : { exceptionDetails: { exception: { description: 'TypeError: Failed to fetch' } } };
  await assert.rejects(openSource({ cdp: throwing }, { tabId: 7, frameId: 'F', url: 'data:text/plain,hi' }), /Failed to fetch/);
  const textOnly = async (_t: number, method: string) =>
    method === 'Page.createIsolatedWorld' ? { executionContextId: 1 } : { exceptionDetails: { text: 'Uncaught' } };
  await assert.rejects(openSource({ cdp: textOnly }, { tabId: 7, frameId: 'F', url: 'data:,x' }), /Uncaught/);
  assert.equal(await openSource({ cdp: async () => ({}) }, { tabId: 7, frameId: 'F', url: 'blob:https://a/1' }), null);
  const badSize = async (_t: number, method: string) =>
    method === 'Page.createIsolatedWorld' ? { executionContextId: 1 } : { result: { value: -1 } };
  assert.equal(await openSource({ cdp: badSize }, { tabId: 7, frameId: 'F', url: 'blob:https://a/1' }), null);
  const empty = async (_t: number, method: string, p: any) =>
    method === 'Page.createIsolatedWorld'
      ? { executionContextId: 1 }
      : p.expression.includes('fetch(')
        ? { result: { value: 0 } }
        : undefined;
  const e = await openSource({ cdp: empty }, { tabId: 7, frameId: 'F', url: 'blob:https://a/1' });
  assert.deepEqual(await e.read(), { data: '', base64: true, eof: true });
});
