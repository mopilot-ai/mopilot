// Where a card's page comes from and how its server is reached again: MoPilot's gateway, Claude Code's own servers and Codex's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { gatewaySource, claudeSource, codexSource, ruleNames, Gone } = require('../electron/mcpApps/sources.cjs');

const card = (source: object, extra: object = {}) => ({ turnId: 't', callId: 'c1', uri: 'ui://demo/board', source, ...extra });

function gateway(o: { call?: (...a: any[]) => any; decide?: any } = {}) {
  const server = { name: 'demo', launch: { type: 'stdio', command: 'demo', args: [] } };
  const tools = [
    { name: 'show', readOnly: true, app: true, blocked: null, ui: 'ui://demo/board', inputSchema: { type: 'object' } },
    { name: 'move', readOnly: false, app: false, blocked: null },
    { name: 'bad', readOnly: false, app: true, blocked: 'twice' },
  ];
  const r = { status: 'ready', epoch: 3, server, tools };
  const state = { r: r as any, offered: true, reads: [] as any[] };
  const live = {
    gateway: {
      offer: {
        visible: () => state.offered,
        callForApp: async (...a: any[]) => (o.call ?? (() => ({ content: [{ type: 'text', text: 'moved' }] })))(...a),
      },
      policy: { decide: async () => o.decide ?? { stance: 'ask', why: 'default' } },
      upstreams: {
        get: () => state.r,
        read: async (...a: any[]) => (state.reads.push(a), ['contents']),
      },
    },
  };
  return { live, state, tools, r, source: gatewaySource(live) };
}

test('the gateway: a claimed answer becomes the call, its tool and a read of the page', async () => {
  const g = gateway();
  const found = g.source.found({
    key: 'k',
    epoch: 3,
    tool: g.tools[0],
    args: { a: 1 },
    answer: { content: [], structuredContent: { n: 2 } },
  });
  assert.equal(found.server, 'demo');
  assert.equal(found.source.kind, 'gateway');
  assert.deepEqual(found.result, { content: [], structuredContent: { n: 2 } });
  assert.deepEqual(found.tool.inputSchema, { type: 'object' });
  assert.deepEqual(await found.read(), ['contents']);
  assert.deepEqual(g.state.reads[0], ['k', 3, 'ui://demo/board']);
  assert.deepEqual(g.source.found({ key: 'k', epoch: 3, tool: { name: 'x', ui: 'ui://x', description: 'D' }, args: {}, answer: {} }).tool, {
    name: 'x',
    description: 'D',
    inputSchema: { type: 'object' },
    annotations: undefined,
  });
  assert.equal(g.source.found({ key: 'k', epoch: 2, tool: g.tools[0] }), null);
  g.state.r = { status: 'failed' };
  assert.equal(g.source.found({ key: 'k', epoch: 3, tool: g.tools[0] }), null);
  assert.equal(gatewaySource({}).found({ key: 'k' }), null);
});

test('the gateway: a card reaches its own server only while it is the same one and offered to the chat', async () => {
  const g = gateway();
  const mine = g.source.found({ key: 'k', epoch: 3, tool: g.tools[0], args: {}, answer: {} }).source;
  const conn = await g.source.reach('chat', card(mine));
  assert.equal(conn.serverResources, true);
  assert.deepEqual(conn.tool('show'), { readOnly: true, app: true });
  assert.equal(conn.tool('bad'), null);
  assert.equal(conn.tool('none'), null);
  assert.deepEqual(await conn.read('file:///x'), ['contents']);
  assert.deepEqual(await conn.call('show', {}, new AbortController().signal), { content: [{ type: 'text', text: 'moved' }] });
  assert.deepEqual(await conn.rules('move'), { deny: false, ask: false, allow: false });
  assert.equal(await g.source.reach('chat', card({ ...mine, fingerprint: 'other' })), null);
  g.state.offered = false;
  assert.equal(await g.source.reach('chat', card(mine)), null);
  g.live.gateway.offer = null as any;
  assert.equal(await g.source.reach('chat', card(mine)), null);
  g.state.r = null;
  assert.equal(await g.source.reach('chat', card(mine)), null);
});

test('the gateway: rules and failures of a card’s call', async () => {
  for (const [decide, want] of [
    [
      { stance: 'block', why: 'rule' },
      { deny: true, ask: false, allow: false },
    ],
    [
      { stance: 'ask', why: 'rule' },
      { deny: false, ask: true, allow: false },
    ],
    [
      { stance: 'allow', why: 'read-only' },
      { deny: false, ask: false, allow: true },
    ],
  ]) {
    const g = gateway({ decide });
    const conn = await g.source.reach('chat', card(g.source.found({ key: 'k', epoch: 3, tool: g.tools[0], args: {}, answer: {} }).source));
    assert.deepEqual(await conn.rules('nothing'), want);
  }
  let restart = false;
  const g = gateway({
    call: () => {
      if (restart) g.state.r = { status: 'ready', epoch: 4 };
      throw restart ? new Error('x') : Object.assign(new Error('secret words'), restart ? {} : { code: -32000 });
    },
  });
  const conn = await g.source.reach('chat', card(g.source.found({ key: 'k', epoch: 3, tool: g.tools[0], args: {}, answer: {} }).source));
  const failed = await conn.call('show', {});
  assert.deepEqual(failed, { content: [{ type: 'text', text: "The server didn't answer (-32000)" }], isError: true });
  restart = true;
  await assert.rejects(() => conn.call('show', {}), Gone);
  const h = gateway({
    call: () => {
      throw null;
    },
  });
  const c2 = await h.source.reach('chat', card(h.source.found({ key: 'k', epoch: 3, tool: h.tools[0], args: {}, answer: {} }).source));
  assert.match((await c2.call('show', {})).content[0].text, /failed/);
});

test('a Claude rule names a server, a tool or a pattern', () => {
  assert.equal(ruleNames('mcp__demo', 'demo', 'show'), true);
  assert.equal(ruleNames('mcp__demo__show', 'demo', 'show'), true);
  assert.equal(ruleNames('mcp__demo__*', 'demo', 'show'), true);
  assert.equal(ruleNames('mcp__*__show', 'demo', 'show'), true);
  assert.equal(ruleNames('mcp__other__*', 'demo', 'show'), false);
  assert.equal(ruleNames('Bash', 'demo', 'show'), false);
});

function claude(answers: Record<string, any> = {}) {
  const status = [
    { name: 'sage', status: 'connected', config: { type: 'sdk' } },
    {
      name: 'my demo',
      status: 'connected',
      config: { type: 'stdio', command: 'demo' },
      tools: [
        { name: 'show', annotations: { readOnly: true }, _meta: { ui: { resourceUri: 'ui://demo/board' } } },
        { name: 'move it', _meta: { ui: { visibility: ['model'] } } },
      ],
    },
    { name: 'bare', status: 'connected' },
  ];
  const asked: any[] = [];
  const replies: Record<string, any> = { status, read: { contents: ['page'] }, ...answers };
  const live = {
    claudeTurns: {
      api: {
        control: async (key: string, method: string, arg: any) => {
          asked.push([key, method, arg]);
          const r = replies[arg.op];
          return typeof r === 'function' ? r(arg) : r;
        },
      },
    },
  };
  return { asked, replies, source: claudeSource(live) };
}
const ref = { key: 'native', id: 'native' };
const item = {
  type: 'mcpToolCall',
  id: 'c1',
  server: 'my_demo',
  tool: 'show',
  arguments: {},
  result: { content: [{ type: 'text', text: 'ok' }] },
};

test('Claude Code: a completed call of a server with a page is found, with its structured content', async () => {
  const c = claude();
  const found = await c.source.found(item, ref, { n: 1 });
  assert.equal(found.server, 'my demo');
  assert.equal(found.uri, 'ui://demo/board');
  assert.deepEqual(found.result.structuredContent, { n: 1 });
  assert.deepEqual(await found.read(), ['page']);
  assert.deepEqual(c.asked.at(-1), ['native', 'mcpApps', { op: 'read', server: 'my demo', uri: 'ui://demo/board' }]);
  assert.equal((await c.source.found(item, ref, null)).result.structuredContent, undefined);
  assert.equal(await c.source.found({ ...item, tool: 'move_it' }, ref), null);
  assert.equal(await c.source.found({ ...item, server: 'gone' }, ref), null);
  assert.equal(await c.source.found({ ...item, server: 'bare' }, ref), null);
  const before = c.asked.length;
  assert.equal(await c.source.found({ ...item, server: 'sage' }, ref), null);
  assert.equal(await c.source.found({ ...item, server: 'sage' }, ref), null);
  assert.equal(c.asked.length, before + 1, "MoPilot's own server is asked about once");
  const plain = claude({
    status: [{ name: 'my_demo', status: 'connected', tools: [{ name: 'show', _meta: { 'ui/resourceUri': 'ui://demo/board' } }] }],
  });
  assert.equal((await plain.source.found(item, ref)).source.server, 'my_demo');
  // a CLI that says nothing about pages answers null: no card
  assert.equal(await claude({ status: null }).source.found(item, ref), null);
});

test('Claude Code: the card calls through the CLI, a failure is never a success, and only its pages are read', async () => {
  const c = claude({
    call: (arg: any) => {
      if (arg.arguments.boom) throw new Error('the tool said no');
      if (arg.arguments.lost) throw new Error('MCP server not connected: my_demo');
      if (arg.arguments.database) throw new Error('database not connected');
      if (arg.arguments.string) throw 'plain';
      return arg.arguments.empty ? undefined : { content: 'done' };
    },
    rules: {
      state: {
        rules: [
          { behavior: 'deny', rule: 'mcp__my_demo__show', notInEffect: true },
          { behavior: 'ask', rule: 'mcp__my_demo__move_it' },
          { behavior: 'allow', rule: 'mcp__my_demo' },
        ],
      },
    },
  });
  const saved = card((await c.source.found(item, ref)).source);
  const conn = await c.source.reach('chat', saved, ref);
  assert.equal(conn.serverResources, false);
  // a tool's own words are its error, not a server that is gone
  assert.equal((await conn.call('show', { database: true })).isError, true);
  // the page hears the protocol's hint names for what the CLI calls readOnly
  assert.equal((await c.source.found(item, ref)).tool.annotations.readOnlyHint, true);
  assert.deepEqual(conn.tool('show'), { readOnly: true, app: true });
  assert.deepEqual(conn.tool('move it'), { readOnly: false, app: false });
  assert.equal(conn.tool('none'), null);
  assert.deepEqual(await conn.read('ui://demo/other'), ['page']);
  await assert.rejects(() => conn.read('file:///etc/passwd'), /only reads/);
  assert.deepEqual(await conn.call('move it', {}), { content: [{ type: 'text', text: 'done' }] });
  assert.equal(c.asked.at(-1)[2].tool, 'mcp__my_demo__move_it');
  assert.deepEqual(await conn.call('show', { boom: true }), { content: [{ type: 'text', text: 'the tool said no' }], isError: true });
  assert.equal((await conn.call('show', { string: true })).isError, true);
  await assert.rejects(() => conn.call('show', { lost: true }), Gone);
  await assert.rejects(() => conn.call('show', { empty: true }), Gone);
  assert.deepEqual(await conn.rules('move it'), { deny: false, ask: true, allow: true });
  c.replies.rules = null;
  await assert.rejects(() => conn.rules('show'), Gone);
  assert.equal(await c.source.reach('chat', card({ ...saved.source, fingerprint: 'x' }), ref), null);
  assert.equal(await c.source.reach('chat', card({ ...saved.source, server: 'none' }), ref), null);
  const bare = claude({ status: [{ name: 'b', status: 'connected' }] });
  const first = await bare.source.reach(
    'chat',
    card({ server: 'b', fingerprint: require('../electron/mcpApps/sources.cjs').fingerprint({ name: 'b' }) }),
    ref,
  );
  assert.equal(first.tool('x'), null);
  c.replies.status = null;
  assert.equal(await c.source.reach('chat', saved, ref), null);
});

function codex(o: { config?: any; configFails?: boolean; row?: any; call?: (p: any) => any } = {}) {
  const row = o.row ?? {
    name: 'demo',
    serverInfo: { name: 'demo', version: '1' },
    tools: {
      show: { name: 'show', annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri: 'ui://demo/board' } } },
      move: { name: 'move' },
    },
  };
  const asked: any[] = [];
  const live = {
    codex: {
      mcpStatus: async ({ cursor }: any) => (cursor ? { data: [row], nextCursor: null } : { data: [], nextCursor: 'n' }),
      request: async (method: string, params: any) => {
        asked.push([method, params]);
        if (method === 'config/read') {
          if (o.configFails) throw new Error('no config');
          return { config: { mcp_servers: o.config ? { demo: o.config } : {} } };
        }
        if (method === 'mcpServer/resource/read') return { contents: ['page'] };
        return o.call?.(params) ?? { content: [{ type: 'text', text: 'ok' }] };
      },
    },
  };
  return { asked, live, source: codexSource(live) };
}
const cref = { id: 'thread', key: 'thread' };
const citem = { type: 'mcpToolCall', id: 'c1', server: 'demo', tool: 'show', arguments: {}, result: { content: [] } };

test('Codex: a completed call is found by its own page address, else the tool’s', async () => {
  const c = codex();
  const found = await c.source.found(citem, cref, undefined, 'chat');
  assert.equal(found.uri, 'ui://demo/board');
  assert.deepEqual(await found.read(), ['page']);
  assert.deepEqual(c.asked.at(-1), [
    'mcpServer/resource/read',
    { threadId: 'thread', server: 'demo', uri: 'ui://demo/board', originCallId: 'c1' },
  ]);
  const own = await c.source.found({ ...citem, mcpAppUi: { resourceUri: 'ui://demo/item' } }, cref, undefined, 'chat');
  assert.equal(own.uri, 'ui://demo/item');
  assert.equal(await c.source.found({ ...citem, tool: 'move' }, cref, undefined, 'chat'), null);
  assert.equal(await c.source.found({ ...citem, server: 'none' }, cref, undefined, 'chat'), null);
  const none = codexSource({ codex: { mcpStatus: async () => null } });
  assert.equal(await none.found(citem, cref, undefined, 'chat'), null);
  const endless = codexSource({ codex: { mcpStatus: async () => ({ data: [], nextCursor: 'again' }) } });
  assert.equal(await endless.found(citem, cref, undefined, 'chat'), null);
});

test('Codex: a card calls on the chat’s thread, under config.toml’s limits', async () => {
  const c = codex({
    config: {
      command: 'demo',
      disabled_tools: ['gone'],
      tools: { move: { approval_mode: 'prompt' } },
      default_tools_approval_mode: 'approve',
    },
    call: (p) => {
      if (p.arguments.boom) throw new Error('the tool said no');
      if (p.arguments.string) throw 'plain';
      return { content: [] };
    },
  });
  const saved = card((await c.source.found(citem, cref, undefined, 'chat')).source);
  const conn = await c.source.reach('chat', saved, cref);
  assert.deepEqual(conn.tool('show'), { readOnly: true, app: true });
  assert.equal(conn.tool('constructor'), null);
  assert.deepEqual(await conn.read('ui://demo/x'), ['page']);
  assert.deepEqual(await conn.call('move', { a: 1 }), { content: [] });
  assert.deepEqual(c.asked.at(-1), ['mcpServer/tool/call', { threadId: 'thread', server: 'demo', tool: 'move', arguments: { a: 1 } }]);
  assert.equal((await conn.call('move', { boom: true })).content[0].text, 'the tool said no');
  assert.equal((await conn.call('move', { string: true })).isError, true);
  assert.deepEqual(await conn.rules('move'), { deny: false, ask: true, allow: false });
  assert.deepEqual(await conn.rules('gone'), { deny: true, ask: false, allow: true });
  assert.equal(await c.source.reach('chat', card({ ...saved.source, fingerprint: 'x' }), cref), null);
  assert.equal(await c.source.reach('chat', card({ ...saved.source, server: 'none' }), cref), null);
  const only = codex({ config: { enabled_tools: ['show'] } });
  const s2 = card((await only.source.found(citem, cref, undefined, 'chat')).source);
  assert.equal((await (await only.source.reach('chat', s2, cref)).rules('move')).deny, true);
});

test('Codex: a thread it no longer holds is a server that is gone', async () => {
  const c = codex();
  const saved = card((await c.source.found(citem, cref, undefined, 'chat')).source);
  c.live.codex.mcpStatus = async () => {
    throw new Error('thread not found');
  };
  assert.equal(await c.source.reach('chat', saved, cref), null);
});

test('Codex: with no readable config the server is told apart by what it says of itself, and everything asks', async () => {
  const c = codex({ configFails: true });
  const saved = card((await c.source.found(citem, cref, undefined, 'chat')).source);
  const conn = await c.source.reach('chat', saved, cref);
  assert.deepEqual(await conn.rules('move'), { deny: false, ask: false, allow: false });
  const bare = codex({ row: { name: 'demo', tools: undefined }, config: undefined });
  const found = await bare.source.found({ ...citem, mcpAppUi: { resourceUri: 'ui://demo/item' } }, cref, undefined, 'chat');
  const c3 = await bare.source.reach('chat', card(found.source), cref);
  assert.equal(c3.tool('show'), null);
});

test('Codex: the limits are read as seen from the chat’s folder, so a project’s config.toml counts', async () => {
  const c = codex({ config: { disabled_tools: ['move'] } });
  const source = codexSource(c.live, async (chatId: string) => (chatId === 'chat' ? '/work/project' : null));
  const found = await source.found(citem, cref, undefined, 'chat');
  const conn = await source.reach('chat', { source: found.source, callId: 'c1' }, cref);
  assert.equal((await conn.rules('move')).deny, true);
  assert.deepEqual(c.asked.at(-1), ['config/read', { includeLayers: false, cwd: '/work/project' }]);
  await source.found(citem, cref, undefined, 'elsewhere');
  assert.deepEqual(c.asked.at(-1), ['config/read', { includeLayers: false }]);
});
