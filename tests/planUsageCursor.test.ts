// Cursor's plan usage reader (electron/harness/planUsage/cursor.cjs): the local IDE or cursor-agent sign-in, the
// dashboard's monthly window, and what an expired, missing or refused sign-in says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';

const cursor = createRequire(import.meta.url)('../electron/harness/planUsage/cursor.cjs');
const NOW = Date.parse('2026-12-01T08:00:00Z');
const SUBJECT = 'auth0|user_1';
const END = '2026-12-30T00:00:00Z';
const SEC = Date.parse(END) / 1000;

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
function token(sub: string = SUBJECT, expires: number | null = NOW / 1000 + 3_600) {
  return `${b64({ alg: 'none' })}.${b64({ sub, ...(expires === null ? {} : { exp: expires }) })}.sig`;
}

const res = (status: number, body: unknown, type = 'application/json') => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  headers: { get: () => type },
});
const never = async () => assert.fail('no request without a usable sign-in');
const ctx = (home: string, fetch: any = null, env: Record<string, string> = {}, platform?: NodeJS.Platform) => ({
  env,
  home,
  now: () => NOW,
  fetch,
  bin: null,
  run: null,
  ...(platform ? { platform } : {}),
});

function home(t: { after: (f: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-usage-cursor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** The app's state database at `dir` with `value` under cursorAuth/accessToken; no row when omitted. */
function stateDbIn(dir: string, value?: string | Buffer) {
  const file = cursor.cursorPaths(dir, process.platform, {}).stateDb;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT)');
  if (value !== undefined) db.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('cursorAuth/accessToken', value);
  db.close();
  return file;
}
function stateDb(t: { after: (f: () => void) => void }, value: string | Buffer) {
  const dir = home(t);
  stateDbIn(dir, value);
  return dir;
}

function authFileIn(dir: string, body: unknown) {
  const file = cursor.cursorPaths(dir, process.platform, {}).authFile;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
  return file;
}
function authFile(t: { after: (f: () => void) => void }, body: unknown) {
  const dir = home(t);
  authFileIn(dir, body);
  return dir;
}

test('a sign-in is its WorkOS subject and expiry; the cookie the dashboard gets is subject::token', () => {
  const raw = token();
  assert.deepEqual(cursor.parseToken(` ${raw}\n`), {
    raw,
    subject: SUBJECT,
    expiresAt: NOW + 3_600_000,
  });
  assert.equal(cursor.parseToken(token(SUBJECT, null))?.expiresAt, null);
  for (const bad of ['', 'x', 'a.b', 'a..c', `e30.${b64({ exp: 1 })}.sig`, `e30.${b64([])}.sig`, 'a.!!!.c'])
    assert.equal(cursor.parseToken(bad), null, bad);
});

test('a token stored as bytes or JSON-quoted is still read; another value is not', (t) => {
  const raw = token();
  const bytes = home(t);
  assert.equal(cursor.tokenFromState(stateDbIn(bytes, Buffer.from(raw))), raw);
  const quoted = home(t);
  assert.equal(cursor.tokenFromState(stateDbIn(quoted, JSON.stringify(raw))), raw);
  const halfQuoted = home(t);
  assert.equal(cursor.tokenFromState(stateDbIn(halfQuoted, '"bad')), null);
  const empty = home(t);
  assert.equal(cursor.tokenFromState(stateDbIn(empty)), null);
  // a cell that is neither text nor bytes isn't a token
  const open = () => ({ prepare: () => ({ get: () => ({ value: 42 }) }), close() {} });
  assert.equal(cursor.tokenFromState('/state.vscdb', open), null);
});

test("the included allowance becomes the plan's monthly window, the dashboard's date and plan naming it", () => {
  assert.deepEqual(
    cursor.usageWindows(
      {
        billingCycleStart: '2026-12-01T00:00:00Z',
        billingCycleEnd: END,
        membershipType: 'pro',
        individualUsage: { plan: { totalPercentUsed: 42 } },
      },
      NOW,
    ),
    {
      windows: [{ label: 'Monthly', usedPercent: 42, resetsAt: SEC }],
      plan: 'pro',
      unlimited: false,
    },
  );
  // no total: used over limit; a team member's `overall` pool when `plan` is absent
  assert.deepEqual(cursor.usageWindows({ individualUsage: { overall: { used: 5, limit: 10 } } }, NOW).windows, [
    { label: 'Monthly', usedPercent: 50, resetsAt: null },
  ]);
  // `plan` reports no usable figure, so the member's `overall` pool answers
  assert.deepEqual(cursor.usageWindows({ individualUsage: { plan: { limit: 0 }, overall: { totalPercentUsed: 7 } } }, NOW).windows, [
    { label: 'Monthly', usedPercent: 7, resetsAt: null },
  ]);
  // epoch seconds and milliseconds both name the reset
  assert.equal(
    cursor.usageWindows(
      {
        billingCycleEnd: SEC,
        individualUsage: { plan: { totalPercentUsed: 1 } },
      },
      NOW,
    ).windows[0].resetsAt,
    SEC,
  );
  assert.equal(
    cursor.usageWindows(
      {
        billingCycleEnd: SEC * 1000,
        individualUsage: { plan: { totalPercentUsed: 1 } },
      },
      NOW,
    ).windows[0].resetsAt,
    SEC,
  );
  assert.deepEqual(cursor.usageWindows({ isUnlimited: true, individualUsage: { plan: { totalPercentUsed: 0 } } }, NOW), {
    windows: [{ label: 'Monthly', usedPercent: 0, resetsAt: null }],
    plan: null,
    unlimited: true,
  });
  assert.deepEqual(cursor.usageWindows({}, NOW), {
    windows: [],
    plan: null,
    unlimited: false,
  });
  assert.deepEqual(cursor.usageWindows('no', NOW), {
    windows: [],
    plan: null,
    unlimited: false,
  });
  // no usable cycle dates fall back to a monthly label; a numeric string is a timestamp too
  assert.equal(
    cursor.usageWindows({ billingCycleStart: END, billingCycleEnd: END, individualUsage: { plan: { totalPercentUsed: 2 } } }, NOW)
      .windows[0].label,
    'Monthly',
  );
  assert.equal(
    cursor.usageWindows({ billingCycleEnd: String(SEC * 1000), individualUsage: { plan: { totalPercentUsed: 2 } } }, NOW).windows[0]
      .resetsAt,
    SEC,
  );
  // a zero limit or no used figure is no window
  assert.deepEqual(cursor.usageWindows({ individualUsage: { plan: { used: 1, limit: 0 } } }, NOW).windows, []);
  assert.deepEqual(cursor.usageWindows({ individualUsage: { plan: { used: 1 } } }, NOW).windows, []);
  assert.deepEqual(cursor.usageWindows({ individualUsage: { plan: { limit: 10 } } }, NOW).windows, []);
  // an unreadable or blank date is no cycle; a very short cycle keeps a one-minute label
  for (const billingCycleEnd of ['  ', 'nope']) {
    assert.equal(
      cursor.usageWindows({ billingCycleEnd, individualUsage: { plan: { totalPercentUsed: 1 } } }, NOW).windows[0].label,
      'Monthly',
    );
  }
  assert.equal(
    cursor.usageWindows(
      {
        billingCycleStart: '2026-12-01T00:00:00Z',
        billingCycleEnd: '2026-12-01T00:00:20Z',
        individualUsage: { plan: { totalPercentUsed: 1 } },
      },
      NOW,
    ).windows[0].label,
    '1m',
  );
});

test('the sign-in paths follow the platform', () => {
  assert.equal(cursor.cursorPaths('/h', 'darwin', {}).stateDb, '/h/Library/Application Support/Cursor/User/globalStorage/state.vscdb');
  assert.equal(cursor.cursorPaths('/h', 'darwin', {}).authFile, '/h/.cursor/auth.json');
  assert.equal(cursor.cursorPaths('/h', 'win32', { APPDATA: 'C:/A' }).authFile, 'C:/A/Cursor/auth.json');
  assert.equal(cursor.cursorPaths('/h', 'win32', {}).stateDb, '/h/AppData/Roaming/Cursor/User/globalStorage/state.vscdb');
  assert.equal(cursor.cursorPaths('/h', 'linux', {}).stateDb, '/h/.config/Cursor/User/globalStorage/state.vscdb');
  assert.equal(cursor.cursorPaths('/h', 'linux', { XDG_CONFIG_HOME: '/x' }).authFile, '/x/cursor/auth.json');
});

test("the app's sign-in asks the dashboard's usage view with its cookie, origin and referer", async (t) => {
  const raw = token();
  const dir = stateDb(t, raw);
  const asked: any[] = [];
  const fetch = async (url: string, init: any) => (
    asked.push([url, init.headers]),
    res(200, {
      billingCycleStart: '2026-12-01T00:00:00Z',
      billingCycleEnd: END,
      membershipType: 'pro',
      individualUsage: { plan: { totalPercentUsed: 25 } },
    })
  );
  assert.deepEqual(await cursor.read(ctx(dir, fetch)), {
    state: 'success',
    windows: [{ label: 'Monthly', usedPercent: 25, resetsAt: SEC }],
    plan: 'pro',
  });
  assert.deepEqual(asked, [
    [
      'https://cursor.com/api/usage-summary',
      {
        Accept: 'application/json',
        Cookie: `WorkosCursorSessionToken=${encodeURIComponent(SUBJECT)}%3A%3A${raw}`,
        Origin: 'https://cursor.com',
        Referer: 'https://cursor.com/dashboard',
      },
    ],
  ]);
});

test("a Windows sign-in is read from that platform's paths, and a rejected request is a failed read", async (t) => {
  const dir = home(t);
  const env = { APPDATA: path.join(dir, 'AppData') };
  const file = cursor.cursorPaths(dir, 'win32', env).authFile;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ accessToken: token() }));
  const ok = async () => res(200, { individualUsage: { plan: { totalPercentUsed: 3 } } });
  assert.equal((await cursor.read(ctx(dir, ok, env, 'win32'))).state, 'success');
  const timeout = async () => {
    throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
  };
  await assert.rejects(() => cursor.read(ctx(dir, timeout, env, 'win32')), /timed out/);
});

test('a sign-in with no expiry is used, and the overall pool answers when the plan pool has no figure', async (t) => {
  const dir = authFile(t, { accessToken: token(SUBJECT, null) });
  const ok = async () => res(200, { individualUsage: { overall: { totalPercentUsed: 7 } } });
  assert.deepEqual(await cursor.read(ctx(dir, ok)), {
    state: 'success',
    windows: [{ label: 'Monthly', usedPercent: 7, resetsAt: null }],
    plan: null,
  });
});

test('a good app token outranks an unreadable or non-record auth file; no token is signed out', async (t) => {
  const raw = token();
  const ok = async () => res(200, { individualUsage: { plan: { totalPercentUsed: 1 } } });
  const list = home(t);
  authFileIn(list, []);
  stateDbIn(list, raw);
  assert.equal((await cursor.read(ctx(list, ok))).state, 'success');
  const corrupt = home(t);
  authFileIn(corrupt, '{bad');
  stateDbIn(corrupt, raw);
  assert.equal((await cursor.read(ctx(corrupt, ok))).state, 'success');
  const badOnly = home(t);
  authFileIn(badOnly, '{bad');
  stateDbIn(badOnly);
  assert.deepEqual(await cursor.read(ctx(badOnly, never)), { state: 'error', reason: "Cursor's sign-in can't be read" });
  const signedOut = {
    state: 'unavailable',
    reason: 'No Cursor sign-in on this computer; sign in with the Cursor app to see its plan limits',
  };
  const empty = home(t);
  authFileIn(empty, {});
  stateDbIn(empty);
  assert.deepEqual(await cursor.read(ctx(empty, never)), signedOut);
  const listOnly = home(t);
  authFileIn(listOnly, []);
  assert.deepEqual(await cursor.read(ctx(listOnly, never)), signedOut);
  const other = home(t);
  authFileIn(other, { storedIn: 'a-file' });
  assert.deepEqual(await cursor.read(ctx(other, never)), signedOut);
  // the app database exists but holds no token: the auth file's keychain marker still says where it lives
  const keychain = home(t);
  authFileIn(keychain, { storedIn: 'os-secret-store' });
  stateDbIn(keychain);
  assert.deepEqual(await cursor.read(ctx(keychain, never)), {
    state: 'unavailable',
    reason:
      "Cursor keeps its terminal sign-in in the system keychain, which MoPilot doesn't read; sign in with the Cursor app to see its plan limits",
  });
});

test("cursor-agent's older auth file signs in too; a keychain-only one is said, never guessed", async (t) => {
  const raw = token();
  const fetch = async () => res(200, { individualUsage: { plan: { totalPercentUsed: 1 } } });
  assert.equal((await cursor.read(ctx(authFile(t, { accessToken: raw }), fetch))).state, 'success');
  assert.deepEqual(await cursor.read(ctx(authFile(t, { storedIn: 'os-secret-store' }), never)), {
    state: 'unavailable',
    reason:
      "Cursor keeps its terminal sign-in in the system keychain, which MoPilot doesn't read; sign in with the Cursor app to see its plan limits",
  });
  assert.deepEqual(await cursor.read(ctx(home(t), never)), {
    state: 'unavailable',
    reason: 'No Cursor sign-in on this computer; sign in with the Cursor app to see its plan limits',
  });
  assert.deepEqual(await cursor.read(ctx(authFile(t, '{bad'), never)), {
    state: 'error',
    reason: "Cursor's sign-in can't be read",
  });
  // a state database that isn't one must not read as signed out
  const dir = home(t);
  const file = cursor.cursorPaths(dir, process.platform, {}).stateDb;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'not a database');
  assert.deepEqual(await cursor.read(ctx(dir, never)), {
    state: 'error',
    reason: "Cursor's sign-in can't be read",
  });
});

test('an expired or unreadable sign-in is a reason, and a refusal, a rate limit or a bad answer are failures', async (t) => {
  const expired = token(SUBJECT, NOW / 1000 - 1);
  assert.deepEqual(await cursor.read(ctx(authFile(t, { accessToken: expired }), never)), {
    state: 'unavailable',
    reason: 'Cursor sign-in expired; sign in with the Cursor app to see its plan limits',
  });
  assert.deepEqual(await cursor.read(ctx(authFile(t, { accessToken: 'not a token' }), never)), {
    state: 'unavailable',
    reason: "Cursor's sign-in wasn't understood; sign in again to see its plan limits",
  });
  const signedIn = () => authFile(t, { accessToken: token() });
  const refused = async () => res(401, {});
  assert.deepEqual(await cursor.read(ctx(signedIn(), refused)), {
    state: 'unavailable',
    reason: 'Cursor sign-in expired; sign in with the Cursor app to see its plan limits',
  });
  const limited = async () => res(429, {});
  assert.deepEqual(await cursor.read(ctx(signedIn(), limited)), {
    state: 'error',
    reason: 'Cursor usage is rate limited right now',
  });
  const broken = async () => res(500, {});
  assert.deepEqual(await cursor.read(ctx(signedIn(), broken)), {
    state: 'error',
    reason: "Cursor's usage service didn't answer",
  });
  const html = async () => res(200, '<html>', 'text/html');
  assert.deepEqual(await cursor.read(ctx(signedIn(), html)), {
    state: 'error',
    reason: "Cursor's usage service didn't answer",
  });
  const none = async () => res(200, { individualUsage: { plan: {} } });
  assert.deepEqual(await cursor.read(ctx(signedIn(), none)), {
    state: 'unavailable',
    reason: 'Cursor reported no plan limits for this account',
  });
  const unlimited = async () =>
    res(200, {
      isUnlimited: true,
      individualUsage: { plan: { totalPercentUsed: 0 } },
    });
  assert.deepEqual(await cursor.read(ctx(signedIn(), unlimited)), {
    state: 'unavailable',
    reason: 'Cursor reports unlimited usage on this plan',
  });
});
