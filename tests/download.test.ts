// scripts/download.mjs: what is asked again and what ends at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { recorder, tempDir } from './support/scripts-shared-cli.ts';

const { WAITS, download, downloadTo } = await import('../scripts/download.mjs');
const URL = 'https://files.test/model.onnx';
const bytes = { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode('bytes').buffer };
const status = (code: number) => ({ ok: false, status: code });

/** A download whose tries get `answers` in turn (an Error is thrown), with the waits and log lines it made. */
function asked(answers: unknown[], waits?: number[]) {
  const fetchImpl = recorder(async () => {
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const wait = recorder(async () => {});
  const log = recorder();
  const done: Promise<Buffer> = download(URL, { fetchImpl: fetchImpl as any, wait, log, ...(waits && { waits }) });
  return { done, fetchImpl, waited: () => wait.calls.map(([s]: any[]) => s), said: () => log.calls.map(([line]: any[]) => line) };
}

test('the bytes come back, redirects followed, with nothing said', async () => {
  const d = asked([bytes]);
  assert.equal((await d.done).toString(), 'bytes');
  assert.deepEqual(d.fetchImpl.calls, [[URL, { redirect: 'follow' }]]);
  assert.deepEqual([d.waited(), d.said()], [[], []]);
});

test('what no server answered is asked again: a busy or failing server, a lost connection, a body cut short', async () => {
  const lost = Object.assign(new TypeError('fetch failed'), { cause: new Error('read ECONNRESET') });
  const cut = { ok: true, status: 200, arrayBuffer: () => Promise.reject(new TypeError('terminated')) };
  for (const [answer, problem] of [
    [status(503), 'HTTP 503'],
    [status(500), 'HTTP 500'],
    [status(429), 'HTTP 429'],
    [status(408), 'HTTP 408'],
    [lost, 'read ECONNRESET'],
    [cut, 'terminated'],
  ] as const) {
    const d = asked([answer, bytes]);
    assert.equal((await d.done).toString(), 'bytes', problem);
    assert.deepEqual(d.waited(), [2], problem);
    assert.deepEqual(d.said(), [`${URL}: ${problem}, trying again in 2 s`]);
  }
});

test('a refusal ends at once: asking again would get the same answer', async () => {
  for (const code of [404, 403, 401]) {
    const d = asked([status(code), bytes]);
    await assert.rejects(d.done, { message: `${URL}: HTTP ${code}` });
    assert.deepEqual([d.fetchImpl.calls.length, d.waited()], [1, []]);
  }
});

test('a server that never answers is given up after about a minute, with its last answer', async () => {
  const d = asked([status(503), status(503), status(503), status(503), status(502), bytes]);
  await assert.rejects(d.done, { message: `${URL}: HTTP 502` });
  assert.deepEqual(d.waited(), WAITS);
  assert.equal(
    WAITS.reduce((sum, s) => sum + s, 0),
    52,
  );
});

test('the wait between two tries is real', async () => {
  const answers = [status(503), bytes];
  const started = performance.now();
  await download(URL, { fetchImpl: (async () => answers.shift()) as any, waits: [0.05], log: () => {} });
  assert.ok(performance.now() - started >= 45);
});

test('Electron’s zip goes through it into a file, in a folder made for it, and is asked for again too', async (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.mock.method(console, 'log', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const answers = [status(503), bytes];
  const fetched = t.mock.method(globalThis, 'fetch', async () => answers.shift() as any);
  const saved = downloadTo(URL, path.join(dir, 'new', 'electron.zip'));
  await new Promise(setImmediate);
  t.mock.timers.tick(WAITS[0] * 1000);
  await saved;
  assert.equal(fs.readFileSync(path.join(dir, 'new', 'electron.zip'), 'utf8'), 'bytes');
  assert.deepEqual(
    fetched.mock.calls.map((call) => call.arguments[0]),
    [URL, URL],
  );
});
