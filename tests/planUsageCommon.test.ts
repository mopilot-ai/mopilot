// What the basic-tier plan usage readers share (electron/harness/planUsage/common.cjs): numbers and resets read
// leniently, window names by length, a capped JSON file read and a JSON request that never passes on what it carried.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const c = createRequire(import.meta.url)('../electron/harness/planUsage/common.cjs');
const NOW = Date.parse('2026-11-29T12:00:00Z');

test('numbers, text and resets are read leniently, and a reset implausibly far is not believed', () => {
  assert.equal(c.num(3), 3);
  assert.equal(c.num('4.5'), 4.5);
  assert.equal(c.num('  '), null);
  assert.equal(c.num('x'), null);
  assert.equal(c.num(Number.POSITIVE_INFINITY), null);
  assert.equal(c.num(null), null);
  assert.equal(c.text('  a '), 'a');
  assert.equal(c.text(' '), null);
  assert.equal(c.text(3), null);
  assert.equal(c.isRecord({}), true);
  assert.equal(c.isRecord([]), false);
  assert.equal(c.isRecord(null), false);
  assert.equal(c.resetSec(NOW + 60_000, NOW), (NOW + 60_000) / 1000);
  assert.equal(c.resetSec('2026-11-29T13:00:00Z', NOW), Date.parse('2026-11-29T13:00:00Z') / 1000);
  assert.equal(c.resetSec('', NOW), null);
  assert.equal(c.resetSec('soon', NOW), null);
  assert.equal(c.resetSec(0, NOW), null);
  assert.equal(c.resetSec(NOW + c.MAX_RESET_MS + 1, NOW), null);
  assert.equal(c.resetSec(null, NOW), null);
});

test('a window is named by its length and its percent is kept within 0-100', () => {
  assert.deepEqual(
    [null, 0, -1, 45, 300, 600, 2880, 10_080, 43_200].map((m) => c.windowName(m)),
    ['Limit', 'Limit', 'Limit', '45m', '5h', '10h', '2d', 'Weekly', 'Monthly'],
  );
  assert.deepEqual(c.window(120, 300, NOW + 3_600_000, NOW), { label: '5h', usedPercent: 100, resetsAt: (NOW + 3_600_000) / 1000 });
  assert.deepEqual(c.window(-5, 10_080, null, NOW), { label: 'Weekly', usedPercent: 0, resetsAt: null });
  assert.deepEqual(c.unavailable('why'), { state: 'unavailable', reason: 'why' });
  assert.deepEqual(c.failed('oops'), { state: 'error', reason: 'oops' });
});

test("a JSON file reads as its value, missing when it isn't there, and an error otherwise", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-usage-common-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'ok.json'), '{"a":1}');
  fs.writeFileSync(path.join(dir, 'bad.json'), '{');
  fs.writeFileSync(path.join(dir, 'big.json'), `"${'x'.repeat(1_000_001)}"`);
  fs.writeFileSync(path.join(dir, 'file'), '');
  assert.deepEqual(await c.readJsonFile(path.join(dir, 'ok.json')), { status: 'ok', value: { a: 1 } });
  assert.deepEqual(await c.readJsonFile(path.join(dir, 'none.json')), { status: 'missing' });
  assert.deepEqual(await c.readJsonFile(path.join(dir, 'file', 'x.json')), { status: 'missing' });
  assert.deepEqual(await c.readJsonFile(path.join(dir, 'bad.json')), { status: 'error' });
  assert.deepEqual(await c.readJsonFile(path.join(dir, 'big.json')), { status: 'error' });
  // a folder can't be read as a file
  assert.deepEqual(await c.readJsonFile(dir), { status: 'error' });
  assert.deepEqual(await c.readTextFile(path.join(dir, 'ok.json')), { status: 'ok', text: '{"a":1}' });
  assert.deepEqual(await c.readTextFile(path.join(dir, 'none')), { status: 'missing' });
  assert.deepEqual(await c.readTextFile(dir), { status: 'error' });
  assert.deepEqual([c.parseJson('[1]'), c.parseJson('{')], [[1], null]);
});

const res = (status: number, body: string, type = 'application/json') => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => body,
  headers: { get: (k: string) => (k === 'content-type' ? type : null) },
});

test('a request sends Accept with its headers and a deadline, and reads JSON, HTML and other bodies', async () => {
  const seen: any[] = [];
  const fetch = async (url: string, init: any) => (seen.push([url, init]), res(200, '{"x":1}'));
  assert.deepEqual(await c.getJson(fetch, 'https://u', { Authorization: 'Bearer k' }), {
    status: 200,
    ok: true,
    body: { x: 1 },
    html: false,
  });
  assert.equal(seen[0][1].headers.Accept, 'application/json');
  assert.equal(seen[0][1].headers.Authorization, 'Bearer k');
  assert.ok(seen[0][1].signal instanceof AbortSignal);
  assert.deepEqual(await c.getJson(async () => res(200, '<html>', 'text/html'), 'u', {}), {
    status: 200,
    ok: true,
    body: null,
    html: true,
  });
  assert.deepEqual(await c.getJson(async () => res(500, ''), 'u', {}), { status: 500, ok: false, body: null, html: false });
  const big = `"${'x'.repeat(1_000_001)}"`;
  assert.equal((await c.getJson(async () => res(200, big), 'u', {})).body, null);
  const noType = { ...res(200, '{}'), headers: { get: () => null } };
  assert.equal((await c.getJson(async () => noType, 'u', {})).html, false);
  const unreadable = { ...res(200, ''), text: async () => Promise.reject(new Error('stream')) };
  assert.equal((await c.getJson(async () => unreadable, 'u', {})).body, null);
});

test("a request that doesn't complete rejects with a fixed message, never what it carried", async () => {
  const timeout = Object.assign(new Error('Bearer secret timed out'), { name: 'TimeoutError' });
  await assert.rejects(
    c.getJson(async () => Promise.reject(timeout), 'u', {}),
    (e: Error) => e.message === 'The usage request timed out',
  );
  await assert.rejects(
    c.getJson(async () => Promise.reject(new Error('Bearer secret refused')), 'u', {}),
    (e: Error) => e.message === 'The usage request did not complete',
  );
  await assert.rejects(
    c.getJson(async () => Promise.reject(null), 'u', {}),
    /did not complete/,
  );
});
