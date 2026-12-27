// The host's side of an MCP App's bridge: what a page is answered, what it may only ask the person, floods, oversize messages and a height that will not settle.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createMcpAppHost, createSizer, linkOf, messageText, MAX_HEIGHT, MAX_PENDING, MESSAGE_BYTES } from '../src/lib/mcpAppHost.ts';

function setup(over: Partial<Parameters<typeof createMcpAppHost>[0]> = {}) {
  const sent: any[] = [];
  const seen: any[] = [];
  const host = createMcpAppHost({
    send: (m) => sent.push(m),
    version: '9',
    context: () => ({ theme: 'dark' }),
    tool: { name: 'show' },
    input: { a: 1 },
    result: { content: [] },
    serverResources: true,
    callTool: async (name) =>
      name === 'gone'
        ? { ok: false, gone: true }
        : name === 'no'
          ? { ok: false }
          : name === 'why'
            ? { ok: false, error: 'why' }
            : { ok: true, result: { name } },
    readResource: async (uri) => ({ ok: true, result: { uri } }),
    openLink: async (url) => (seen.push(url), url.includes('yes')),
    addMessage: async (text) => (seen.push(text), text === 'yes'),
    size: (h) => seen.push(h),
    initialized: () => seen.push('ready'),
    ...over,
  });
  const ask = async (method: string, params?: unknown, id: unknown = 1) => {
    sent.length = 0;
    host.receive({ jsonrpc: '2.0', id, method, params });
    await new Promise((r) => setImmediate(r));
    return sent[0];
  };
  return { host, sent, seen, ask };
}

test('initialize, then the tool’s input and result once, then changes of the context', async () => {
  const { host, sent, seen, ask } = setup();
  host.contextChanged();
  assert.equal(sent.length, 0, 'nothing before the page is ready');
  const init = await ask('ui/initialize', {});
  assert.equal(init.result.protocolVersion, '2026-01-26');
  assert.deepEqual(init.result.hostInfo, { name: 'MoPilot', version: '9' });
  assert.deepEqual(Object.keys(init.result.hostCapabilities), ['openLinks', 'serverTools', 'serverResources', 'logging']);
  assert.deepEqual(init.result.hostContext, { theme: 'dark', toolInfo: { tool: { name: 'show' } } });
  sent.length = 0;
  host.receive({ jsonrpc: '2.0', method: 'ui/notifications/initialized' });
  host.receive({ jsonrpc: '2.0', method: 'ui/notifications/initialized' });
  assert.deepEqual(
    sent.map((m) => [m.method, m.params]),
    [
      ['ui/notifications/tool-input', { arguments: { a: 1 } }],
      ['ui/notifications/tool-result', { content: [] }],
    ],
  );
  sent.length = 0;
  host.contextChanged();
  assert.equal(sent[0].method, 'ui/notifications/host-context-changed');
  for (const height of [200, -1, Number.NaN, 'x'])
    host.receive({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height } });
  host.receive({ jsonrpc: '2.0', method: 'notifications/message', params: {} });
  assert.deepEqual(seen, ['ready', 200]);
  sent.length = 0;
  host.close();
  assert.equal(sent[0].method, 'ui/resource-teardown');
  host.receive({ jsonrpc: '2.0', id: 3, method: 'ping' });
  host.contextChanged();
  assert.equal(sent.length, 1, 'nothing is answered or told after the close');
  const early = setup();
  early.host.close();
  assert.equal(early.sent.length, 0);
});

test('a card without server resources does not claim them', async () => {
  const { ask } = setup({ serverResources: false, input: null });
  assert.equal('serverResources' in (await ask('ui/initialize')).result.hostCapabilities, false);
});

test('tools, resources, links and messages', async () => {
  const { ask, seen } = setup();
  assert.deepEqual((await ask('ping')).result, {});
  assert.deepEqual((await ask('tools/call', { name: 'move' })).result, { name: 'move' });
  assert.deepEqual((await ask('tools/call', { name: 'gone' })).error.message, 'The server is not connected');
  assert.equal((await ask('tools/call', { name: 'no' })).error.message, 'Failed');
  assert.equal((await ask('tools/call', { name: 'why' })).error.message, 'why');
  assert.deepEqual((await ask('resources/read', { uri: 'ui://a' })).result, { uri: 'ui://a' });
  assert.deepEqual((await ask('ui/open-link', { url: 'https://yes.example/T-1' })).result, {});
  assert.deepEqual((await ask('ui/open-link', { url: 'https://no.example' })).result, { isError: true });
  assert.equal((await ask('ui/open-link', { url: 'file:///etc/passwd' })).error.code, -32602);
  assert.deepEqual((await ask('ui/message', { content: [{ type: 'text', text: 'yes' }] })).result, {});
  assert.deepEqual((await ask('ui/message', { content: { type: 'text', text: 'no' } })).result, { isError: true });
  assert.equal((await ask('ui/message', { content: [] })).error.code, -32602);
  assert.deepEqual((await ask('ui/request-display-mode', { mode: 'fullscreen' })).result, { mode: 'inline' });
  assert.equal((await ask('sampling/createMessage')).error.code, -32601);
  assert.deepEqual(seen, ['https://yes.example/T-1', 'https://no.example/', 'yes', 'no']);
  const thrown = setup({
    callTool: async () => {
      throw 'plain';
    },
    readResource: async () => {
      throw new Error('broke');
    },
  });
  assert.equal((await thrown.ask('tools/call', { name: 'x' })).error.message, 'plain');
  assert.equal((await thrown.ask('resources/read', { uri: 'u' })).error.message, 'broke');
});

test('what is not a message of the protocol, or too large, or too much at once, goes unanswered or refused', async () => {
  const { host, sent, ask } = setup();
  for (const data of [null, 'x', { jsonrpc: '1.0', method: 'ping', id: 1 }, { jsonrpc: '2.0', id: 1, result: {} }]) host.receive(data);
  const loop: any = { jsonrpc: '2.0', id: 1, method: 'ping' };
  loop.self = loop;
  host.receive(loop);
  assert.equal(sent.length, 0);
  assert.equal((await ask('ping', { big: 'x'.repeat(MESSAGE_BYTES) })).error.code, -32600);
  host.receive({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { big: 'x'.repeat(MESSAGE_BYTES) } });
  const slow = setup({ callTool: () => new Promise(() => {}) });
  for (let i = 0; i < MAX_PENDING; i++) slow.host.receive({ jsonrpc: '2.0', id: `s${i}`, method: 'tools/call', params: { name: 'x' } });
  assert.match((await slow.ask('ping', {}, 'late')).error.message, /Too many/);
});

test('a link and a message are only what they say', () => {
  assert.equal(linkOf({ url: 'http://a.example/x y' }), 'http://a.example/x%20y');
  for (const url of [undefined, 3, 'nonsense', 'javascript:alert(1)', `https://a.example/${'a'.repeat(3000)}`])
    assert.equal(linkOf({ url }), null);
  assert.equal(messageText({ content: [{ type: 'text', text: ' a ' }, { type: 'image' }, { type: 'text', text: 3 }] }), 'a');
  assert.equal(messageText({ content: [{ type: 'text', text: 'x'.repeat(4001) }] }), null);
  assert.equal(messageText(null), null);
});

test('the height stays within bounds, moves at most every 100 ms and stops following a page that will not settle', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const applied: number[] = [];
  const sizer = createSizer(240, (h) => applied.push(h));
  sizer.report(10);
  mock.timers.tick(0);
  sizer.report(81);
  sizer.report(9000);
  mock.timers.tick(99);
  assert.deepEqual(applied, [80]);
  mock.timers.tick(1);
  assert.deepEqual(applied, [80, MAX_HEIGHT]);
  sizer.report(300);
  sizer.report(MAX_HEIGHT);
  mock.timers.tick(100);
  assert.deepEqual(applied, [80, MAX_HEIGHT], 'back where it was before it was applied');
  sizer.hold(true);
  sizer.report(300);
  mock.timers.tick(200);
  assert.equal(applied.length, 2, 'held while a question shows');
  sizer.hold(false);
  mock.timers.tick(0);
  assert.equal(applied.at(-1), 300);
  for (let i = 0; i < 40; i++) sizer.report(100 + (i % 2) * 100);
  mock.timers.tick(100);
  assert.equal(applied.at(-1), MAX_HEIGHT);
  sizer.report(100);
  mock.timers.tick(200);
  assert.equal(applied.at(-1), MAX_HEIGHT);
  const stopped = createSizer(240, (h) => applied.push(h));
  stopped.stop();
  stopped.report(500);
  stopped.stop();
  mock.timers.tick(200);
  assert.equal(applied.at(-1), MAX_HEIGHT);
  const slow = createSizer(240, (h) => applied.push(h));
  slow.report(300);
  mock.timers.tick(0);
  mock.timers.tick(6000);
  for (let i = 0; i < 5; i++) slow.report(400 + i * 10);
  mock.timers.tick(100);
  assert.equal(applied.at(-1), 440);
  mock.timers.reset();
});
