// opencode's plan usage reader (electron/harness/planUsage/opencode.cjs): the Go key or Console sign-in it asks with
// (opencode 2.x's SQLite, 1.x's auth, the environment), the Go plan's windows, and what a refusal means.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const oc = createRequire(import.meta.url)('../electron/harness/planUsage/opencode.cjs');
const NOW = Date.parse('2026-11-29T12:00:00Z');
const ISO = '2026-11-29T15:00:00Z';
const SEC = Date.parse(ISO) / 1000;

const res = (status: number, body: unknown, type = 'application/json') => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  headers: { get: () => type },
});

function data(t: { after: (f: () => void) => void }) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-usage-opencode-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, '.local', 'share', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  return { home, dir };
}

/** An opencode 2.x database at `file` with credential rows [integration, value, active, created]. */
function db(file: string, rows: [string, unknown, number | null, number][], table = true) {
  const d = new DatabaseSync(file);
  if (table) {
    d.exec(
      'CREATE TABLE credential (id text PRIMARY KEY, integration_id text, label text NOT NULL, value text NOT NULL, active integer, time_created integer NOT NULL)',
    );
    rows.forEach(([integration, value, active, created], i) =>
      d
        .prepare('INSERT INTO credential VALUES (?, ?, ?, ?, ?, ?)')
        .run(`c${i}`, integration, 'x', typeof value === 'string' ? value : JSON.stringify(value), active, created),
    );
  } else d.exec('CREATE TABLE other (x)');
  d.close();
}

const ctx = (home: string, fetch: any = null, env: Record<string, string> = {}) => ({
  env,
  home,
  now: () => NOW,
  fetch,
  bin: null,
  run: null,
});
const login = (p: Record<string, unknown> = {}) => ({
  type: 'oauth',
  access: 'console-token',
  expires: NOW + 3_600_000,
  metadata: { server: 'https://opencode.ai/console', orgID: 'org1' },
  ...p,
});

test("a /connect Go key in opencode 2.x's database wins over its Console sign-in", async (t) => {
  const { home, dir } = data(t);
  db(path.join(dir, 'opencode.db'), [
    ['opencode', login(), 1, 2],
    ['opencode-go', { type: 'oauth', access: 'no' }, 1, 1],
    ['opencode-go', 'not json', 1, 1],
    ['opencode-go', '123', 1, 1],
    ['opencode-go', { type: 'key', key: ' go-key ' }, 0, 1],
  ]);
  const open = (f: string) => new DatabaseSync(f, { readOnly: true });
  assert.deepEqual(await oc.credentialOf(ctx(home), open), { credential: { key: 'go-key' }, unreadable: false });
});

test("the active Console sign-in from opencode.ai, with its org, when there's no Go key anywhere", async (t) => {
  const { home, dir } = data(t);
  db(path.join(dir, 'opencode.db'), [
    ['opencode', login({ access: 'older' }), 0, 9],
    ['opencode', login(), 1, 1],
  ]);
  const open = (f: string) => new DatabaseSync(f, { readOnly: true });
  assert.deepEqual(await oc.credentialOf(ctx(home), open), { credential: { key: 'console-token', orgId: 'org1' }, unreadable: false });
  // OPENCODE_API_KEY may be a Zen key: it comes after stored Go keys but before a Console sign-in
  assert.deepEqual(await oc.credentialOf(ctx(home, null, { OPENCODE_API_KEY: ' env ' }), open), {
    credential: { key: 'env' },
    unreadable: false,
  });
});

test('a Console sign-in counts only unexpired, from opencode.ai over https on its own port, and scoped to an org', () => {
  assert.deepEqual(oc.consoleCredential(login(), NOW), { key: 'console-token', orgId: 'org1' });
  assert.equal(oc.consoleCredential(login({ expires: NOW - 1 }), NOW), null);
  assert.deepEqual(oc.consoleCredential(login({ expires: 0 }), NOW), { key: 'console-token', orgId: 'org1' });
  assert.deepEqual(oc.consoleCredential({ type: 'key', key: 'k', metadata: { orgID: 'o' } }, NOW), { key: 'k', orgId: 'o' });
  assert.equal(oc.consoleCredential({ type: 'other', metadata: { orgID: 'o' } }, NOW), null);
  assert.equal(oc.consoleCredential(login({ metadata: { server: 'https://evil.example', orgID: 'o' } }), NOW), null);
  assert.equal(oc.consoleCredential(login({ metadata: { server: 'http://opencode.ai', orgID: 'o' } }), NOW), null);
  assert.equal(oc.consoleCredential(login({ metadata: { server: 'https://opencode.ai:8443', orgID: 'o' } }), NOW), null);
  assert.equal(oc.consoleCredential(login({ metadata: { server: 'not a url', orgID: 'o' } }), NOW), null);
  assert.deepEqual(oc.consoleCredential(login({ metadata: { server: 'https://console.opencode.ai', orgID: 'o' } }), NOW), {
    key: 'console-token',
    orgId: 'o',
  });
  assert.equal(oc.consoleCredential(login({ metadata: { server: 'https://opencode.ai' } }), NOW), null);
  assert.equal(oc.consoleCredential(login({ metadata: 'x' }), NOW), null);
});

test("opencode 1.x's Go key: inline auth first, else auth.json; then the environment", async (t) => {
  const { home, dir } = data(t);
  fs.writeFileSync(path.join(dir, 'auth.json'), JSON.stringify({ 'opencode-go': { type: 'api', key: 'file-key' } }));
  assert.deepEqual(await oc.credentialOf(ctx(home), undefined), { credential: { key: 'file-key' }, unreadable: false });
  const inline = (v: unknown) => ({ OPENCODE_AUTH_CONTENT: typeof v === 'string' ? v : JSON.stringify(v) });
  assert.deepEqual((await oc.credentialOf(ctx(home, null, inline({ 'opencode-go': { type: 'api', key: 'in' } })), undefined)).credential, {
    key: 'in',
  });
  // inline auth that names no Go key is opencode's whole auth: auth.json isn't read
  assert.equal((await oc.credentialOf(ctx(home, null, inline({})), undefined)).credential, null);
  assert.equal((await oc.credentialOf(ctx(home, null, inline([])), undefined)).credential, null);
  assert.deepEqual((await oc.credentialOf(ctx(home, null, inline('{')), undefined)).credential, { key: 'file-key' });
  fs.writeFileSync(path.join(dir, 'auth.json'), JSON.stringify({ 'opencode-go': { type: 'oauth', key: 'x' } }));
  assert.equal((await oc.credentialOf(ctx(home), undefined)).credential, null);
  assert.deepEqual((await oc.credentialOf(ctx(home, null, { OPENCODE_API_KEY: 'e' }), undefined)).credential, { key: 'e' });
});

test("the databases opencode may use: OPENCODE_DB, else its data folder's (opencode.db first); an unreadable one withholds the environment key", async (t) => {
  const { home, dir } = data(t);
  db(path.join(dir, 'opencode_zeta.db'), [], false);
  db(path.join(dir, 'opencode-beta.db'), [['opencode-go', { type: 'key', key: 'beta' }, 1, 1]]);
  db(path.join(dir, 'opencode-alpha.db'), [], false);
  db(path.join(dir, 'opencode.db'), []);
  fs.writeFileSync(path.join(dir, 'notes.txt'), '');
  const opened: string[] = [];
  const open = (f: string) => (opened.push(path.basename(f)), new DatabaseSync(f, { readOnly: true }));
  assert.deepEqual((await oc.credentialOf(ctx(home), open)).credential, { key: 'beta' });
  assert.deepEqual(opened, ['opencode.db', 'opencode_zeta.db', 'opencode-alpha.db', 'opencode-beta.db']);
  const elsewhere = path.join(home, 'chosen.db');
  db(elsewhere, [['opencode-go', { type: 'key', key: 'chosen' }, 1, 1]]);
  assert.deepEqual((await oc.credentialOf(ctx(home, null, { OPENCODE_DB: elsewhere }), open)).credential, { key: 'chosen' });
  // a relative OPENCODE_DB still reads the data folder; :memory: reads none
  assert.deepEqual((await oc.credentialOf(ctx(home, null, { OPENCODE_DB: 'rel.db' }), open)).credential, { key: 'beta' });
  assert.deepEqual(await oc.credentialOf(ctx(home, null, { OPENCODE_DB: ':memory:' }), open), { credential: null, unreadable: false });
  const broken = () => {
    throw new Error('locked');
  };
  assert.deepEqual(await oc.credentialOf(ctx(home, null, { OPENCODE_API_KEY: 'zen' }), broken), { credential: null, unreadable: true });
  // XDG_DATA_HOME moves the data folder
  assert.deepEqual(await oc.credentialOf(ctx(home, null, { XDG_DATA_HOME: path.join(home, 'none') }), open), {
    credential: null,
    unreadable: false,
  });
});

test("Go's usage answer as windows: rolling 5-hour, weekly, monthly", () => {
  assert.deepEqual(
    oc.goWindows({ usage: { rolling: { percent: 12, resetsAt: ISO }, weekly: { percent: 40 }, monthly: { percent: 'x' } } }, NOW),
    [
      { label: '5h', usedPercent: 12, resetsAt: SEC },
      { label: 'Weekly', usedPercent: 40, resetsAt: null },
    ],
  );
  assert.deepEqual(oc.goWindows({ usage: { monthly: { percent: 5 }, rolling: 3 } }, NOW), [
    { label: 'Monthly', usedPercent: 5, resetsAt: null },
  ]);
  assert.deepEqual(oc.goWindows({}, NOW), []);
  assert.deepEqual(oc.goWindows(null, NOW), []);
});

test('a read asks opencode.ai with the credential (and its org), and a refusal says whether there is a Go plan', async (t) => {
  const { home, dir } = data(t);
  const open = (f: string) => new DatabaseSync(f, { readOnly: true });
  const asked: any[] = [];
  let answer: any = res(200, { usage: { rolling: { percent: 30 }, weekly: { percent: 10 } } });
  const fetch = async (url: string, init: any) => (asked.push([url, init.headers]), answer);
  assert.deepEqual(await oc.read(ctx(home, fetch), open), { state: 'unavailable', reason: 'No OpenCode Go plan to meter' });
  assert.equal(asked.length, 0);
  db(path.join(dir, 'opencode.db'), [['opencode', login(), 1, 1]]);
  assert.deepEqual(await oc.read(ctx(home, fetch), open), {
    state: 'success',
    windows: [
      { label: '5h', usedPercent: 30, resetsAt: null },
      { label: 'Weekly', usedPercent: 10, resetsAt: null },
    ],
  });
  assert.deepEqual(asked[0], [
    'https://opencode.ai/zen/go/v1/usage',
    { Accept: 'application/json', Authorization: 'Bearer console-token', 'x-opencode-org-id': 'org1' },
  ]);
  answer = res(403, '');
  assert.deepEqual(await oc.read(ctx(home, fetch), open), { state: 'unavailable', reason: 'No OpenCode Go plan on this account' });
  answer = res(401, { error: { type: 'AuthError' } });
  assert.deepEqual(await oc.read(ctx(home, fetch), open), { state: 'error', reason: 'opencode refused the usage request' });
  answer = res(200, '<html>sign in</html>', 'text/html');
  assert.deepEqual(await oc.read(ctx(home, fetch), open), { state: 'error', reason: 'opencode refused the usage request' });
  answer = res(200, { usage: {} });
  assert.deepEqual(await oc.read(ctx(home, fetch), open), { state: 'error', reason: "The OpenCode Go usage answer wasn't understood" });
  answer = res(500, { error: 'x' });
  assert.deepEqual(await oc.read(ctx(home, fetch), open), { state: 'error', reason: "OpenCode Go's usage service didn't answer" });
  // a Go key: no org header; its entitlement error is no plan, a bare 403 a failed read
  const keyed = { OPENCODE_API_KEY: 'k', OPENCODE_DB: ':memory:' };
  answer = res(400, { error: { type: 'EntitlementError' } });
  assert.deepEqual(await oc.read(ctx(home, fetch, keyed), open), { state: 'unavailable', reason: 'No OpenCode Go plan on this account' });
  assert.equal('x-opencode-org-id' in asked.at(-1)[1], false);
  answer = res(403, '');
  assert.deepEqual(await oc.read(ctx(home, fetch, keyed), open), { state: 'error', reason: "OpenCode Go's usage service didn't answer" });
  // a database that can't be read and nothing else
  const broken = () => {
    throw new Error('locked');
  };
  assert.deepEqual(await oc.read(ctx(home, fetch), broken), { state: 'error', reason: "opencode's sign-in can't be read" });
});

test("by default a read opens opencode's database read only", async (t) => {
  const { home, dir } = data(t);
  db(path.join(dir, 'opencode.db'), [['opencode-go', { type: 'key', key: 'go' }, 1, 1]]);
  const seen: string[] = [];
  const fetch = async (_u: string, init: any) => (seen.push(init.headers.Authorization), res(200, { usage: { weekly: { percent: 1 } } }));
  assert.equal((await oc.read(ctx(home, fetch))).state, 'success');
  assert.deepEqual(seen, ['Bearer go']);
});
