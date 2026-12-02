// A browser sign-in on a Host (agy's `oauth-personal`): the agent listens on this machine's loopback for Google's redirect, which the person's browser on another device cannot reach. The status says where it listens, and the address the browser ended on is handed to that listener by the Host (host/src/loginCallback.mjs, login.mjs `submit`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { createAcpRuntime } from '../host/src/acp.mjs';
// @ts-ignore: plain ESM without declarations
import { callbackOf, callFor, forwardCallback, listenerIsAgent } from '../host/src/loginCallback.mjs';
import { waitFor } from './support/waitFor.ts';
import { createLogin } from '../host/src/login.mjs';
import { createPaths } from '../host/src/paths.mjs';

const AGENT = path.join(import.meta.dirname, 'fixtures/fake-acp-agent.mjs');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-login-cb-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const until = <T>(fn: () => T) => waitFor(fn, 'the sign-in to get there', { timeoutMs: 120_000 });

// the shape agy 1.5.20 really opens (read from its `authenticate oauth-personal` in a VM with an empty home, never completed)
const AGY_LINK =
  'https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=x.apps.googleusercontent.com&code_challenge=abc&code_challenge_method=S256&prompt=consent&redirect_uri=http%3A%2F%2Flocalhost%3A63176%2Fauth%2Fcallback&response_type=code&scope=openid&state=GNCF6FOEBPFEO4IVXZ3R6QLHLT';

test('the link names where the agent listens: only a loopback http redirect with a real port counts', () => {
  assert.deepEqual(callbackOf(AGY_LINK), { port: 63176, path: '/auth/callback', state: 'GNCF6FOEBPFEO4IVXZ3R6QLHLT' });
  assert.deepEqual(
    callbackOf('https://x.test/a?response_type=code&code_challenge=c&state=s&redirect_uri=http%3A%2F%2F127.0.0.1%3A5000%2Fcb'),
    {
      port: 5000,
      path: '/cb',
      state: 's',
    },
  );
  assert.deepEqual(
    callbackOf('https://x.test/a?response_type=code&code_challenge=c&state=s&redirect_uri=http%3A%2F%2F%5B%3A%3A1%5D%3A5000%2Fcb')!.port,
    5000,
  );
  assert.equal(callbackOf('https://x.test/a?redirect_uri=http%3A%2F%2F127.0.0.1%3A5000%2Fcb'), null, 'no state, no redirect carried');
  for (const link of [
    'https://x.test/device?code=1',
    'not a url',
    'https://x.test/a?response_type=code&code_challenge=c&state=s&redirect_uri=https%3A%2F%2Flocalhost%3A5000%2Fcb',
    'https://x.test/a?response_type=code&code_challenge=c&state=s&redirect_uri=http%3A%2F%2Fevil.test%3A5000%2Fcb',
    'https://x.test/a?response_type=code&code_challenge=c&state=s&redirect_uri=http%3A%2F%2Flocalhost%2Fcb',
    'https://x.test/a?response_type=code&code_challenge=c&state=s&redirect_uri=http%3A%2F%2Flocalhost%3A80%2Fcb',
    'https://x.test/a?response_type=code&code_challenge=c&state=s&redirect_uri=http%3A%2F%2Flocalhost%3A99999%2Fcb',
    'https://x.test/a?response_type=code&code_challenge=c&state=s&redirect_uri=nope',
  ])
    assert.equal(callbackOf(link), null, link);
  // an authorization request with no redirect, or with a redirect but no state, names nothing to carry
  assert.equal(callbackOf('https://x.test/a?response_type=code&code_challenge=c&state=s'), null);
  assert.equal(callbackOf('https://x.test/a?response_type=code&code_challenge=c&redirect_uri=http%3A%2F%2Flocalhost%3A5000%2Fcb'), null);
  // not an OAuth authorization request with PKCE: no redirect this Host will carry
  for (const link of [
    'http://accounts.example.test/a?response_type=code&code_challenge=c&state=s&redirect_uri=http%3A%2F%2Flocalhost%3A5000%2Fcb',
    'https://x.test/a?code_challenge=c&state=s&redirect_uri=http%3A%2F%2Flocalhost%3A5000%2Fcb',
    'https://x.test/a?response_type=code&state=s&redirect_uri=http%3A%2F%2Flocalhost%3A5000%2Fcb',
  ])
    assert.equal(callbackOf(link), null, link);
});

test('the pasted address must be the sign-in’s own listener and state; anything else is said in words and nothing is called', () => {
  const cb = { port: 63176, path: '/auth/callback', state: 'S1' };
  assert.deepEqual(callFor(cb, ' http://localhost:63176/auth/callback?code=c&state=S1&scope=x '), {
    path: '/auth/callback?code=c&state=S1&scope=x',
  });
  assert.deepEqual(callFor(cb, 'http://127.0.0.1:63176/auth/callback?code=c&state=S1'), { path: '/auth/callback?code=c&state=S1' });
  for (const text of [
    'nope',
    'https://localhost:63176/auth/callback?state=S1',
    'http://evil.test:63176/auth/callback?state=S1',
    'http://localhost:1/auth/callback?state=S1',
    'http://localhost:63176/other?state=S1',
    'http://localhost:63176/auth/callback?state=OTHER',
    'http://localhost:63176/auth/callback',
    'http://localhost:63176/auth/callback?code=c&state=S1&state=OTHER',
    'http://localhost:63176/auth/callback?code=c&code=d&state=S1',
    'http://localhost:63176/auth/callback?code=c&error=x&state=S1',
  ])
    assert.ok('reason' in callFor(cb, text), text);
  assert.ok('reason' in callFor(cb, 'http://localhost:63176/auth/callback?state=S1'), 'a redirect with neither code nor error is not one');
  assert.ok(
    'path' in callFor(cb, 'http://localhost:63176/auth/callback?error=access_denied&state=S1'),
    'the vendor’s own error is carried too',
  );
});

test('the call reaches a listener on this machine, and a refusal, a dead port and a silent listener are told apart', async () => {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url ?? '');
    if (req.url?.startsWith('/refuse')) return void res.writeHead(400).end();
    if (req.url?.startsWith('/hang')) return;
    res.writeHead(200).end('ok');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as any).port;
  try {
    assert.equal(await forwardCallback({ port }, '/auth/callback?code=1&state=S'), 'taken');
    assert.equal(await forwardCallback({ port }, '/refuse'), 'refused');
    assert.equal(await forwardCallback({ port }, '/hang', { ms: 100 }), 'unknown', 'it may have taken it');
    assert.deepEqual(seen, ['/auth/callback?code=1&state=S', '/refuse', '/hang']);
  } finally {
    server.closeAllConnections();
    server.close();
  }
  assert.equal(await forwardCallback({ port }, '/x'), 'down', 'nothing listens there now');
});

/** A Host whose `fake` harness signs in like agy: a link with a loopback redirect, finished when the redirect reaches its listener. */
function setup(callbackDeps: object = {}) {
  const dir = fs.mkdtempSync(path.join(base, 'd-'));
  const state = path.join(dir, 'agent-state');
  fs.mkdirSync(state);
  const profile = { loopbackLogin: true, needsAuth: true, authMethods: [{ id: 'oauth-personal', name: 'Log in with Google' }] };
  fs.writeFileSync(
    path.join(dir, 'harnesses.json'),
    JSON.stringify({
      fake: {
        label: 'Fake',
        bin: process.execPath,
        args: [AGENT],
        env: { FAKE_ACP_STATE: state, FAKE_ACP_PROFILE: JSON.stringify(profile) },
      },
    }),
  );
  const runtime = createAcpRuntime({ paths: createPaths({ dataDir: dir, env: {} }), env: {} });
  return { runtime, login: createLogin({ runtime, callbackDeps: callbackDeps as any }), state };
}

test('a browser sign-in on a Host: the status says where the agent listens, a wrong address is refused in words, and the right one finishes the sign-in', async () => {
  const w = setup();
  try {
    w.login.start({ harness: 'fake', methodId: 'oauth-personal' });
    const cb = await until(() => w.login.status('fake')?.callback);
    assert.equal(cb.path, '/auth/callback');
    assert.equal(cb.state, 'ST-FAKE-1');
    assert.equal(w.login.status('fake')!.state, 'waiting');
    // a code for a CLI that waits for one is still a line for it; with none waiting it is not taken
    assert.deepEqual(await w.login.submit('fake', '123456'), { accepted: false });
    const wrongState = await w.login.submit('fake', `http://localhost:${cb.port}/auth/callback?code=c&state=NOPE`);
    assert.equal(wrongState.accepted, false);
    assert.match(wrongState.reason!, /another sign-in/);
    assert.equal((await w.login.submit('fake', 'http://localhost:1/auth/callback?code=c&state=ST-FAKE-1')).accepted, false);
    assert.equal(w.login.status('fake')!.state, 'waiting', 'a refused address leaves the sign-in waiting');
    // two addresses at once: one is taken, the other is told it was already handed over
    const both = await Promise.all([
      w.login.submit('fake', `http://localhost:${cb.port}/auth/callback?code=c&state=ST-FAKE-1`),
      w.login.submit('fake', `http://localhost:${cb.port}/auth/callback?code=c&state=ST-FAKE-1`),
    ]);
    assert.deepEqual(both.map((b) => b.accepted).sort(), [false, true]);
    assert.match(both.find((b) => !b.accepted)!.reason!, /already handed over/);
    await until(() => w.login.status('fake')?.state === 'done');
    // nothing waits any more: the address is not for anyone, and a late one says so
    const late = await w.login.submit('fake', `http://localhost:${cb.port}/auth/callback?code=c&state=ST-FAKE-1`);
    assert.equal(late.accepted, false);
    assert.match(late.reason!, /not waiting/);
  } finally {
    w.runtime.close();
  }
});

test('an address handed back after the sign-in was cancelled says it is not waiting, and a refusing listener says the agent did not take it', async () => {
  const w = setup();
  try {
    w.login.start({ harness: 'fake', methodId: 'oauth-personal' });
    const cb = await until(() => w.login.status('fake')?.callback);
    const wrongPath = await w.login.submit('fake', `http://localhost:${cb.port}/elsewhere?state=ST-FAKE-1`);
    assert.match(wrongPath.reason!, /not the one this sign-in waits for/);
    // the agent's listener refuses a redirect that ended on an error: the Host says so and the sign-in waits on
    const refused = await w.login.submit('fake', `http://localhost:${cb.port}/auth/callback?error=access_denied&state=ST-FAKE-1`);
    assert.deepEqual(refused, {
      accepted: false,
      reason: 'The agent on this machine did not take it. The sign-in may have timed out: start it again.',
    });
    assert.equal(w.login.status('fake')!.state, 'waiting');
    assert.equal(w.login.cancel('fake'), true);
    await until(() => w.login.status('fake')?.state === 'cancelled');
    const gone = await w.login.submit('fake', `http://localhost:${cb.port}/auth/callback?code=c&state=ST-FAKE-1`);
    assert.match(gone.reason!, /not waiting/);
  } finally {
    w.runtime.close();
  }
});

test('only the agent’s own listener is called: a port another process holds is refused, an unreadable machine is given the benefit of the doubt', async () => {
  const exec = (lsof: string | null) => (_bin: string, _a: string[], _o: unknown, cb: Function) =>
    lsof === null ? cb(new Error('no lsof'), '') : cb(null, lsof);
  const own = (lsof: string | null) => listenerIsAgent({ port: 5000, pid: 100, exec: exec(lsof) as any });
  assert.equal(await own('p100\nR1\n'), true, 'the agent itself');
  assert.equal(await own('p200\nR100\n'), true, 'a worker of the agent');
  assert.equal(await own('p300\nR1\n'), false, 'some other process');
  assert.equal(await own('p200\nR100\np300\nR1\n'), false, 'one of two is not the agent’s');
  assert.equal(await own('R1\np300\n'), false, 'a stray parent line is not a holder');
  assert.equal(await own(null), true, 'no lsof on this machine');
  assert.equal(await own(''), true, 'nothing to read');
  assert.equal(await listenerIsAgent({ port: 5000, pid: null }), true, 'an agent whose process is not known');
});

test('an address a listener may have taken is not sent twice; one that never arrived, or a port another process holds, can be tried again', async () => {
  const outcomes: string[] = ['unknown', 'down', 'refused', 'taken'];
  const owned = [true, true, true, true];
  const w = setup({ forward: async () => outcomes.shift(), owns: async () => owned.shift() });
  try {
    w.login.start({ harness: 'fake', methodId: 'oauth-personal' });
    const cb = await until(() => w.login.status('fake')?.callback);
    const address = `http://localhost:${cb.port}/auth/callback?code=c&state=ST-FAKE-1`;
    const unknown = await w.login.submit('fake', address);
    assert.match(unknown.reason!, /not answered yet/);
    assert.match((await w.login.submit('fake', address)).reason!, /already handed over/, 'it may have been taken: not sent again');
  } finally {
    w.login.cancel('fake');
    await until(() => w.login.status('fake')?.state === 'cancelled');
    w.runtime.close();
  }
  const x = setup({ forward: async () => 'down', owns: async () => false });
  try {
    x.login.start({ harness: 'fake', methodId: 'oauth-personal' });
    const cb = await until(() => x.login.status('fake')?.callback);
    const address = `http://localhost:${cb.port}/auth/callback?code=c&state=ST-FAKE-1`;
    assert.match((await x.login.submit('fake', address)).reason!, /did not take it/, 'a port another process holds is not called');
    assert.match((await x.login.submit('fake', address)).reason!, /did not take it/, 'and may be tried again');
  } finally {
    x.login.cancel('fake');
    await until(() => x.login.status('fake')?.state === 'cancelled');
    x.runtime.close();
  }
});

test('a connection the listener drops after it was made may have been read; one that never connected was not', async () => {
  const server = http.createServer((req) => req.socket.destroy());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as any).port;
  try {
    assert.equal(await forwardCallback({ port }, '/auth/callback?code=1&state=S'), 'unknown');
  } finally {
    server.close();
  }
});

test('a call that times out before it connected never arrived; one with no status line is not taken', async () => {
  const { EventEmitter } = await import('node:events');
  const fake = (socket: object | undefined, then: (req: any, cb: Function) => void) => (_o: unknown, cb: Function) => {
    const req: any = Object.assign(new EventEmitter(), { socket, end: () => then(req, cb), destroy: () => undefined });
    req.once = req.on;
    return req;
  };
  assert.equal(await forwardCallback({ port: 1 }, '/x', { request: fake({ connecting: true }, (r) => r.emit('timeout')) as any }), 'down');
  assert.equal(await forwardCallback({ port: 1 }, '/x', { request: fake(undefined, (r) => r.emit('timeout')) as any }), 'down');
  assert.equal(
    await forwardCallback({ port: 1 }, '/x', {
      request: fake({ connecting: false }, (_r, cb) => cb({ statusCode: undefined, resume() {} })) as any,
    }),
    'refused',
  );
});
