// MoPilot's own opencode server (electron/harness/opencode): started lazily on 127.0.0.1 with a password made for the run, asked for
// the connected providers' models and for the ways to connect a provider, against a fake opencode HTTP server and a fake process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { useFakeClock } from './support/ports/clock.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { OpencodeServe, OpencodeService } = require('../electron/harness/opencode/index.cjs');
const { IDLE_MS, START_TIMEOUT_MS } = require('../electron/harness/opencode/serve.cjs');
const { modelsFromProviders, modelsFromApi, isFree } = require('../electron/harness/opencode/catalog.cjs');

type Route = (req: { method: string; url: string; body: any }) => [number, unknown] | [number, unknown, string];

/** A fake opencode server: it answers only the request that carries its password; `calls` is what it saw. */
async function fakeServer(route: Route, password = () => passwordOf.value) {
  const calls: { method: string; url: string; body: any }[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const expected = `Basic ${Buffer.from(`opencode:${password()}`).toString('base64')}`;
      if (req.headers.authorization !== expected) {
        res.writeHead(401).end();
        return;
      }
      const raw = Buffer.concat(chunks).toString();
      const call = { method: req.method!, url: req.url!, body: raw ? JSON.parse(raw) : undefined };
      calls.push(call);
      const [status, body, text] = route(call);
      res.writeHead(status, { 'content-type': 'application/json' }).end(text ?? (body === undefined ? '' : JSON.stringify(body)));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { calls, port, close: () => new Promise<void>((r) => server.close(() => r())) };
}
const passwordOf = { value: '' };

function fakeChild() {
  const c: any = new EventEmitter();
  c.stdout = new EventEmitter();
  c.stderr = Object.assign(new EventEmitter(), { resume() {} });
  c.killed = 0;
  c.kill = () => {
    c.killed++;
    c.emit('exit', null);
    return true;
  };
  return c;
}

/** A serve whose process is fake: `launch(child, env)` is what the process would print and do once started. */
function serveWith(port: () => number, o: { resolve?: () => unknown; say?: (c: any) => void } = {}) {
  const children: any[] = [];
  const spawned: { command: string; args: string[]; options: any }[] = [];
  const serve = new OpencodeServe({
    resolve: o.resolve ?? (() => ({ bin: '/bin/opencode', env: { PATH: '/bin' }, cwd: '/tmp' })),
    spawn: (command: string, args: string[], options: any) => {
      const child = fakeChild();
      children.push(child);
      spawned.push({ command, args, options });
      passwordOf.value = options.env.OPENCODE_SERVER_PASSWORD;
      queueMicrotask(() =>
        (o.say ?? ((c) => c.stdout.emit('data', Buffer.from(`opencode server listening on http://127.0.0.1:${port()}\n`))))(child),
      );
      return child;
    },
  });
  return { serve, children, spawned };
}

test('the server starts once on 127.0.0.1 with a random password in its environment only, and every request carries it', async (t) => {
  useFakeClock(t);
  const fake = await fakeServer(({ url }) => (url === '/global/health' ? [200, { healthy: true }] : [200, null, '']));
  t.after(fake.close);
  const { serve, spawned, children } = serveWith(() => fake.port);
  const a = await serve.request('GET', '/global/health');
  // more output after the address is ignored
  children[0].stdout.emit('data', Buffer.from('more\n'));
  assert.deepEqual(a, { status: 200, body: { healthy: true } });
  assert.deepEqual((await serve.request('GET', '/empty')).body, null);
  assert.equal(spawned.length, 1);
  const { args, options } = spawned[0];
  const all = [spawned[0].command, ...args].join(' ');
  assert.match(all, /serve --hostname 127\.0\.0\.1 --port 0/);
  assert.match(options.env.OPENCODE_SERVER_PASSWORD, /^[0-9a-f]{48}$/);
  assert.equal(options.env.OPENCODE_PASSWORD, options.env.OPENCODE_SERVER_PASSWORD);
  assert.equal(options.env.OPENCODE_SERVER_USERNAME, 'opencode');
  assert.equal(all.includes(options.env.OPENCODE_SERVER_PASSWORD), false, 'the password is never an argument');
  // a request without it is refused by the server itself
  const bare = await fetch(`http://127.0.0.1:${fake.port}/global/health`);
  assert.equal(bare.status, 401);
  // a body is sent as JSON; a reply that is not JSON comes back as text
  const fake2 = await fakeServer(() => [200, null, 'plain']);
  t.after(fake2.close);
  const other = serveWith(() => fake2.port);
  assert.equal((await other.serve.request('POST', '/x', { a: 1 })).body, 'plain');
  assert.deepEqual(fake2.calls[0].body, { a: 1 });
});

test('a server that is not installed, ends, or never says where it listens fails the request and leaves the next one to start again', async (t) => {
  const clock = useFakeClock(t);
  const none = serveWith(() => 0, { resolve: () => null });
  await assert.rejects(none.serve.request('GET', '/x'), /not installed/);

  const quick = serveWith(() => 0, { say: (c) => c.emit('exit', 1) });
  await assert.rejects(quick.serve.request('GET', '/x'), /ended before its server started/);

  const broken = serveWith(() => 0, { say: (c) => c.emit('error', new Error('spawn ENOENT')) });
  await assert.rejects(broken.serve.request('GET', '/x'), /ENOENT/);
  assert.equal(broken.children[0].killed, 1);

  // a line naming another host is not the server's address; a stderr line is ignored
  const elsewhere = serveWith(() => 0, {
    say: (c) => {
      c.stderr.emit('data', Buffer.from('warning'));
      c.stdout.emit('data', Buffer.from('opencode server listening on http://0.0.0.0:9\n'));
    },
  });
  const pending = elsewhere.serve.request('GET', '/x');
  const failed = assert.rejects(pending, /in time/);
  await waitFor(() => clock.pending > 0, 'the start timer');
  clock.advance(START_TIMEOUT_MS);
  await failed;
  assert.equal(elsewhere.children[0].killed, 1);

  // after a failed start the next request spawns another process
  const fake = await fakeServer(() => [200, { ok: true }]);
  t.after(fake.close);
  let calls = 0;
  const retry = serveWith(() => fake.port, {
    say: (c) => (calls++ === 0 ? c.emit('exit', 1) : c.stdout.emit('data', Buffer.from(`listening on http://127.0.0.1:${fake.port}\n`))),
  });
  await assert.rejects(retry.serve.request('GET', '/x'));
  assert.deepEqual((await retry.serve.request('GET', '/x')).body, { ok: true });
  assert.equal(retry.children.length, 2);
});

test('the server stops after it has been idle, when it exits, and when asked; a kill that throws is noted, not raised', async (t) => {
  const clock = useFakeClock(t);
  const fake = await fakeServer(() => [200, {}]);
  t.after(fake.close);
  const { serve, children } = serveWith(() => fake.port);
  await serve.request('GET', '/a');
  clock.advance(IDLE_MS - 1);
  assert.equal(children[0].killed, 0);
  await serve.request('GET', '/a');
  clock.advance(IDLE_MS - 1);
  assert.equal(children[0].killed, 0, 'a request restarts the idle time');
  clock.advance(1);
  assert.equal(children[0].killed, 1);
  // the next request starts another process
  await serve.request('GET', '/a');
  assert.equal(children.length, 2);
  // the process ending by itself resets it too
  children[1].emit('exit', 1);
  await serve.request('GET', '/a');
  assert.equal(children.length, 3);
  serve.stop();
  assert.equal(children[2].killed, 1);
  serve.stop();
  // a kill that throws
  const throwing = new OpencodeServe({
    resolve: () => null,
    kill: () => {
      throw new Error('gone');
    },
  });
  throwing.child = fakeChild();
  throwing.stop();
});

const serviceOn = async (t: any, route: Route, o: { open?: (u: string) => unknown; popular?: string[] } = {}) => {
  useFakeClock(t);
  const fake = await fakeServer(route);
  t.after(fake.close);
  const { serve } = serveWith(() => fake.port);
  const service = new OpencodeService({ serve, ...(o.open ? { open: o.open } : {}), ...(o.popular ? { popular: o.popular } : {}) });
  return { service, fake };
};

const V1 = {
  all: [
    {
      id: 'opencode',
      name: 'OpenCode Zen',
      models: {
        'big-pickle': {
          id: 'big-pickle',
          name: 'Big Pickle',
          cost: { input: 0, output: 0 },
          limit: { context: 200000, output: 8192 },
          status: 'active',
        },
        paid: { name: 'Paid', cost: { input: 1.5, output: 6 }, limit: { context: 1000000, output: 0 } },
        junk: 'x',
      },
    },
    { id: 'openai', name: 'OpenAI', models: { 'gpt-x': { id: 'gpt-x', cost: { input: 0 }, limit: { context: 100 } } } },
    { id: 'ghost', models: { m: { id: 'm' } } },
    { id: 'nameless', models: { m: { id: 'm', name: 'M' } } },
    'bad',
  ],
  connected: ['opencode', 'openai', 'nameless'],
};

test('the catalog lists the connected providers’ models with real windows and prices, and opencode’s own free rule from the data (1.x)', async (t) => {
  const { service } = await serviceOn(t, ({ url }) => (url === '/global/health' ? [200, { version: '1.19.3' }] : [200, V1]));
  const models = await service.catalog();
  assert.deepEqual(
    models.map((m: any) => [m.id, m.name, m.free, m.context, m.output, m.inputPrice, m.outputPrice, m.providerName]),
    [
      ['opencode/big-pickle', 'Big Pickle', true, 200000, 8192, 0, 0, 'OpenCode Zen'],
      ['opencode/paid', 'Paid', false, 1000000, null, 1.5, 6, 'OpenCode Zen'],
      ['openai/gpt-x', 'gpt-x', false, 100, null, 0, null, 'OpenAI'],
      ['nameless/m', 'M', false, null, null, null, null, 'nameless'],
    ],
  );
  // a name opencode doesn't carry does not make a model free, and nor does a price of zero at another provider
  assert.equal(isFree('openai', 0), false);
  assert.equal(isFree('opencode', 1), false);
  assert.deepEqual(modelsFromProviders(null), []);
  assert.deepEqual(modelsFromProviders({ all: [{ id: 'x', models: {} }] }), []);
});

test('2.x lists enabled models from /api/model, priced by the entry with no context tier', async (t) => {
  const body = {
    data: [
      {
        providerID: 'opencode',
        modelID: 'free-one',
        name: 'Free One',
        enabled: true,
        cost: [{ input: 0, output: 0, cache: {} }],
        limit: { context: 128000, output: 4096 },
        status: 'beta',
      },
      {
        providerID: 'p',
        modelID: 'tiered',
        enabled: true,
        cost: [
          { tier: { type: 'context', size: 200000 }, input: 9, output: 9 },
          { input: 3, output: 6 },
        ],
        limit: { context: 5 },
      },
      { providerID: 'p', modelID: 'only-tier', cost: [{ tier: { type: 'context', size: 1 }, input: 7, output: 8 }] },
      { providerID: 'p', modelID: 'nocost' },
      { providerID: 'p', modelID: 'off', enabled: false },
      { modelID: 'orphan' },
    ],
  };
  const { service } = await serviceOn(t, ({ url }) => (url === '/global/health' ? [200, { version: '2.4.3' }] : [200, body]));
  const models = await service.catalog();
  assert.deepEqual(
    models.map((m: any) => [m.id, m.free, m.context, m.inputPrice, m.status]),
    [
      ['opencode/free-one', true, 128000, 0, 'beta'],
      ['p/tiered', false, 5, 3, 'active'],
      ['p/only-tier', false, null, 7, 'active'],
      ['p/nocost', false, null, null, 'active'],
    ],
  );
  assert.deepEqual(modelsFromApi(null), []);
});

test('a server that answers with an error lists nothing, and a health answer without a version is 1.x', async (t) => {
  let health = 500;
  const { service } = await serviceOn(t, ({ url }) => (url === '/global/health' ? [health, {}] : [503, {}]));
  await assert.rejects(service.catalog(), /no models \(503\)/);
  await assert.rejects(service.providers(), /no providers \(503\/503\)/);
  assert.equal(await service.api(), 'v1');
  health = 200;
  service.stop();
});

test('a health answer that is empty or has no version is 1.x', async (t) => {
  const empty = await serviceOn(t, () => [200, null, '']);
  assert.equal(await empty.service.api(), 'v1');
  const none = await serviceOn(t, () => [200, {}]);
  assert.equal(await none.service.api(), 'v1');
});

test('a health check that cannot be made is asked again next time', async (t) => {
  useFakeClock(t);
  const { serve } = serveWith(() => 0, { resolve: () => null });
  const service = new OpencodeService({ serve });
  await assert.rejects(service.api(), /not installed/);
  await assert.rejects(service.api(), /not installed/);
});

const AUTH = {
  openai: [
    { type: 'oauth', label: 'ChatGPT (browser)' },
    { type: 'oauth', label: 'ChatGPT (headless)' },
    { type: 'api', label: 'Manually enter API Key' },
  ],
  zed: [{ type: 'wellknown' }],
  odd: 'x',
};
const KEY = [{ index: 0, kind: 'key', label: 'API key' }];

test('every provider in the catalog is listed, by name: those a plugin signs in keep their ways, the rest take a key (1.x)', async (t) => {
  // /provider/auth names a handful; /provider lists hundreds, among them the ones that take a plain key
  const free = { cost: { input: 0 } };
  const paid = { cost: { input: 2 } };
  const { service } = await serviceOn(
    t,
    ({ url }) =>
      url === '/global/health'
        ? [200, { version: '1.19.3' }]
        : url === '/provider/auth'
          ? [200, AUTH]
          : [
              200,
              {
                all: [
                  { id: 'openai', name: 'OpenAI', models: { a: paid } },
                  { id: 'anthropic', name: 'Anthropic', models: { a: paid, b: paid } },
                  {
                    id: 'opencode',
                    name: 'OpenCode Zen',
                    models: { f: free, g: free, h: paid, j: 'junk', k: { cost: 'free' }, m: { cost: { input: 'free' } } },
                  },
                  { id: 'zed', name: 'Zed' },
                  { id: 'bare', name: 4, models: 'x' },
                  { name: 'x' },
                  7,
                ],
                connected: ['opencode', 'anthropic'],
              },
            ],
    { popular: ['openai', 'anthropic'] },
  );
  assert.deepEqual(await service.providers(), [
    { id: 'anthropic', name: 'Anthropic', connected: true, methods: KEY, models: 2, builtin: false, removable: true, popular: 1 },
    { id: 'bare', name: 'bare', connected: false, methods: KEY, models: 0, builtin: false, removable: true, popular: null },
    { id: 'odd', name: 'odd', connected: false, methods: KEY, models: 0, builtin: false, removable: true, popular: null },
    {
      id: 'openai',
      name: 'OpenAI',
      connected: false,
      methods: [
        { index: 0, kind: 'browser', label: 'ChatGPT (browser)' },
        { index: 1, kind: 'browser', label: 'ChatGPT (headless)' },
        { index: 2, kind: 'key', label: 'Manually enter API Key' },
      ],
      models: 1,
      builtin: false,
      removable: true,
      popular: 0,
    },
    { id: 'opencode', name: 'OpenCode Zen', connected: true, methods: KEY, models: 2, builtin: true, removable: false, popular: null },
    { id: 'zed', name: 'Zed', connected: false, methods: KEY, models: 0, builtin: false, removable: true, popular: null },
  ]);
});

test('2.x providers: those with a key method, connected when they hold a connection, removed in the terminal', async (t) => {
  const data = [
    { id: 'zeta', name: 'Zeta', methods: [{ type: 'key' }, { type: 'oauth' }], connections: [{}] },
    { id: 'alpha', methods: [{ type: 'key' }] },
    { id: 'opencode', name: 'OpenCode', methods: [{ type: 'key' }] },
    { id: 'env-only', name: 'Env', methods: [{ type: 'env' }], connections: [] },
    { name: 'no id' },
    { id: 'no-methods', name: 'None' },
  ];
  const { service } = await serviceOn(t, ({ url }) => (url === '/global/health' ? [200, { version: '2.0.0' }] : [200, { data }]));
  assert.deepEqual(await service.providers(), [
    { id: 'alpha', name: 'alpha', connected: false, methods: KEY, models: 0, builtin: false, removable: false, popular: null },
    { id: 'opencode', name: 'OpenCode', connected: false, methods: KEY, models: 0, builtin: true, removable: false, popular: null },
    { id: 'zeta', name: 'Zeta', connected: true, methods: KEY, models: 0, builtin: false, removable: false, popular: null },
  ]);
  const empty = await serviceOn(t, ({ url }) => (url === '/global/health' ? [200, { version: '2.0.0' }] : [200, {}]));
  assert.deepEqual(await empty.service.providers(), []);
  const down = await serviceOn(t, ({ url }) => (url === '/global/health' ? [200, { version: '2.0.0' }] : [500, {}]));
  await assert.rejects(down.service.providers(), /no providers \(500\)/);
});

test('an API key goes to the server’s auth store as one request and comes back nowhere', async (t) => {
  const { service, fake } = await serviceOn(t, ({ url, method }) =>
    url === '/global/health'
      ? [200, { version: '1.19.3' }]
      : url.startsWith('/auth/bad')
        ? [400, {}]
        : method === 'DELETE'
          ? [200, true]
          : [200, true],
  );
  assert.equal(await service.setKey('openai', ' sk-test '), undefined);
  assert.deepEqual(fake.calls.at(-1), { method: 'PUT', url: '/auth/openai', body: { type: 'api', key: 'sk-test' } });
  await assert.rejects(service.setKey('bad', 'k'), /did not accept the key \(400\)/);
  await assert.rejects(service.setKey('bad id', 'k'), /Not a provider/);
  await assert.rejects(service.setKey('openai', '  '), /Enter a key/);
  await assert.rejects(service.setKey('openai', 7 as any), /Enter a key/);
  await service.disconnect('openai');
  assert.equal(fake.calls.at(-1)!.method, 'DELETE');
  await assert.rejects(service.disconnect('bad'), /did not disconnect/);
  await assert.rejects(service.disconnect('a/b'), /Not a provider/);
  // the key is in no reply of the service
  assert.equal(JSON.stringify(await service.providers().catch(() => null)).includes('sk-test'), false);
});

test('2.x connects a key through its integration and leaves a sign-in and a disconnect to the terminal', async (t) => {
  const { service, fake } = await serviceOn(t, ({ url }) => (url === '/global/health' ? [200, { version: '2.1.0' }] : [200, {}]));
  await service.setKey('openai', 'k');
  assert.deepEqual(fake.calls.at(-1), { method: 'POST', url: '/api/integration/openai/connect/key', body: { key: 'k' } });
  await assert.rejects(service.disconnect('openai'), /terminal/);
  await assert.rejects(service.signIn('openai', 0), /terminal/);
});

test('a browser sign-in opens only the web page the server names, then finishes with the browser or a pasted code', async (t) => {
  const opened: string[] = [];
  let reply: [number, unknown] = [200, { url: 'https://auth.example/login', method: 'code', instructions: 'Paste the code' }];
  const { service, fake } = await serviceOn(
    t,
    ({ url }) =>
      url === '/global/health'
        ? [200, { version: '1.19.3' }]
        : url.endsWith('/authorize')
          ? reply
          : url.includes('bad')
            ? [500, {}]
            : [200, true],
    { open: (u) => opened.push(u) },
  );
  assert.deepEqual(await service.signIn('openai', 0), { mode: 'code', instructions: 'Paste the code' });
  assert.deepEqual(opened, ['https://auth.example/login']);
  assert.deepEqual(fake.calls.at(-1), { method: 'POST', url: '/provider/openai/oauth/authorize', body: { method: 0 } });
  reply = [200, { url: 'http://localhost:1455/auth', method: 'auto' }];
  assert.deepEqual(await service.signIn('openai', 1), { mode: 'auto', instructions: null });
  reply = [200, { url: 'file:///etc/passwd', method: 'auto' }];
  await assert.rejects(service.signIn('openai', 0), /did not start the sign-in/);
  reply = [200, null];
  await assert.rejects(service.signIn('openai', 0), /did not start the sign-in/);
  reply = [500, {}];
  await assert.rejects(service.signIn('openai', 0), /did not start/);
  assert.equal(opened.length, 2);
  await assert.rejects(service.signIn('x y', 0), /Not a sign-in/);
  await assert.rejects(service.signIn('openai', -1), /Not a sign-in/);
  await assert.rejects(service.signIn('openai', 1.5), /Not a sign-in/);

  await service.finishSignIn('openai', 0, 'abc');
  assert.deepEqual(fake.calls.at(-1), { method: 'POST', url: '/provider/openai/oauth/callback', body: { method: 0, code: 'abc' } });
  await service.finishSignIn('openai', 1, null);
  assert.deepEqual(fake.calls.at(-1)!.body, { method: 1 });
  await assert.rejects(service.finishSignIn('bad', 0, null), /did not finish \(500\)/);
  await assert.rejects(service.finishSignIn('bad id', 0, null), /Not a sign-in/);
  await assert.rejects(service.finishSignIn('openai', NaN, null), /Not a sign-in/);
});

test('with no way to open a link the sign-in fails instead of waiting', async (t) => {
  const { service } = await serviceOn(t, ({ url }) =>
    url === '/global/health' ? [200, { version: '1.0.0' }] : [200, { url: 'https://a.example/', method: 'auto' }],
  );
  await assert.rejects(service.signIn('openai', 0), /No way to open a link/);
});
