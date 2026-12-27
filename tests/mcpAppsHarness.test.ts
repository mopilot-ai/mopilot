// How MCP Apps reaches the harnesses and the gateway: what each declares, what each completed item reaches, and a real stdio server's page read through the gateway.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { UI_MIME, pageOf } from '../shared/mcpApps.mjs';
import { gatewayWorld, fakeServer, tick, READ, stdio } from './support/gatewayWorld.ts';

const require = createRequire(import.meta.url);
const bridge = require('../electron/platform/mcpApps.cjs');
const verbs = require('../electron/harness/claude/mcpVerbs.cjs');
const { buildSessionOptions } = require('../electron/harness/claude/sessionOptions.cjs');
const { claudeSender } = require('../electron/harness/items/claude.cjs');
const { acpSender } = require('../electron/harness/items/acp.cjs');
const { CodexEvents } = require('../electron/harness/codexEvents.cjs');
const { CodexConnection } = require('../electron/harness/codexConnection.cjs');
const { connectServer } = require('../electron/gateway/client.cjs');
const { StaleError } = require('../electron/gateway/upstream.cjs');

const seen: any[] = [];
const notes: any[] = [];
const cards = {
  observe: (...a: any[]) => seen.push(a),
  noteStructured: (...a: any[]) => notes.push(a),
};
const settled = async () => {
  for (let i = 0; i < 20; i++) await tick();
};

test('a real server hears that MoPilot draws pages only from the gateway, with the cards open', async () => {
  const launch = {
    type: 'stdio',
    command: process.execPath,
    args: [fileURLToPath(new URL('./e2e/fixtures/app-mcp.mjs', import.meta.url))],
    env: {},
  };
  const said = async (clientName: string) => {
    const client = await connectServer(launch, { clientName });
    try {
      const answer = await client.callTool({ name: 'show_board', arguments: {} });
      const read = await client.readResource({ uri: 'ui://demo/board' });
      assert.ok(pageOf(read.contents, 'ui://demo/board')?.html.includes('Sprint board'));
      return answer.content[0].text;
    } finally {
      await client.close();
    }
  };
  assert.match(await said('mopilot-gateway'), /text only/);
  bridge.drawCards(cards);
  assert.equal(await said('mopilot-gateway'), 'Board: T-1 is blocked');
  assert.match(await said('mopilot-momo'), /text only/);
});

test('Codex’s initialize declares the extension only with the cards open', async () => {
  const declared = async () => {
    let params: any;
    const adapter = {
      init: null,
      clientInfo: { name: 'MoPilot' },
      recoveredOnce: true,
      now: () => 1,
      server: { start: () => {}, proc: {}, send: () => {} },
      call: async (_method: string, sent: any) => ((params = sent), {}),
      negotiate: async () => ({}),
    };
    await CodexConnection.prototype.initialize.call(adapter);
    return params.capabilities;
  };
  bridge.drawCards(cards);
  assert.deepEqual((await declared()).extensions, { 'io.modelcontextprotocol/ui': { mimeTypes: [UI_MIME] } });
  bridge.drawCards(null);
  assert.equal('extensions' in (await declared()), false);
});

test('Claude Code is asked to declare the extension only with the cards open', () => {
  bridge.drawCards(cards);
  assert.equal(buildSessionOptions({ cwd: '/w' }, {}).env.CLAUDE_CODE_MCP_APPS_HOST, '1');
  bridge.drawCards(null);
  assert.equal('CLAUDE_CODE_MCP_APPS_HOST' in buildSessionOptions({ cwd: '/w' }, { env: {} }).env, false);
});

test('Claude Code is asked for pages only by a CLI that says it can, through the session control', async () => {
  const asked: any[] = [];
  const s: any = {
    q: {
      mcpServerStatus: async () => ['status'],
      readMcpResource: async (...a: any[]) => (asked.push(a), { contents: [] }),
      request: async (r: any) => (asked.push(r), r.subtype === 'mcp_call' ? { response: { content: 'ok' } } : undefined),
    },
  };
  const ask = (arg: object) => verbs.control(s, 'mcpApps', arg, (v: any) => v);
  assert.equal(await ask({ op: 'status' }), null);
  verbs.onMessage(s, { type: 'system', subtype: 'init', capabilities: ['mcp_tool_ui_meta_v1'] }, {});
  assert.equal(await ask({ op: 'status' }), null);
  verbs.onMessage(s, { type: 'system', subtype: 'init', capabilities: ['mcp_tool_ui_meta_v1', 'mcp_read_resource_v1'] }, {});
  assert.deepEqual(await ask({ op: 'status' }), ['status']);
  assert.deepEqual(await ask({ op: 'read', server: 'd', uri: 'ui://a' }), { contents: [] });
  assert.deepEqual(await ask({ op: 'call', tool: 'mcp__d__t', arguments: { a: 1 } }), { content: 'ok' });
  assert.equal(await ask({ op: 'rules' }), undefined);
  assert.deepEqual(asked, [
    ['d', 'ui://a'],
    { subtype: 'mcp_call', tool: 'mcp__d__t', arguments: { a: 1 } },
    { subtype: 'list_permission_rules' },
  ]);
  await assert.rejects(ask({ op: 'other' }), /Unknown/);
  s.q.request = async () => ({ response: { state: { rules: [] } } });
  assert.deepEqual(await ask({ op: 'rules' }), { state: { rules: [] } });
  s.q.request = async () => undefined;
  assert.equal(await ask({ op: 'call', tool: 'x' }), undefined);
});

test('each harness’s completed item reaches the cards, once, with its turn', () => {
  bridge.drawCards(cards);
  seen.length = 0;
  const key = 'native-1';
  const claude = claudeSender({ controller: { chatOf: () => 'chat-1' } }, () => true);
  claude.send({ key, kind: 'turnStarting', turnId: 't1', clientId: 'c1', text: 'hi', attachments: [] });
  claude.send({
    key,
    kind: 'message',
    msg: {
      type: 'assistant',
      uuid: 'a',
      message: { id: 'm', role: 'assistant', content: [{ type: 'tool_use', id: 'tu', name: 'mcp__demo__show', input: {} }] },
    },
  });
  const result = {
    type: 'user',
    uuid: 'u',
    mcp_meta: { structured_content: { n: 1 } },
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu', content: [{ type: 'text', text: 'ok' }] }] },
  };
  claude.send({ key, kind: 'message', msg: result });
  claude.send({ key, kind: 'message', msg: result }, undefined, { chat: 'chat-1', background: true });
  assert.deepEqual(notes, [['tu', { n: 1 }]]);
  const call = seen.find((a) => a[2].id === 'tu');
  assert.deepEqual([call[0], call[1], call[2].server, call[2].tool], ['chat-1', 't1', 'demo', 'show']);
  seen.length = 0;
  const acp = acpSender({ controller: { chatOf: () => 'chat-2', nativeOf: () => 'acp:kimi:1' } }, () => true);
  const user = { id: 'u1', content: [] };
  acp.send({ key: 'acp:kimi:1', kind: 'turnStart', turnId: 't2', user });
  assert.deepEqual([seen[0][0], seen[0][1], seen[0][2].type], ['chat-2', 't2', 'userMessage']);
});

test('a Codex item reaches the cards with the thread it came from', () => {
  bridge.drawCards(cards);
  seen.length = 0;
  const events: any[] = [];
  const self = {
    pending: new Map(),
    leases: new Map(),
    hidden: new Map(),
    turnCommands: { observe: () => {} },
    nativeLifecycle: { observe: () => {} },
    bookkeep: () => {},
    backgroundWork: { observe: () => {} },
    mapped: (_m: string, p: any) => (p.drop ? null : { chatId: 'chat-3', params: p }),
    emit: (e: any) => events.push(e),
    observe: () => {},
    server: {},
  };
  const tell = (method: string, params: object) => CodexEvents.prototype.onMessage.call(self, { method, params });
  tell('item/completed', { threadId: 'thread', turnId: 't3', item: { id: 'i' } });
  tell('item/completed', { threadId: 'thread', drop: true, item: { id: 'no' } });
  tell('item/started', { threadId: 'thread', item: { id: 'no' } });
  assert.deepEqual(seen, [['chat-3', 't3', { id: 'i' }, 'thread']]);
});

test('the gateway keeps a tool’s page, never offers one only its page may call, and hands over the answer', async () => {
  const listed = [
    { name: 'show', inputSchema: READ, annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri: 'ui://demo/board' } } },
    { name: 'refresh', inputSchema: READ, annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } } },
    { name: 'plain', inputSchema: READ, annotations: { readOnlyHint: true } },
  ];
  const w = gatewayWorld({ servers: { notes: fakeServer(listed) } });
  const { key } = await w.gateway.add(stdio('Demo', 'notes'));
  await settled();
  const names = w.names();
  assert.deepEqual(
    names.map((n: string) => n.split('_').at(-1)),
    ['plain', 'show'],
  );
  const answers: any[] = [];
  w.gateway.upstreams.on('appAnswer', (e: any) => answers.push(e));
  for (const name of names) await w.call(name);
  assert.equal(answers.length, 1);
  assert.equal(answers[0].chatId, 'chat-1');
  assert.equal(answers[0].tool.ui, 'ui://demo/board');
  assert.ok(answers[0].body.includes('<mcp_answer>'));
  const running = w.gateway.upstreams.get(key);
  const own = await w.offer.callForApp(key, running.epoch, 'refresh', {}, new AbortController().signal);
  assert.ok(Array.isArray(own.content));
  running.client.readResource = async (p: any) => ({ contents: [{ uri: p.uri, mimeType: UI_MIME, text: 'x' }] });
  assert.equal((await w.gateway.upstreams.read(key, running.epoch, 'ui://demo/board'))[0].text, 'x');
  await assert.rejects(() => w.gateway.upstreams.read(key, running.epoch + 1, 'ui://demo/board'), StaleError);
  running.client.readResource = async () => (w.gateway.upstreams.stop(key), { contents: [] });
  await assert.rejects(() => w.gateway.upstreams.read(key, running.epoch, 'ui://demo/board'), StaleError);
});
