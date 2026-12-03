// The parts of MoPilot's native opencode 2.x adapter that talk to `opencode serve`: its process (a stdio lease with a
// password in its environment), the client generated from its OpenAPI document, and its event stream, against a fake
// process and a fake HTTP server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useFakeClock } from './support/ports/clock.ts';
import { waitFor } from './support/waitFor.ts';
import { generate, main, typeOf, WANTED, OUT } from '../scripts/gen-opencode-client.mjs';

const require = createRequire(import.meta.url);
const { installProc } = require('../electron/platform/ports/proc.cjs');
const { ServeProcess, addressIn, START_TIMEOUT_MS, KILL_AFTER_MS, DRAIN_MS } = require('../electron/harness/opencode/native/process.cjs');
const { createClient, urlOf } = require('../electron/harness/opencode/native/client.cjs');
const { followEvents, sseReader, MAX_FAILURES, CONNECT_TIMEOUT_MS, STABLE_MS } = require('../electron/harness/opencode/native/events.cjs');
const { OPERATIONS } = require('../electron/harness/opencode/native/operations.gen.cjs');

function child() {
  const c: any = new EventEmitter();
  c.pid = 4242;
  c.stdin = Object.assign(new EventEmitter(), { ended: 0, end: () => void c.stdin.ended++ });
  c.stdout = new EventEmitter();
  c.stderr = new EventEmitter();
  c.killed = [] as unknown[];
  c.kill = (signal: unknown) => {
    c.killed.push(signal);
    return true;
  };
  return c;
}

const spawning = (c = child()) => {
  const seen: any[] = [];
  const server = new ServeProcess({
    command: '/bin/opencode',
    env: { PATH: '/bin', OPENCODE_SERVER_PASSWORD: 'users-own' },
    cwd: '/work',
    spawnFn: (command: string, args: string[], options: any) => {
      seen.push({ command, args, options });
      return c;
    },
  });
  return { server, c, seen };
};

test('serve starts on stdio with a password in its environment only, and reads the address from its line', async (t) => {
  useFakeClock(t);
  const { server, c, seen } = spawning();
  assert.equal(server.pid, null);
  const started = server.start();
  c.stdout.emit('data', Buffer.from('{"url":"http://127.0'));
  c.stdout.emit('data', Buffer.from('.0.1:5151"}\n'));
  c.stdout.emit('data', Buffer.from('later\n'));
  const { origin, authorization } = await started;
  assert.equal(origin, 'http://127.0.0.1:5151');
  assert.equal(server.pid, 4242);
  const { args, options } = seen[0];
  assert.deepEqual(args, ['serve', '--stdio', '--port', '0']);
  assert.match(options.env.OPENCODE_PASSWORD, /^[0-9a-f]{48}$/);
  assert.equal(options.env.OPENCODE_SERVER_PASSWORD, undefined);
  assert.equal(authorization, `Basic ${Buffer.from(`opencode:${options.env.OPENCODE_PASSWORD}`).toString('base64')}`);
  // an address on another host, or a line not yet whole, is not taken
  assert.equal(addressIn('{"url":"http://10.0.0.1:1"}\n'), null);
  assert.equal(addressIn('{"url":"http://127.0.0.1:1"}'), null);
  const said: string[] = [];
  server.on('stderr', (d: string) => said.push(d));
  c.stderr.emit('data', Buffer.from('warn'));
  assert.deepEqual(said, ['warn']);
  c.stdin.emit('error', Object.assign(new Error('pipe'), { code: 'EPIPE' }));
});

test('a stop ends the lease, and kills a server that stays', async (t) => {
  const clock = useFakeClock(t);
  const idle = spawning();
  idle.server.kill();
  const { server, c } = spawning();
  const started = server.start();
  c.stdout.emit('data', Buffer.from('{"url":"http://127.0.0.1:1"}\n'));
  await started;
  const exits: any[] = [];
  server.on('exit', (e: any) => exits.push(e));
  server.kill();
  assert.equal(c.stdin.ended, 1);
  clock.advance(KILL_AFTER_MS);
  assert.ok(c.killed.length >= 1);
  c.emit('exit', 0, null);
  assert.equal(exits.length, 0, 'its pipes are waited for');
  c.emit('close');
  c.emit('error', new Error('late'));
  clock.advance(DRAIN_MS);
  assert.equal(exits.length, 1);
  assert.equal(exits[0].code, 0);
  // one that left in time is not killed; a closed input or a kill that fails is noted, not thrown
  const quiet = spawning();
  const q = quiet.server.start();
  quiet.c.stdin.end = () => {
    throw new Error('closed');
  };
  quiet.c.stdout.emit('data', Buffer.from('{"url":"http://127.0.0.1:1"}\n'));
  await q;
  quiet.server.kill();
  quiet.c.emit('exit', 0, null);
  clock.advance(DRAIN_MS);
  const before = quiet.c.killed.length;
  clock.advance(KILL_AFTER_MS);
  assert.equal(quiet.c.killed.length, before);
  const stubborn = spawning();
  const s = stubborn.server.start();
  stubborn.c.stdout.emit('data', Buffer.from('{"url":"http://127.0.0.1:1"}\n'));
  await s;
  stubborn.c.pid = undefined;
  stubborn.c.kill = () => {
    throw Object.assign(new Error('gone'), { code: 'ESRCH' });
  };
  stubborn.server.kill();
  clock.advance(KILL_AFTER_MS);
});

test('a server that ends, fails to spawn or says nothing fails the start, with its last words', async (t) => {
  const clock = useFakeClock(t);
  const ended = spawning();
  const a = ended.server.start();
  ended.c.stderr.emit('data', Buffer.from('first\n'));
  ended.c.emit('exit', 1, null);
  // what it wrote just before exiting arrives after the exit
  ended.c.stderr.emit('data', Buffer.from('no database\n'));
  ended.c.emit('close');
  await assert.rejects(a, /ended before its server started \(code 1\) · no database/);
  const signalled = spawning();
  const k = signalled.server.start();
  signalled.c.emit('exit', null, 'SIGKILL');
  clock.advance(DRAIN_MS);
  await assert.rejects(k, /\(SIGKILL\)$/);
  const odd = spawning();
  const o = odd.server.start();
  odd.c.emit('exit', null, null);
  odd.c.emit('close');
  await assert.rejects(o, /ended before its server started$/);
  const broken = spawning();
  const b = broken.server.start();
  broken.c.emit('error', new Error('ENOENT'));
  await assert.rejects(b, /ENOENT/);
  const silent = spawning();
  const c = silent.server.start();
  clock.advance(START_TIMEOUT_MS);
  await assert.rejects(c, /did not start its server in time/);
  assert.equal(silent.c.stdin.ended, 1);
});

async function listen(t: any, handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

test('the client fills paths and queries, sends the password and words errors as the server does', async (t) => {
  const seen: { method: string; url: string; auth?: string; body: string }[] = [];
  const origin = await listen(t, (req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, body });
      if (req.url!.startsWith('/api/info')) return res.writeHead(200).end('{"version":"2.4.3"}');
      if (req.url!.includes('/interrupt')) return res.writeHead(204).end();
      if (req.url!.includes('/compact')) return res.writeHead(200).end('{"id":"cut');
      if (req.url!.includes('/fork')) return res.writeHead(404).end('{"_tag":"Session.NotFoundError","message":"Session not found"}');
      res.writeHead(500).end('"boom"');
    });
  });
  const client = createClient({ origin, authorization: 'Basic x' });
  assert.deepEqual(await client.call('info.get'), { version: '2.4.3' });
  assert.equal(await client.call('session.interrupt', { path: { sessionID: 'ses 1' } }), null);
  await assert.rejects(client.call('session.compact', { path: { sessionID: 's' }, body: {} }), /answered 200 with something unreadable/);
  await assert.rejects(client.call('session.fork', { path: { sessionID: 's' }, body: {} }), {
    message: 'Session not found',
    status: 404,
    tag: 'Session.NotFoundError',
  });
  await assert.rejects(client.call('agent.list', { directory: '/a b' }), /answered 500 to agent\.list/);
  assert.equal(seen[1].url, '/api/session/ses%201/interrupt');
  assert.equal(seen[0].auth, 'Basic x');
  assert.equal(seen[2].body, '{}');
  assert.equal(seen[4].url, '/api/agent?location%5Bdirectory%5D=%2Fa+b');
  assert.equal(urlOf('o', '/p', { query: { a: 1, b: null, c: undefined } }), 'o/p?a=1');
  assert.throws(() => urlOf('o', '/p/{id}', {}), /needs id/);
});

const documentWith = (names = Object.keys(WANTED)) => {
  const paths: any = {};
  for (const name of names) {
    const [method, path] = (WANTED as any)[name];
    (paths[path] ??= {})[method] = {};
  }
  return { paths };
};

test('a server lacking an operation is found out before it is used', async (t) => {
  let doc: unknown = documentWith(Object.keys(WANTED).filter((n) => n !== 'session.fork'));
  let status = 200;
  const origin = await listen(t, (_req, res) => res.writeHead(status).end(JSON.stringify(doc)));
  const client = createClient({ origin, authorization: 'Basic x' });
  assert.deepEqual(await client.missing(), ['session.fork']);
  doc = documentWith();
  assert.deepEqual(await client.missing(), []);
  doc = null;
  assert.equal((await client.missing()).length, Object.keys(OPERATIONS).length);
  status = 401;
  await assert.rejects(client.missing(), /no API document \(401\)/);
});

test('the generator writes each operation with its body type, and refuses a document that lacks one', () => {
  const spec: any = documentWith();
  spec.components = { schemas: { Rule: { type: 'object', properties: { action: { type: 'string' } }, required: ['action'] } } };
  spec.paths['/api/session'].post.requestBody = {
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: {
            id: { anyOf: [{ type: 'string' }, { type: 'null' }] },
            rules: { type: 'array', items: { $ref: '#/components/schemas/Rule' } },
          },
          required: ['rules'],
        },
      },
    },
  };
  const text = generate(spec);
  assert.match(text, /@typedef \{\{ id\?: string \| null, rules: Array<\{ action: string \}> \}\} SessionCreateBody/);
  assert.match(text, /'revert\.clear': \{ method: 'DELETE', path: '\/api\/session\/\{sessionID\}\/revert' \}/);
  assert.equal(typeOf({ enum: ['a', 1] }, {}), "'a' | 1");
  assert.equal(typeOf({ oneOf: [{ type: 'integer' }, {}] }, {}), 'unknown');
  assert.equal(typeOf({ type: 'object' }, {}), 'Record<string, unknown>');
  assert.equal(typeOf(undefined, {}), 'unknown');
  let deep: any = { type: 'string' };
  for (let i = 0; i < 6; i++) deep = { type: 'array', items: deep };
  assert.equal(typeOf(deep, {}), 'Array<Array<Array<Array<Array<Array<unknown>>>>>>');
  assert.equal(typeOf({ $ref: '#/d/Loop' }, { Loop: { $ref: '#/d/Loop' } }), 'unknown');
  assert.throws(() => generate({ paths: {} }), /has no GET \/api\/info/);
  const written: string[][] = [];
  const io = { read: () => JSON.stringify(spec), write: (f: string, s: string) => void written.push([f, s]) };
  assert.equal(main(['in.json'], io), OUT);
  assert.equal(main(['in.json', 'out.cjs'], io), 'out.cjs');
  assert.equal(written[1][1], text);
  assert.throws(() => main([], io), /Usage/);
});

test('SSE data is read across chunk borders; comments and other fields are skipped', () => {
  const got: string[] = [];
  const read = sseReader((d: string) => got.push(d));
  read('data:bare\n\n: ping\n\nevent: x\ndata: {"a"');
  read(':1}\r\n\r\ndata:two\ndata: lines\n\n');
  assert.deepEqual(got, ['bare', '{"a":1}', 'two\nlines']);
});

test('events arrive; a dropped stream reconnects and says there was a gap', async (t) => {
  const streams: http.ServerResponse[] = [];
  const origin = await listen(t, (req, res) => {
    assert.equal(req.headers.authorization, 'Basic x');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"type":"server.connected","data":{}}\n\n');
    streams.push(res);
  });
  const events: any[] = [];
  let gaps = 0;
  const feed = followEvents({
    client: createClient({ origin, authorization: 'Basic x' }),
    onEvent: (e: any) => events.push(e),
    onGap: () => void gaps++,
    sleep: async () => {},
  });
  await feed.ready;
  streams[0].write('data: {"type":"one"}\n\n');
  await waitFor(() => events.length === 1);
  streams[0].end();
  await waitFor(() => streams.length === 2 && gaps === 1);
  streams[1].write('data: {"type":"two"}\n\n');
  await waitFor(() => events.length === 2);
  feed.close();
  const plain = followEvents({ client: createClient({ origin, authorization: 'Basic x' }), onEvent: () => {}, sleep: async () => {} });
  await plain.ready;
  streams[2].end();
  await waitFor(() => streams.length === 4);
  plain.close();
});

const hello = 'data: {"type":"server.connected"}\n\n';
const answering = (body: () => string) => ({ origin: 'o', authorization: 'a', fetch: async () => new Response(body()) });

test('a server never reached fails the start; one that only says hello is lost for good', async (t) => {
  const refused = followEvents({
    client: { origin: 'o', authorization: 'a', fetch: async () => new Response('', { status: 401 }) },
    onEvent: () => {},
  });
  await assert.rejects(refused.ready, /refused its event stream \(401\)/);
  let calls = 0;
  const sleeps: number[] = [];
  const lost: Error[] = [];
  const flapping = followEvents({
    client: answering(() => (calls++, hello)),
    onEvent: () => {},
    onLost: (e: Error) => lost.push(e),
    sleep: async (ms: number) => void sleeps.push(ms),
  });
  await flapping.ready;
  await waitFor(() => lost.length === 1);
  assert.equal(calls, MAX_FAILURES);
  assert.equal(sleeps.at(-1), 2000);
  // a refusal after a good start counts the same
  let n = 0;
  const gone: Error[] = [];
  const broken = followEvents({
    client: {
      origin: 'o',
      authorization: 'a',
      fetch: async () => {
        if (n++ === 0) return new Response(hello);
        throw new Error('refused');
      },
    },
    onEvent: () => {},
    onLost: (e: Error) => gone.push(e),
    sleep: async () => {},
  });
  await broken.ready;
  await waitFor(() => gone.length === 1);
  // a wait that fails ends the following
  const failed: Error[] = [];
  const stuck = followEvents({
    client: answering(() => hello),
    onEvent: () => {},
    onLost: (e: Error) => failed.push(e),
    sleep: async () => {
      throw new Error('no more');
    },
  });
  await stuck.ready;
  await waitFor(() => failed.length === 1);
});

test('an event its reader cannot take costs that event only, and nothing arrives after a close', async () => {
  const got: string[] = [];
  let feed: { ready: Promise<void>; close: () => void } | null = null;
  let streams = 0;
  feed = followEvents({
    client: answering(() => (streams++, `${hello}data: {"type":"x"}\n\ndata: not json\n\ndata: {"type":"y"}\n\ndata: {"type":"z"}\n\n`)),
    onEvent: (e: { type: string }) => {
      got.push(e.type);
      if (e.type === 'x') throw new Error('reader');
      if (e.type === 'y') feed!.close();
    },
    sleep: async () => {},
  });
  await feed!.ready;
  await waitFor(() => got.includes('y'));
  assert.deepEqual(got, ['x', 'y']);
  assert.equal(streams, 1);
});

test('a stream that stayed up counts as working; the first connection has a time limit', async (t) => {
  const clock = useFakeClock(t);
  const silent = followEvents({
    client: {
      origin: 'o',
      authorization: 'a',
      fetch: (_url: string, o: { signal: AbortSignal }) =>
        new Promise((_r, reject) => o.signal.addEventListener('abort', () => reject(o.signal.reason))),
    },
    onEvent: () => {},
  });
  clock.advance(CONNECT_TIMEOUT_MS);
  await assert.rejects(silent.ready, /no events in time/);
  const closed = followEvents({
    client: {
      origin: 'o',
      authorization: 'a',
      fetch: (_url: string, o: { signal: AbortSignal }) =>
        new Promise((_r, reject) => o.signal.addEventListener('abort', () => reject(new Error('aborted')))),
    },
    onEvent: () => {},
  });
  closed.close();
  await assert.rejects(closed.ready, /was stopped/);
  // the default wait between reconnects runs on the app's clock; streams that each stayed up never count as lost
  const open: ReadableStreamDefaultController<Uint8Array>[] = [];
  let lost = 0;
  const timed = followEvents({
    client: {
      origin: 'o',
      authorization: 'a',
      fetch: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(new TextEncoder().encode(hello));
              open.push(c);
            },
          }),
        ),
    },
    onEvent: () => {},
    onLost: () => void lost++,
  });
  await timed.ready;
  for (let i = 1; i <= MAX_FAILURES + 1; i++) {
    await waitFor(() => open.length === i, 'a reconnect', { step: () => clock.advance(100) });
    await new Promise((r) => setImmediate(r));
    clock.advance(STABLE_MS);
    open[i - 1].close();
  }
  await waitFor(() => open.length === MAX_FAILURES + 2, 'a reconnect', { step: () => clock.advance(100) });
  assert.equal(lost, 0);
  timed.close();
});

test('serve is spawned in its own process group through the process port', async (t) => {
  const c = child();
  const spawned: any[] = [];
  const previous = installProc({ ...require('node:child_process'), spawn: (...a: any[]) => (spawned.push(a), c) });
  t.after(() => installProc(previous));
  const server = new ServeProcess({ command: '/bin/opencode', env: {}, cwd: '/' });
  const started = server.start();
  c.stdout.emit('data', Buffer.from('{"url":"http://127.0.0.1:9"}\n'));
  await started;
  assert.equal(spawned.length, 1);
  assert.deepEqual(spawned[0][1], ['serve', '--stdio', '--port', '0']);
});

test('the generator runs from the command line', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gen-opencode-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const from = path.join(dir, 'openapi.json');
  const to = path.join(dir, 'out.cjs');
  writeFileSync(from, JSON.stringify(documentWith()));
  const said = execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/gen-opencode-client.mjs', import.meta.url)), from, to]);
  assert.equal(String(said).trim(), to);
  assert.match(readFileSync(to, 'utf8'), /module\.exports = \{ OPERATIONS \};/);
});
