// Code hosts reached with the user's own token (electron/platform/codeHost/tokens.cjs, rest.cjs, connections.cjs, bitbucket/connect.cjs, ipc/codeHosts.cjs): the token is checked with its host, kept encrypted, never shown again, and every failure is said plainly.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTokenStore, setTokenStore, accountFor } = require('../electron/platform/codeHost/tokens.cjs');
const { request, setFetch, HostError, wordsOf } = require('../electron/platform/codeHost/rest.cjs');
const { createConnections } = require('../electron/platform/codeHost/connections.cjs');
const { register } = require('../electron/app/ipc/codeHosts.cjs');

/** A stand-in for safeStorage: reversible, so a test can see nothing is written in plain text. */
const safe = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(`sealed:${Buffer.from(s).toString('base64')}`),
  decryptString: (b: Buffer) => Buffer.from(b.toString().replace(/^sealed:/, ''), 'base64').toString(),
};
const TOKEN = 'ATATT-not-a-real-token-WXYZ';
const tmp = (t: any) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-hosts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'code-hosts');
};
/** Answers every fetch with `reply`, recording what was asked. */
const answer = (reply: (url: string, init: any) => { status: number; text?: string } | Promise<never>) => {
  const seen: { url: string; init: any }[] = [];
  const before = setFetch(async (url: string, init: any) => {
    seen.push({ url, init });
    const r = await reply(url, init);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => r.text ?? '' };
  });
  restore = () => setFetch(before);
  return seen;
};
let restore = () => {};
afterEach(() => {
  restore();
  setTokenStore(null);
});

test('an account is kept encrypted per key, read back whole, listed, and forgotten', (t) => {
  const dir = tmp(t);
  const store = createTokenStore({ dir, safe });
  assert.deepEqual(store.list(), []);
  const account = { provider: 'bitbucket', key: 'bitbucket.org', user: 'me@example.com', token: TOKEN, name: 'Me' };
  store.save(account);
  const raw = fs.readFileSync(path.join(dir, 'bitbucket.org.token'), 'utf8');
  assert.ok(!raw.includes(TOKEN) && !raw.includes('me@example.com'), 'nothing in plain text');
  assert.equal(fs.statSync(path.join(dir, 'bitbucket.org.token')).mode & 0o777, 0o600);
  assert.deepEqual(store.get('bitbucket.org'), account);
  store.save({ ...account, provider: 'azureDevOps', key: 'dev.azure.com/acme', user: null, name: null });
  assert.deepEqual(
    store.list().map((a: any) => a.key),
    ['bitbucket.org', 'dev.azure.com/acme'],
  );
  assert.equal(fs.existsSync(path.join(dir, 'dev.azure.com%2Facme.token')), true);
  // a key that could leave the folder is never a file name
  assert.equal(store.get('../x'), null);
  assert.throws(() => store.save({ ...account, key: '../x' }), { message: 'Not a code-host account key' });
  store.remove('../x');
  store.remove('bitbucket.org');
  assert.equal(store.get('bitbucket.org'), null);
  // the main process's store answers accountFor; none set answers nothing
  assert.equal(accountFor('dev.azure.com/acme'), null);
  setTokenStore(store);
  assert.equal(accountFor('dev.azure.com/acme').token, TOKEN);
});

test('an unreadable or foreign file is no account, never a crash', (t) => {
  const dir = tmp(t);
  const store = createTokenStore({ dir, safe });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'bad.token'), 'not json');
  fs.writeFileSync(
    path.join(dir, 'other.token'),
    JSON.stringify({ v: 1, enc: 'safe', data: safe.encryptString('{"provider":"x"}').toString('base64') }),
  );
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
  assert.deepEqual(store.list(), []);
  assert.equal(store.get('bad'), null);
  // the folder is not a folder: nothing is listed
  const file = path.join(path.dirname(dir), 'file');
  fs.writeFileSync(file, '');
  assert.deepEqual(createTokenStore({ dir: file, safe }).list(), []);
  // a keychain that cannot encrypt saves nothing
  const locked = createTokenStore({ dir, safe: { ...safe, isEncryptionAvailable: () => false } });
  assert.throws(() => locked.save({ provider: 'bitbucket', key: 'bitbucket.org', user: null, token: TOKEN, name: null }), /keychain/);
});

test('a REST call sends JSON with a time limit, and a failure carries the host’s status and words', async () => {
  const seen = answer((url) =>
    url.endsWith('/ok')
      ? { status: 200, text: '{"a":1}' }
      : url.endsWith('/empty')
        ? { status: 204 }
        : url.endsWith('/html')
          ? { status: 200, text: '<html>' }
          : url.endsWith('/down')
            ? Promise.reject(new Error('ECONNRESET'))
            : { status: 409, text: '{"message":"conflict here"}' },
  );
  assert.deepEqual(await request('https://h/ok', { method: 'POST', body: { x: 1 }, headers: { Authorization: 'Bearer t' } }), { a: 1 });
  assert.deepEqual(seen[0].init.headers, { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer t' });
  assert.equal(seen[0].init.body, '{"x":1}');
  assert.ok(seen[0].init.signal instanceof AbortSignal);
  assert.equal(await request('https://h/empty'), null);
  assert.equal(seen[1].init.method, 'GET');
  assert.equal(seen[1].init.body, undefined);
  await assert.rejects(request('https://h/html'), { status: 200, message: 'The answer was not JSON.' });
  await assert.rejects(request('https://h/down'), (e: any) => e instanceof HostError && e.status === 0 && e.said === 'ECONNRESET');
  await assert.rejects(request('https://h/conflict'), { status: 409, said: 'conflict here' });
  for (const [body, words] of [
    ['{"error":{"message":"inner"}}', 'inner'],
    ['{"errors":[{"message":"first"}]}', 'first'],
    ['{"error":"flat"}', 'flat'],
    ['{"message":"  "}', '{"message":"  "}'],
    ['plain words', 'plain words'],
    ['', ''],
  ])
    assert.equal(wordsOf(body), words, body);
  answer(() => ({ status: 500, text: '' }));
  await assert.rejects(request('https://h/x'), { status: 500, message: 'HTTP 500' });
  // an answer whose text cannot be read is an empty one
  const before = setFetch(async () => ({ ok: false, status: 502, text: () => Promise.reject(new Error('x')) }));
  await assert.rejects(request('https://h/x'), { status: 502, message: 'HTTP 502' });
  // a success whose body is cut off is no answer, never an empty success
  setFetch(async () => ({ ok: true, status: 200, text: () => Promise.reject(new Error('cut')) }));
  await assert.rejects(request('https://h/x'), { status: 0, message: 'cut' });
  // a rejection that is not an Error still says what it was
  setFetch(async () => ({ ok: true, status: 200, text: () => Promise.reject('aborted') }));
  await assert.rejects(request('https://h/x'), { status: 0, message: 'aborted' });
  setFetch(() => Promise.reject('offline'));
  await assert.rejects(request('https://h/x'), { status: 0, message: 'offline' });
  setFetch(before);
});

test('connecting Bitbucket checks the token with Bitbucket first, then keeps it; the window sees its last four', async (t) => {
  const store = createTokenStore({ dir: tmp(t), safe });
  const c = createConnections(store);
  const bitbucket = c.kinds().find((k: any) => k.provider === 'bitbucket');
  assert.equal(bitbucket.name, 'Bitbucket');
  assert.equal(bitbucket.host, null);
  assert.equal(bitbucket.user.optional, undefined);
  assert.match(bitbucket.help, /^Scopes: /);
  assert.match(bitbucket.link, /^https:\/\/id\.atlassian\.com\//);
  const seen = answer(() => ({ status: 200, text: '{"display_name":"Me Myself"}' }));
  assert.deepEqual(await c.connect({ provider: 'bitbucket', user: ' me@example.com ', token: ` ${TOKEN} ` }), {
    ok: true,
    key: 'bitbucket.org',
    name: 'Me Myself',
  });
  assert.equal(seen[0].url, 'https://api.bitbucket.org/2.0/user');
  assert.equal(seen[0].init.headers.Authorization, `Basic ${Buffer.from(`me@example.com:${TOKEN}`).toString('base64')}`);
  assert.deepEqual(c.list(), [{ provider: 'bitbucket', key: 'bitbucket.org', user: 'me@example.com', name: 'Me Myself', last4: 'WXYZ' }]);
  assert.ok(!JSON.stringify(c.list()).includes(TOKEN));
  // the email is needed: an API token signs in with it
  assert.deepEqual(await c.connect({ provider: 'bitbucket', token: TOKEN }), { ok: false, error: 'Enter your Atlassian account email.' });
  answer(() => ({ status: 200, text: '{"nickname":"bot"}' }));
  assert.equal((await c.connect({ provider: 'bitbucket', user: 'me@example.com', token: TOKEN })).name, 'bot');
  answer(() => ({ status: 200, text: '{}' }));
  assert.equal((await c.connect({ provider: 'bitbucket', user: 'me@example.com', token: TOKEN })).name, null);
  assert.deepEqual(c.disconnect('bitbucket.org'), { ok: true });
  assert.deepEqual(c.disconnect(5), { ok: true });
  assert.deepEqual(c.list(), []);
});

test('a connect Bitbucket refuses, cannot reach, or cannot keep says so, and keeps nothing', async (t) => {
  const store = createTokenStore({ dir: tmp(t), safe });
  const c = createConnections(store);
  assert.deepEqual(await c.connect({ provider: 'nope', token: TOKEN }), { ok: false, error: 'Choose a code host to connect.' });
  assert.deepEqual(await c.connect(null as any), { ok: false, error: 'Choose a code host to connect.' });
  for (const token of ['', ' ', 'two words', 7, 'x'.repeat(3000)])
    assert.deepEqual(await c.connect({ provider: 'bitbucket', token }), { ok: false, error: 'Paste your Bitbucket API token.' });
  answer(() => ({ status: 401 }));
  assert.deepEqual(await c.connect({ provider: 'bitbucket', user: 'me@example.com', token: TOKEN }), {
    ok: false,
    error: 'Bitbucket refused that email and API token. Check both, and that the token can read your account.',
  });
  answer(() => ({ status: 403 }));
  assert.match((await c.connect({ provider: 'bitbucket', user: 'me@example.com', token: TOKEN })).error, /refused that email/);
  answer(() => Promise.reject(new Error('offline')));
  assert.deepEqual(await c.connect({ provider: 'bitbucket', user: 'me@example.com', token: TOKEN }), {
    ok: false,
    error: 'Bitbucket didn’t answer. Check the connection, then try again.',
  });
  assert.deepEqual(c.list(), []);
  answer(() => ({ status: 200, text: '{}' }));
  const locked = createConnections(createTokenStore({ dir: tmp(t), safe: { ...safe, isEncryptionAvailable: () => false } }));
  assert.deepEqual(await locked.connect({ provider: 'bitbucket', user: 'me@example.com', token: TOKEN }), {
    ok: false,
    error: 'MoPilot couldn’t keep the Bitbucket token on this computer (the system keychain is unavailable). Try again.',
  });
});

test('a host kind that names its host or needs a user checks them before the token', async (t) => {
  const store = createTokenStore({ dir: tmp(t), safe });
  const verify = async () => ({ ok: true as const, name: 'x' });
  const kind = {
    host: { label: 'Gitea host' },
    user: { label: 'Username' },
    token: { label: 'token' },
    help: 'h',
    key: (host: string | null) => (host && /^[a-z.]+$/.test(host) ? host : null),
    verify,
  };
  // the same checks every host kind's connection gets, through a stand-in provider list
  let list: any[] = [{ id: 'fake', name: 'Fake', supported: true, connection: kind }];
  const c = createConnections(store, () => list);
  assert.deepEqual(await c.connect({ provider: 'fake', host: 'bad host', user: 'u', token: TOKEN }), {
    ok: false,
    error: 'Enter the Gitea host as it appears in its links.',
  });
  assert.deepEqual(await c.connect({ provider: 'fake', host: 'gitea.acme', user: '', token: TOKEN }), {
    ok: false,
    error: 'Enter your Username.',
  });
  assert.deepEqual(await c.connect({ provider: 'fake', user: 'u', token: TOKEN }), {
    ok: false,
    error: 'Enter the Gitea host as it appears in its links.',
  });
  const pasted = await c.connect({ provider: 'fake', host: ' https://Gitea.Acme/owner/repo ', user: 'u', token: TOKEN });
  assert.deepEqual([pasted.ok, pasted.key], [true, 'gitea.acme']);
  assert.deepEqual(await c.connect({ provider: 'fake', host: 'Gitea.Acme', user: 'u', token: TOKEN }), {
    ok: true,
    key: 'gitea.acme',
    name: 'x',
  });
  list = [{ id: 'fake', name: 'Fake', supported: true, connection: { ...kind, hostError: 'MoPilot reads acme.' } }];
  assert.deepEqual(await c.connect({ provider: 'fake', user: 'u', token: TOKEN }), { ok: false, error: 'MoPilot reads acme.' });
  list = [{ id: 'fake', name: 'Fake', supported: true, connection: { ...kind, user: null } }];
  assert.deepEqual(await c.connect({ provider: 'fake', host: 'one.acme', user: 'ignored', token: TOKEN }), {
    ok: true,
    key: 'one.acme',
    name: 'x',
  });
  assert.equal(store.get('one.acme').user, null);
  list = [{ id: 'fake', name: 'Fake', supported: true, connection: { ...kind, host: null, key: () => null } }];
  assert.deepEqual(await c.connect({ provider: 'fake', user: 'u', token: TOKEN }), {
    ok: false,
    error: 'Enter the host as it appears in its links.',
  });
});

test('the IPC registers main’s store, so providers read the account the window connected', async (t) => {
  const handlers = new Map<string, (...a: any[]) => any>();
  const dir = path.dirname(tmp(t));
  register({ handle: (ch: string, h: any) => handlers.set(ch, h) } as any, { app: { getPath: () => dir } }, { safeStorage: safe });
  assert.deepEqual([...handlers.keys()], ['codeHosts:kinds', 'codeHosts:list', 'codeHosts:connect', 'codeHosts:disconnect']);
  assert.ok(handlers.get('codeHosts:kinds')!().some((k: any) => k.provider === 'bitbucket'));
  answer(() => ({ status: 200, text: '{"display_name":"Me"}' }));
  assert.equal((await handlers.get('codeHosts:connect')!({}, { provider: 'bitbucket', user: 'me@example.com', token: TOKEN })).ok, true);
  assert.equal(accountFor('bitbucket.org').token, TOKEN);
  assert.equal(handlers.get('codeHosts:list')!()[0].last4, 'WXYZ');
  handlers.get('codeHosts:disconnect')!({}, 'bitbucket.org');
  assert.equal(accountFor('bitbucket.org'), null);
  // in the app, Electron's own safeStorage
  const electron = t.mock.module('electron', { exports: { safeStorage: safe } });
  register({ handle: () => {} } as any, { app: { getPath: () => dir } });
  electron.restore();
  assert.deepEqual(handlers.get('codeHosts:list')!(), []);
});
