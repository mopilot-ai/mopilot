// MCP Apps in main: a card is saved only for a successful completed call, gateway answers pair with their own rows, and a late capture writes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { UI_MIME, callSig } from '../shared/mcpApps.mjs';

const require = createRequire(import.meta.url);
const { McpApps, CLAIM_MS } = require('../electron/mcpApps/service.cjs');
const { CardStore } = require('../electron/mcpApps/store.cjs');
const { Pages } = require('../electron/mcpApps/page.cjs');

const page = (text = '<p>board</p>') => [{ uri: 'ui://demo/board', mimeType: UI_MIME, text }];
const item = (id = 'c1', body = 'BODY', extra: object = {}) => ({
  type: 'mcpToolCall',
  id,
  server: 'demo',
  tool: 'show',
  status: 'completed',
  arguments: { a: 1 },
  result: { content: [{ type: 'text', text: body }] },
  ...extra,
});

function setup() {
  const world = {
    on: true,
    remote: false,
    sub: false,
    kind: 'claude' as string | null,
    time: 1000,
    changed: [] as string[],
    read: async (): Promise<unknown> => page(),
    conn: { serverResources: true, read: async () => page('<p>again</p>') } as any,
  };
  const found = (server: string, args: unknown = { a: 1 }) => ({
    source: { kind: 'claude', server, fingerprint: 'f' },
    server,
    tool: { name: 'show' },
    uri: 'ui://demo/board',
    arguments: args,
    result: { content: [] },
    read: () => world.read(),
  });
  const source = (kind: string) => ({
    found: async () => (kind === 'none' ? null : found(kind)),
    reach: async () => {
      if (world.conn instanceof Error) throw world.conn;
      return world.conn;
    },
  });
  const claimed: any[] = [];
  const store = new CardStore({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-svc-')) });
  const pages = new Pages();
  const service = new McpApps({
    store,
    pages,
    sources: {
      gateway: { found: (e: any) => (claimed.push(e), found(e.key, e.args)), reach: source('gateway').reach },
      claude: source('claude'),
      codex: source('codex'),
    },
    enabled: () => world.on,
    changed: (id: string) => world.changed.push(id),
    chat: {
      ref: () => (world.kind ? { kind: world.kind, id: 'n', key: 'n' } : null),
      remote: () => world.remote,
      subagent: () => world.sub,
      permission: () => 'default',
    },
    now: () => world.time,
  });
  return { world, service, store, pages, claimed };
}
const answered = (body: string, args: unknown = { a: 1 }, key = 'k', chatId = 'chat') => ({
  chatId,
  key,
  epoch: 1,
  tool: { name: 'show', ui: 'ui://demo/board' },
  args,
  answer: {},
  body,
});

test('a successful completed call of the chat’s own agent is saved and listed', async () => {
  const { world, service } = setup();
  await service.observe('chat', 't1', item());
  assert.deepEqual(service.list('chat'), [{ turnId: 't1', callId: 'c1', sig: callSig(item()), server: 'claude' }]);
  assert.deepEqual(world.changed, ['chat']);
  world.kind = 'codex';
  await service.observe('chat', 't1', item('c2'));
  assert.equal(service.list('chat')[1].server, 'codex');
});

test('no card for a failed call, another kind of item, a machine chat, a sub-agent, another agent or the switch off', async () => {
  const { world, service } = setup();
  await service.observe('chat', 't', item('a', 'x', { status: 'failed' }));
  await service.observe('chat', 't', item('b', 'x', { type: 'agentMessage' }));
  await service.observe('chat', 't', { ...item(), id: 3 });
  await service.observe('chat', 't', undefined);
  world.remote = true;
  await service.observe('chat', 't', item());
  world.remote = false;
  world.sub = true;
  await service.observe('chat', 't', item());
  world.sub = false;
  world.kind = 'acp:kimi';
  await service.observe('chat', 't', item());
  world.kind = null;
  await service.observe('chat', 't', item());
  world.kind = 'claude';
  world.on = false;
  await service.observe('chat', 't', item());
  service.answered(answered('x'));
  service.noteStructured('c', {});
  assert.deepEqual(service.list('chat'), []);
  assert.equal(service.queue.length, 0);
  assert.equal(service.structured.size, 0);
});

test('a page that cannot be read keeps the row with Try again; another kind of resource is no card', async () => {
  const { world, service, store } = setup();
  world.read = async () => [{ mimeType: 'text/plain', text: 'no' }];
  await service.observe('chat', 't', item('wrong'));
  assert.deepEqual(service.list('chat'), []);
  world.read = async () => {
    throw new Error('gone');
  };
  await service.observe('chat', 't', item('lost'));
  assert.equal(store.find('chat', 't', 'lost').html, null);
  assert.deepEqual(await service.open('chat', 't', 'lost', 1), { ok: false });
  world.conn = null;
  assert.deepEqual(await service.retry('chat', 't', 'lost'), { ok: false, gone: true });
  world.conn = { read: async () => [] };
  assert.deepEqual(await service.retry('chat', 't', 'lost'), { ok: false });
  world.conn = new Error('nothing');
  assert.deepEqual(await service.retry('chat', 't', 'lost'), { ok: false });
  world.conn = { read: async () => page('<p>back</p>') };
  assert.deepEqual(await service.retry('chat', 't', 'lost'), { ok: true });
  assert.deepEqual(await service.retry('chat', 't', 'lost'), { ok: true });
  assert.deepEqual(await service.retry('chat', 't', 'none'), { ok: false });
  assert.equal((await service.open('chat', 't', 'lost', 1)).ok, true);
});

test('two identical gateway calls pair in order, equal arguments first, and only by the text they returned', async () => {
  const { service, claimed } = setup();
  service.answered(answered('BODY', { a: 2 }, 'two'));
  service.answered(answered('BODY', { a: 1 }, 'first'));
  service.answered(answered('BODY', { a: 1 }, 'second'));
  service.answered(answered('OTHER', { a: 1 }, 'other', 'else'));
  await service.observe('chat', 't', item('c0', 'nothing of it', { type: 'dynamicToolCall' }));
  await service.observe('chat', 't', item('c1'));
  await service.observe('chat', 't', item('c2', 'BODY', { type: 'dynamicToolCall' }));
  await service.observe('chat', 't', item('c3'));
  assert.deepEqual(
    claimed.map((c) => c.key),
    ['first', 'second', 'two'],
  );
  assert.deepEqual(
    service.queue.map((c: any) => c.key),
    ['other'],
  );
  await service.observe('chat', 't', item('c4', 'x', { arguments: undefined }));
});

test('an answer nobody claimed goes at the turn’s end or after five minutes, and the queue is bounded', async () => {
  const { world, service, claimed } = setup();
  service.answered(answered('BODY'));
  service.turnEnded('chat');
  await service.observe('chat', 't', item('c1', 'BODY', { type: 'other' }));
  service.answered(answered('BODY'));
  world.time += CLAIM_MS + 1;
  await service.observe('chat', 't', item('c2', 'BODY', { type: 'other' }));
  assert.equal(claimed.length, 0);
  for (let i = 0; i < 250; i++) service.answered(answered(`${i}`));
  assert.equal(service.queue.length, 200);
  for (let i = 0; i < 250; i++) service.noteStructured(`id${i}`, {});
  service.noteStructured('x', 'not an object');
  service.noteStructured('y', null);
  assert.equal(service.structured.size, 200);
});

test('opening a card mounts its page; calls and reads go by the saved card only', async () => {
  const { world, service, pages } = setup();
  await service.observe('chat', 't', item());
  const open = await service.open('chat', 't', 'c1', 7);
  assert.equal(open.ok, true);
  assert.equal(open.serverResources, true);
  assert.equal(open.server, 'claude');
  assert.equal(pages.mounted.size, 1);
  service.close(open.url);
  assert.equal(pages.mounted.size, 0);
  world.conn = new Error('nothing');
  assert.equal((await service.open('chat', 't', 'c1', 7)).serverResources, false);
  world.conn = null;
  assert.equal((await service.open('chat', 't', 'c1', 7)).serverResources, false);
  assert.deepEqual(await service.call('chat', 't', 'c1', 'move', {}), { ok: false, gone: true });
  assert.deepEqual(await service.read('chat', 't', 'c1', 'ui://x'), { ok: false, gone: true });
  assert.deepEqual(await service.call('chat', 't', 'zz', 'move', {}), { ok: false, gone: true });
  assert.deepEqual(await service.read('chat', 't', 'zz', 'ui://x'), { ok: false, gone: true });
  assert.deepEqual(await service.call(5 as any, 't', 'c1', 'move', {}), { ok: false, gone: true });
  assert.equal((await service.answer('no', 'once')).ok, false);
  service.withdraw('no');
  // the chat moved to another agent: the server of this card is not what that agent reaches
  world.conn = { tool: () => null };
  world.kind = 'codex';
  assert.deepEqual(await service.call('chat', 't', 'c1', 'move', {}), { ok: false, gone: true });
  world.on = false;
  assert.deepEqual(service.list('chat'), []);
  assert.deepEqual(await service.open('chat', 't', 'c1', 7), { ok: false });
});

test('a gateway card is reached through the gateway whatever the chat’s agent, and a late capture writes nothing', async () => {
  const { world, service, store } = setup();
  service.answered(answered('BODY'));
  await service.observe('chat', 't', item());
  store.find('chat', 't', 'c1').source.kind = 'gateway';
  service.store.put('chat', { ...store.find('chat', 't', 'c1'), source: { kind: 'gateway', server: 'k', fingerprint: 'f' } }, '<p/>');
  world.kind = 'codex';
  world.conn = { serverResources: true };
  assert.equal((await service.open('chat', 't', 'c1', 1)).serverResources, true);
  let release = () => {};
  world.read = () => new Promise((go) => (release = () => go(page())));
  world.kind = 'claude';
  const late = service.observe('chat', 't', item('c9'));
  await new Promise((go) => setImmediate(go));
  service.forget('chat');
  release();
  await late;
  assert.deepEqual(service.list('chat'), []);
});

test('a failure while saving never reaches the harness', async () => {
  const { service } = setup();
  service.store.put = () => {
    throw new Error('disk');
  };
  await service.observe('chat', 't', item());
});

test('a window’s reload closes its questions', async () => {
  const { world, service } = setup();
  await service.observe('chat', 't', item());
  world.conn = { tool: () => ({ app: true }), rules: async () => ({}), call: async () => ({ content: [] }) };
  const asked = await service.call('chat', 't', 'c1', 'move', {}, 7);
  assert.ok(asked.question);
  service.releaseOwner(7);
  assert.equal((await service.answer(asked.question.id, 'once')).error, 'That question is closed');
  assert.ok((await service.call('chat', 't', 'c1', 'move', {}, 7)).question);
});
