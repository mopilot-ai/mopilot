// The `mopilot` command line's endpoint (electron/cli/server.cjs): a user-only socket and token file, a hello that must
// carry the token before anything runs, each command run through the policy as the remote service's CLI client or as the
// named chat's own tool call, every outcome audited without argument values, and the endpoint taken down on close.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const srv = require('../electron/cli/server.cjs');
const { CommandLineServer, PipeListener, CLI_CLIENT, PROTOCOL } = srv;

const roots: string[] = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
const tmp = () => {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-test-'));
  roots.push(r);
  return path.join(r, 'cli');
};

type Calls = any[][];
/** The transcript writer's shape, writing at once so a test reads what it appended. */
const syncWriter = {
  append: (file: string, lines: string[], opts: { mode?: number }) => fs.appendFileSync(file, lines.join(''), { mode: opts.mode }),
};
function make(o: any = {}) {
  const calls: Calls = [];
  const dir = o.dir ?? tmp();
  const remote =
    o.remote === null
      ? () => null
      : () => ({
          call: async (client: any, method: string, params: any) => {
            calls.push(['remote', client, method, params]);
            if (o.remoteFails) throw Object.assign(new Error('That chat is gone.'), { code: 'gone' });
            return { method };
          },
          ops: {
            reachable: (id: string) => id !== 'momo',
            // a chat its list showed, which MoPilot never opened: it has a record from now on
            adopt: (id: string) => id === 'listed' && !!records.set(id, { segments: [{ kind: 'codex', nativeId: id }] }),
          },
        });
  const registry =
    o.registry === null
      ? () => null
      : () => ({
          invoke: (...a: any[]) => {
            calls.push(['tool', ...a]);
            return o.invoke ? o.invoke(...a) : Promise.resolve({ ok: true, content: [{ type: 'text', text: '{"sessions":[]}' }] });
          },
        });
  const records = new Map<string, any>([
    [
      'c1',
      {
        segments: [
          { kind: 'codex', nativeId: 'old' },
          { kind: 'claude', nativeId: 'cur' },
        ],
      },
    ],
    ['fresh', { segments: [] }],
    ['momo', { segments: [{ kind: 'claude', nativeId: 'm' }] }],
  ]);
  // the peer is a process outside the app in a session the user allows, unless a test says otherwise (inspectPeer and
  // sessionKey have their own tests in cliServerParts)
  const server = new CommandLineServer({
    dir,
    version: '1.2.3',
    remote,
    registry,
    records: () => records,
    now: () => 1000,
    peerCheck: async () => ({ why: null, chain: [4000, 300, 1] }),
    started: async () => 77,
    approve: async () => true,
    writer: syncWriter,
    ...o.server,
  });
  // run() alone (no listen) writes its audit here too
  fs.mkdirSync(dir, { recursive: true });
  return { server, calls, dir };
}

/** A raw connection: what it says, and every line it is told back, until it closes. */
async function talk(address: string, lines: string[], { wait = 'close' }: { wait?: 'close' | number } = {}) {
  const socket = net.connect(address);
  const got: any[] = [];
  let buf = '';
  socket.on('data', (c) => {
    buf += c;
    for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) {
      got.push(JSON.parse(buf.slice(0, i)));
      buf = buf.slice(i + 1);
    }
  });
  await new Promise((r) => socket.once('connect', r));
  for (const l of lines) socket.write(l);
  if (typeof wait === 'number') {
    await waitFor(() => got.length >= wait, `${wait} lines from the server`);
    socket.destroy();
  } else await new Promise((r) => socket.once('close', r));
  return got;
}
const hello = (token: string, version = PROTOCOL) => `${JSON.stringify({ type: 'hello', token, version })}\n`;
const ask = (command: string, args: any, id = 1) => `${JSON.stringify({ id, command, args })}\n`;
const auditOf = (dir: string) =>
  fs
    .readFileSync(path.join(dir, 'audit.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
/** Commands run side by side finish in any order: their entries by command. */
const byCommand = (entries: any[]) =>
  entries.filter((e) => e.event === 'command').sort((a, b) => String(a.command).localeCompare(String(b.command)));

test('listen publishes a 0600 endpoint with the address, token and pid in a 0700 folder; the socket is 0600', async () => {
  const { server, dir } = make();
  const address = await server.listen();
  try {
    const e = JSON.parse(fs.readFileSync(path.join(dir, 'endpoint.json'), 'utf8'));
    assert.deepEqual(e, { version: PROTOCOL, address, token: server.token, pid: process.pid });
    assert.match(e.token, /^[0-9a-f]{64}$/);
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(dir, 'endpoint.json')).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.join(dir, 'token')).mode & 0o777, 0o600);
    assert.equal(fs.statSync(address).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(address)).mode & 0o777, 0o700);
  } finally {
    server.close();
  }
  assert.equal(fs.existsSync(path.join(dir, 'endpoint.json')), false, 'closed: a client finds no app running');
  // the token is per install: a second run keeps it
  const again = make({ dir });
  await again.server.listen();
  assert.equal(again.server.token, server.token);
  again.server.close();
});

test('a connection must say hello with the token first; anything else is refused, audited and closed', async () => {
  const { server, dir } = make();
  const address = await server.listen();
  try {
    const refusal = { type: 'error', error: { code: 'unauthorized', message: 'MoPilot refused this connection.' } };
    assert.deepEqual(await talk(address, [hello('0'.repeat(64))]), [refusal]);
    assert.deepEqual(await talk(address, [ask('chat.list', {})]), [refusal]);
    assert.deepEqual(await talk(address, ['not json\n']), [refusal]);
    assert.deepEqual(await talk(address, [hello(42 as any)]), [refusal]);
    // a short time only for the one that says nothing: a busy machine takes longer to read what the others say
    const ordinary = server.helloTimeoutMs;
    server.helloTimeoutMs = 20;
    assert.deepEqual(await talk(address, []), [refusal], 'no hello in time');
    server.helloTimeoutMs = ordinary;
    assert.deepEqual(await talk(address, ['x'.repeat(1024 * 1024 + 1)]), [refusal], 'a line past the limit');
    const old = await talk(address, [hello(server.token, 0)]);
    assert.equal(old[0].error.code, 'version');
    // refusals of one kind are written once per window with a count (electron/cli/auditLimit.cjs), the rest when it ends
    assert.deepEqual(
      auditOf(dir).map((e) => e.reason),
      ['wrong token', 'no hello', 'not json', 'too long', 'version'],
    );
    assert.ok(auditOf(dir).every((e) => e.count === 1));
  } finally {
    server.close();
  }
  const held = auditOf(dir).filter((e) => e.repeated);
  assert.deepEqual(
    held.map((e) => [e.reason, e.count]),
    [
      ['wrong token', 1],
      ['no hello', 1],
    ],
  );
});

test('after the hello, a remote command runs as the CLI client and a tool command as the named chat’s current segment', async () => {
  const { server, calls, dir } = make();
  const address = await server.listen();
  try {
    const got = await talk(address, [hello(server.token), ask('chat.list', { limit: 3 }), ask('session.list', { chat: 'c1' }, 2)], {
      wait: 3,
    });
    assert.deepEqual(got[0], { type: 'welcome', version: PROTOCOL, app: '1.2.3' });
    assert.deepEqual(
      got.slice(1).sort((a, b) => a.id - b.id),
      [
        { id: 1, ok: true, result: { method: 'chats.recent' } },
        { id: 2, ok: true, result: { sessions: [] } },
      ],
    );
    assert.deepEqual(calls[0], ['remote', CLI_CLIENT, 'chats.recent', { limit: 3 }]);
    assert.deepEqual(calls[1].slice(0, 5), ['tool', 'c1', 'claude:cur', 'list_sessions', {}]);
    assert.ok(calls[1][5].signal instanceof AbortSignal);
    const audit = byCommand(auditOf(dir));
    assert.deepEqual(
      audit.map(({ at, ...e }) => e),
      [
        { event: 'command', command: 'chat.list', argKeys: ['limit'], outcome: 'ok', ms: 0 },
        { event: 'command', command: 'session.list', argKeys: ['chat'], chat: 'c1', outcome: 'ok', ms: 0 },
      ],
    );
    assert.equal(audit[0].at, 1000);
  } finally {
    server.close();
  }
});

test('a request that is not JSON, an unknown command and a failing one are answered with their codes', async () => {
  const { server, dir } = make({ remoteFails: true });
  const address = await server.listen();
  try {
    const got = await talk(address, [hello(server.token), 'nope\n', ask('chat.stop', { chat: 'c1' }, 7), ask('rm -rf', [], 8), '\n'], {
      wait: 4,
    });
    const by = Object.fromEntries(got.slice(1).map((m) => [String(m.id), m]));
    assert.deepEqual(by.null, { id: null, ok: false, error: { code: 'bad_request', message: 'That request is not JSON.' } });
    assert.deepEqual(by['7'].error, { code: 'gone', message: 'That chat is gone.' });
    assert.equal(by['8'].error.code, 'not_exposed');
    const audit = byCommand(auditOf(dir));
    assert.deepEqual(
      audit.map((e) => [e.command, e.argKeys, e.outcome]),
      [
        ['chat.stop', ['chat'], 'gone'],
        ['rm -rf', [], 'not_exposed'],
      ],
    );
  } finally {
    server.close();
  }
});

test('run: a tool command takes a chat the list showed and MoPilot never opened (#6607)', async () => {
  const { server, calls } = make();
  assert.deepEqual(await server.run('session.list', { chat: 'listed' }), { sessions: [] });
  assert.deepEqual(calls[0].slice(0, 3), ['tool', 'listed', 'listed']);
});

test('run: a tool command refuses a chat that is MoMo’s, unknown or not started, and passes the tool’s own refusal on', async () => {
  const { server, calls } = make({
    invoke: (_c: string, _s: string, tool: string) =>
      Promise.resolve(
        tool === 'get_pr_monitor'
          ? { ok: false, content: [], error: { code: 'denied', message: 'The user declined' } }
          : { ok: true, content: [] },
      ),
  });
  const code = (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (e) => e.code,
    );
  assert.equal(await code(server.run('session.list', { chat: 'momo' })), 'no_chat');
  assert.equal(await code(server.run('session.list', { chat: 'nobody' })), 'no_chat');
  await assert.rejects(server.run('session.list', { chat: 'fresh' }), /send it a message first/);
  await assert.rejects(server.run('pr.monitor', { chat: 'c1' }), (e: any) => e.code === 'denied' && /declined/.test(e.message));
  assert.deepEqual(await server.run('worktree.list', { chat: 'c1' }), []);
  assert.deepEqual(
    calls.map((c) => c[3]),
    ['get_pr_monitor', 'get_storage_usage'],
  );
  // an error that carries no code is a failure
  const bare = make({ invoke: () => Promise.reject(new Error('boom')) });
  await assert.rejects(bare.server.run('session.list', { chat: 'c1' }), /boom/);
  assert.equal(auditOf(bare.dir).at(-1).outcome, 'failed');
  // args that are not an object are named in the audit as none
  await assert.rejects(server.run('chat.list', 'x'));
});

test('run: while main is still starting, every command says so', async () => {
  for (const o of [{ remote: null }, { registry: null }]) {
    const { server } = make(o);
    await assert.rejects(server.run('session.list', { chat: 'c1' }), (e: any) => e.code === 'starting');
  }
  const { server } = make({ remote: null });
  await assert.rejects(server.run('chat.list', {}), (e: any) => e.code === 'starting');
  // a command with no name is audited with none
  await assert.rejects(server.run(undefined, undefined));
});

test('a client that disconnects aborts its tool call; close ends every connection', async () => {
  const seen: { signal: AbortSignal | null } = { signal: null };
  const { server } = make({
    invoke: (_a: any, _b: any, _c: any, _d: any, o: any) => ((seen.signal = o.signal), new Promise(() => undefined)),
  });
  const address = await server.listen();
  const socket = net.connect(address);
  await new Promise((r) => socket.once('connect', r));
  socket.write(hello(server.token));
  socket.write(ask('terminal.read', { chat: 'c1' }));
  await waitFor(() => seen.signal, 'the tool call to start');
  socket.destroy();
  await waitFor(() => seen.signal?.aborted, 'the tool call to be aborted');
  // and a connection still open when the app quits is closed with it
  const other = net.connect(address);
  await new Promise((r) => other.once('connect', r));
  const closed = new Promise((r) => other.once('close', r));
  server.close();
  await closed;
  server.close();
});

test('close leaves a newer app’s endpoint alone, and an endpoint it cannot read is noted, not thrown', async () => {
  const { server, dir } = make();
  await server.listen();
  const file = path.join(dir, 'endpoint.json');
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid + 1 }));
  server.close();
  assert.equal(fs.existsSync(file), true);
  await server.listen();
  fs.writeFileSync(file, '{');
  server.close();
  assert.equal(fs.existsSync(file), true);
});

test('the audit log turns over past its size, and a log that cannot be written never fails a command', async () => {
  const { server, dir } = make();
  fs.mkdirSync(dir, { recursive: true });
  const log = path.join(dir, 'audit.jsonl');
  fs.writeFileSync(log, 'x'.repeat(1024 * 1024 + 1));
  server.audit({ event: 'one' });
  assert.equal(fs.statSync(`${log}.1`).size, 1024 * 1024 + 1);
  assert.deepEqual(auditOf(dir), [{ at: 1000, event: 'one' }]);
  // the log's place is a folder: nothing is written, and nothing throws
  fs.rmSync(log);
  fs.mkdirSync(log);
  server.audit({ event: 'two' });
  fs.rmSync(log, { recursive: true });
  fs.mkdirSync(`${log}`);
  fs.writeFileSync(path.join(log, 'x'), 'y');
  server.audit({ event: 'three' });
});

test('on Windows the server listens on a named pipe and keeps the folder’s permissions to Windows', async () => {
  const dir = tmp();
  const made: any[] = [];
  const { server } = make({
    dir,
    server: {
      platform: 'win32',
      listener: (createServer: () => unknown) => {
        made.push(createServer);
        return { listen: async () => '\\\\.\\pipe\\x', close: () => undefined };
      },
    },
  });
  assert.equal(await server.listen(), '\\\\.\\pipe\\x');
  assert.equal(typeof made[0], 'function');
  server.close();
  const real = new CommandLineServer({ dir, platform: 'win32', remote: () => null, registry: () => null, records: () => null });
  assert.ok(real.listener instanceof PipeListener);
});

test('after the hello: a null request, a plain error, a line past the limit, and an app with no version', async () => {
  const { server } = make({ server: { version: undefined } });
  const plain = new CommandLineServer({
    dir: tmp(),
    peerCheck: async () => ({ why: null, chain: [4000, 300, 1] }),
    started: async () => 77,
    approve: async () => true,
    writer: syncWriter,
    remote: () => ({ call: async () => Promise.reject(new Error('plain')), ops: { reachable: () => true } }),
    registry: () => null,
    records: () => null,
  });
  for (const s of [server, plain]) await s.listen();
  try {
    const got = await talk(server.address, [hello(server.token), 'null\n'], { wait: 2 });
    assert.deepEqual(got[0], { type: 'welcome', version: PROTOCOL, app: '' });
    assert.equal(got[1].id, null);
    assert.equal(got[1].error.code, 'not_exposed');
    const failed = await talk(plain.address, [hello(plain.token), ask('chat.list', {})], { wait: 2 });
    assert.deepEqual(failed[1].error, { code: 'failed', message: 'plain' });
    // authenticated (after the welcome), a line past the limit just ends the connection
    const socket = net.connect(server.address);
    const lines: string[] = [];
    socket.on('data', (c) => lines.push(...String(c).trim().split('\n')));
    await new Promise((r) => socket.once('connect', r));
    socket.write(hello(server.token));
    await waitFor(() => lines.length, 'the welcome');
    const closed = new Promise((r) => socket.once('close', r));
    socket.write('x'.repeat(1024 * 1024 + 1));
    await closed;
    assert.deepEqual(
      lines.map((l) => JSON.parse(l).type),
      ['welcome'],
    );
  } finally {
    server.close();
    plain.close();
  }
});

test('an audit log whose folder is a file is noted, not thrown', () => {
  const root = tmp();
  fs.mkdirSync(path.dirname(root), { recursive: true });
  fs.writeFileSync(root, 'not a folder');
  const server = new CommandLineServer({ dir: root, remote: () => null, registry: () => null, records: () => null });
  server.audit({ event: 'x' });
});

test('a refused connection is refused once: what it sends after, and the hello timer, are not read', async (t) => {
  const { server, dir } = make();
  const address = await server.listen();
  try {
    // two bad lines in one chunk, then the timer's time goes by before the client hangs up, on a clock of the test's own
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const socket = net.connect({ path: address, allowHalfOpen: true });
    socket.write('bad\nworse\n');
    await new Promise((r) => socket.once('data', r));
    t.mock.timers.tick(server.helloTimeoutMs);
    socket.destroy();
    t.mock.timers.reset();
    // a bad line, then one past the limit in the same chunk: still one refusal
    await talk(address, [`bad\n${'x'.repeat(1024 * 1024 + 1)}`]);
    // and a hello in another version, then a request in the same chunk
    await talk(address, [hello(server.token, 2) + ask('chat.list', {})]);
    assert.deepEqual(
      auditOf(dir).map((e) => e.reason ?? e.command),
      ['not json', 'version'],
    );
  } finally {
    server.close();
  }
});

test('a process the app started (an agent’s shell) is refused after its hello, and a check that throws refuses too', async () => {
  for (const [check, reason] of [
    [async () => ({ why: 'started by MoPilot', chain: [4000, process.pid] }), 'started by MoPilot'],
    [async () => Promise.reject(new Error('no core')), 'peer unknown'],
  ] as const) {
    const { server, dir, calls } = make({ server: { peerCheck: check } });
    const address = await server.listen();
    try {
      // a request sent before the welcome is not read
      const got = await talk(address, [hello(server.token) + ask('chat.list', {})]);
      assert.deepEqual(
        got.map((m) => m.error?.code),
        ['unauthorized'],
      );
      assert.deepEqual(calls, []);
      assert.deepEqual(
        auditOf(dir).map((e) => e.reason),
        [reason],
      );
    } finally {
      server.close();
    }
  }
});

test('a request without an id is answered with a null id, and a socket error is left to the close', async () => {
  const { server } = make();
  const address = await server.listen();
  try {
    const got = await talk(address, [hello(server.token), `${JSON.stringify({ command: 'chat.list', args: {} })}\n`], { wait: 2 });
    assert.deepEqual(got[1], { id: null, ok: true, result: { method: 'chats.recent' } });
    // the connection errors (a peer gone mid-write): the server keeps going, and the close cleans up
    server.listener.server.once('connection', (socket: net.Socket) => setImmediate(() => socket.emit('error', new Error('EPIPE'))));
    const socket = net.connect(address);
    await new Promise((r) => socket.once('connect', r));
    await new Promise((r) => setTimeout(r, 20));
    socket.destroy();
    assert.equal((await talk(address, [hello(server.token), ask('chat.list', {})], { wait: 2 }))[1].ok, true);
  } finally {
    server.close();
  }
});
