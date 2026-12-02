// MoPilot's opencode service against a 2.x server (electron/harness/opencode/v2.cjs): its health route is a page and its version is at
// /api/info; its catalog is empty for a moment after it starts; connections are credentials; a sign-in is an attempt. Fake server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serviceOn } from './support/opencode-fakes.ts';

const { infoMajor } = createRequire(import.meta.url)('../electron/harness/opencode/v2.cjs');

type Reply = [number, unknown];
const page = '<!doctype html><html></html>';
/** A 2.x server: `info` answers /api/info, `routes` the rest by "METHOD path". */
const server = (routes: Record<string, (body: any, n: number) => Reply>, info: Reply = [200, { version: '2.4.3' }]) =>
  (() => {
    const seen = new Map<string, number>();
    return ({ method, url, body }: { method: string; url: string; body: any }): [number, unknown] | [number, unknown, string] => {
      if (url === '/global/health') return [200, null, page];
      if (url === '/api/info') return info;
      const key = `${method} ${url}`;
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return routes[key]?.(body, n) ?? [404, {}];
    };
  })();

const key = { type: 'key' };
const oauth = (id: string, label: string) => ({ type: 'oauth', id, label });
const catalog = [
  {
    id: 'openai',
    name: 'OpenAI',
    methods: [key, { type: 'env', names: ['OPENAI_API_KEY'] }, oauth('chatgpt', 'Sign in with ChatGPT'), oauth('dev', 'Device')],
    connections: [],
  },
  { id: 'anthropic', name: 'Anthropic', methods: [key], connections: [{ type: 'credential', id: 'cr1', label: 'x', method: 'key' }] },
  {
    id: 'github-copilot',
    name: 'GitHub Copilot',
    methods: [oauth('device', 'Login')],
    connections: [{ type: 'credential', id: 'cr2', label: 'y', method: 'oauth' }],
  },
  { id: 'google', name: 'Google', methods: [key], connections: [{ type: 'env', name: 'GOOGLE_API_KEY' }] },
  { id: 'opencode', name: 'OpenCode', methods: [key, oauth('d', 'OpenCode account')], connections: [] },
  { id: 'nomethods', name: 'No methods' },
  { id: 'noname', methods: [key, { type: 'oauth', id: 'x' }] },
  { id: 'cmd', name: 'Cmd', methods: [{ type: 'command', id: 'c', label: 'c', command: ['x'] }], connections: [] },
  { id: 'odd', name: 'Odd', methods: ['x', { type: 'key', label: 7 }], connections: ['z'] },
  { name: 'no id' },
  'junk',
];
const free = { providerID: 'opencode', modelID: 'big-pickle', name: 'Big Pickle', enabled: true, cost: [{ input: 0, output: 0 }] };
const paid = { providerID: 'opencode', modelID: 'paid', name: 'Paid', enabled: true, cost: [{ input: 2, output: 4 }] };
const own = { providerID: 'anthropic', modelID: 'sonnet', name: 'Sonnet', enabled: true, cost: [{ input: 3, output: 15 }] };

test('a server whose health answer is a page is told apart by /api/info: 2.x reads /api/*, a page with no version stays 1.x', async (t) => {
  const two = await serviceOn(t, server({}));
  assert.equal(await two.service.api(), 'v2');
  const none = await serviceOn(t, server({}, [200, { name: 'x' }]));
  assert.equal(await none.service.api(), 'v1');
  const failing = await serviceOn(t, server({}, [500, null]));
  assert.equal(await failing.service.api(), 'v1');
  const one = await serviceOn(t, server({}, [200, { version: '1.4.0' }]));
  assert.equal(await one.service.api(), 'v1');
});

test('the providers read again while a fresh server fills its catalog; sources are credentials or the environment; models are counted', async (t) => {
  let waits = 0;
  const { service } = await serviceOn(
    t,
    server({
      'GET /api/integration': (_b, n) => [200, { data: n < 3 ? [] : catalog }],
      'GET /api/model': () => [200, { data: [free, free, paid, own] }],
    }),
    { popular: ['openai', 'anthropic'], sleep: async () => void (waits += 1) },
  );
  const rows = await service.providers();
  assert.equal(waits, 2, 'two empty answers were waited out');
  const by = (id: string) => rows.find((r: any) => r.id === id);
  assert.deepEqual(
    rows.map((r: any) => r.name),
    ['Anthropic', 'GitHub Copilot', 'Google', 'noname', 'Odd', 'OpenAI', 'OpenCode'],
    'by name; a provider with no key or sign-in way, no id or no record is left out',
  );
  assert.deepEqual(by('openai').methods, [
    { index: 0, kind: 'key', label: 'API key' },
    { index: 2, kind: 'browser', label: 'Sign in with ChatGPT' },
    { index: 3, kind: 'browser', label: 'Device' },
  ]);
  assert.deepEqual([by('openai').popular, by('anthropic').popular, by('google').popular], [0, 1, null]);
  // how each is connected
  assert.deepEqual([by('anthropic').connected, by('anthropic').via, by('anthropic').removable], [true, 'key', true]);
  assert.deepEqual([by('github-copilot').via, by('github-copilot').removable], ['browser', true]);
  assert.deepEqual([by('google').via, by('google').removable], ['other', false], 'a key from the environment stays');
  assert.deepEqual([by('openai').connected, by('openai').via], [false, null]);
  assert.equal(by('odd').methods[0].label, 'API key', 'a label that is not text is the default');
  assert.deepEqual(
    by('noname').methods.map((m: any) => m.label),
    ['API key', 'Sign in'],
    'no label, no name: the id and the plain words',
  );
  assert.equal(by('noname').connected, false, 'no connections listed is none');
  // the free provider counts its free models; another counts its own
  assert.deepEqual([by('opencode').models, by('opencode').builtin, by('opencode').removable], [2, true, false]);
  assert.equal(by('anthropic').models, 1);
  assert.equal(by('openai').last4, null);
});

test('an empty catalog is waited for a bounded time, then listed as it is; an error answer is an error', async (t) => {
  let waits = 0;
  const empty = await serviceOn(t, server({ 'GET /api/integration': () => [200, { data: [] }], 'GET /api/model': () => [503, {}] }), {
    sleep: async () => void (waits += 1),
  });
  assert.deepEqual(await empty.service.providers(), []);
  assert.equal(waits, 20);
  const text = await serviceOn(t, server({ 'GET /api/integration': () => [200, 'not json'], 'GET /api/model': () => [200, 'no'] }));
  assert.deepEqual(await text.service.providers(), [], 'an answer that is not a record lists nothing');
  const down = await serviceOn(t, server({ 'GET /api/integration': () => [500, {}] }));
  await assert.rejects(down.service.providers(), /no providers \(500\)/);
  await assert.rejects(down.service.catalog(), /no models \(404\)/);
});

test('the models come from /api/model once the catalog has filled', async (t) => {
  const { service } = await serviceOn(t, server({ 'GET /api/model': (_b, n) => [200, { data: n < 2 ? [] : [free, own] }] }));
  const models = await service.catalog();
  assert.deepEqual(
    models.map((m: any) => [m.id, m.free]),
    [
      ['opencode/big-pickle', true],
      ['anthropic/sonnet', false],
    ],
  );
});

test('removing a provider deletes each credential it holds, and refuses when it holds none or the server refuses', async (t) => {
  const deleted: string[] = [];
  let refuse = false;
  const { service } = await serviceOn(
    t,
    server({
      'GET /api/integration/anthropic': () => [
        200,
        { data: { connections: [{ type: 'credential', id: 'a' }, { type: 'credential', id: 'b' }, { type: 'env', name: 'E' }, 'x'] } },
      ],
      'GET /api/integration/google': () => [200, { data: { connections: [{ type: 'env', name: 'E' }] } }],
      'DELETE /api/credential/a': () => (deleted.push('a'), [204, null]),
      'DELETE /api/credential/b': () => (deleted.push('b'), refuse ? [500, {}] : [204, null]),
    }),
  );
  await service.disconnect('anthropic');
  assert.deepEqual(deleted, ['a', 'b']);
  await assert.rejects(service.disconnect('google'), /holds no credential/);
  await assert.rejects(service.disconnect('missing'), /holds no credential/);
  refuse = true;
  await assert.rejects(service.disconnect('anthropic'), /did not disconnect it \(500\)/);
});

const methods = [key, oauth('chatgpt', 'Sign in with ChatGPT')];
const integration = () => [200, { data: { id: 'openai', methods } }] as Reply;

test('a browser sign-in opens the attempt’s page, then finishes when the browser does', async (t) => {
  const opened: string[] = [];
  const posts: unknown[] = [];
  const { service } = await serviceOn(
    t,
    server({
      'GET /api/integration/openai': integration,
      'POST /api/integration/openai/connect/oauth': (b) => (
        posts.push(b), [200, { data: { attemptID: 'at1', url: 'https://auth.example/x', mode: 'auto', instructions: 'Enter ABCD' } }]
      ),
      'GET /api/integration/openai/connect/oauth/at1': (_b, n) => [200, { data: { status: n < 3 ? 'pending' : 'complete' } }],
    }),
    { open: (u) => opened.push(u) },
  );
  assert.deepEqual(await service.signIn('openai', 1), { mode: 'auto', instructions: 'Enter ABCD' });
  assert.deepEqual(opened, ['https://auth.example/x']);
  assert.deepEqual(posts, [{ methodID: 'chatgpt' }]);
  await service.finishSignIn('openai', 1, null);
  await assert.rejects(service.finishSignIn('openai', 1, null), /did not start/, 'an attempt finishes once');
});

test('a sign-in with a code hands the code over; a refused code, a failed poll and an ended attempt say so', async (t) => {
  let mode = 'code';
  let poll: Reply = [200, { data: { status: 'failed' } }];
  let complete: Reply = [204, null];
  const { service } = await serviceOn(
    t,
    server({
      'GET /api/integration/openai': integration,
      'POST /api/integration/openai/connect/oauth': () => [200, { data: { attemptID: 'at2', url: 'https://auth.example/y', mode } }],
      'POST /api/integration/openai/connect/oauth/at2/complete': (b) => (((complete as any).sent = b), complete),
      'GET /api/integration/openai/connect/oauth/at2': () => poll,
    }),
    { open: () => {} },
  );
  assert.deepEqual(await service.signIn('openai', 1), { mode: 'code', instructions: null });
  await service.finishSignIn('openai', 1, 'abc');
  assert.deepEqual((complete as any).sent, { code: 'abc' });
  await service.signIn('openai', 1);
  complete = [400, {}];
  await assert.rejects(service.finishSignIn('openai', 1, 'bad'), /did not finish \(400\)/);
  mode = 'auto';
  await service.signIn('openai', 1);
  await assert.rejects(service.finishSignIn('openai', 1, null), /did not finish$/, 'a failed attempt');
  await service.signIn('openai', 1);
  poll = [500, {}];
  await assert.rejects(service.finishSignIn('openai', 1, null), /did not finish \(500\)/);
  await service.signIn('openai', 1);
  poll = [200, 'not a record'];
  await assert.rejects(service.finishSignIn('openai', 1, null), /did not finish$/);
});

test('a sign-in that never completes gives up after its time; one that cannot start, or is not a browser sign-in, says so', async (t) => {
  let page2: Reply = [200, { data: { id: 'openai', methods } }];
  let start: Reply = [200, { data: { attemptID: 'at3', url: 'file:///etc/passwd', mode: 'auto' } }];
  const { service } = await serviceOn(
    t,
    server({
      'GET /api/integration/openai': () => page2,
      'POST /api/integration/openai/connect/oauth': () => start,
      'GET /api/integration/openai/connect/oauth/at3': () => [200, { data: { status: 'pending' } }],
    }),
    { open: () => {} },
  );
  await assert.rejects(service.signIn('openai', 1), /did not start the sign-in/, 'a link that is not a page is not opened');
  start = [200, { data: { attemptID: 'at3', url: 'https://a.example/', mode: 'auto' } }];
  await service.signIn('openai', 1);
  await assert.rejects(service.finishSignIn('openai', 1, null), /did not finish in time/);
  start = [500, {}];
  await assert.rejects(service.signIn('openai', 1), /did not start the sign-in/);
  await assert.rejects(service.signIn('openai', 0), /Not a sign-in/, 'a key is not a sign-in');
  await assert.rejects(service.signIn('openai', 9), /Not a sign-in/);
  page2 = [404, {}];
  await assert.rejects(service.signIn('openai', 1), /Not a sign-in/);
});

test('2.x connects a key through its integration', async (t) => {
  const { service, fake } = await serviceOn(t, server({ 'POST /api/integration/openai/connect/key': () => [204, null] }));
  await service.setKey('openai', 'k');
  assert.deepEqual(fake.calls.at(-1), { method: 'POST', url: '/api/integration/openai/connect/key', body: { key: 'k' } });
});

test('a server that cannot say its version is taken for 1.x', async () => {
  assert.equal(
    await infoMajor({
      request: async () => {
        throw new Error('refused');
      },
    }),
    null,
  );
});
