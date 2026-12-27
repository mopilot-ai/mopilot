// A chat already open on Claude Code gets an MCP server added in Settings at its next turn (electron/harness/claude/sessionTools.cjs lacksNewTools): its in-process tool server is fixed when the CLI starts, so the turn starts the CLI again when the gateway offers a tool it does not have, and only then. Over the real session module, tool Registry and gateway, with a fake SDK.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakes, load, fakeBin, until, lastQuery } from './support/electron-claude.ts';
import { gatewayWorld, fakeServer, tick, READ, stdio } from './support/gatewayWorld.ts';

const require = createRequire(import.meta.url);
const { ToolSessions } = require('../electron/capabilities/contract/session.cjs');

const bin = fakeBin('gateway/claude');
const user = (text: string) => ({ role: 'user', content: text });
const list = { name: 'list', description: 'List.', inputSchema: READ, annotations: { readOnlyHint: true } };
const settled = async () => {
  for (let i = 0; i < 20; i++) await tick();
};

/** A Claude Code harness whose chats get their tools from a real Registry with the gateway's servers in it; `chrome`: they have Claude in Chrome too. */
function chat(id: string, chrome = false) {
  const w = gatewayWorld({ servers: { notes: fakeServer([list]), wiki: fakeServer([list]) } });
  w.registry.register({ name: 'own_tool', policy: 'observe', handler: () => 'ok' });
  const t = load();
  t.claude.timing.retireMs = 50;
  t.claude.setTools({ registry: w.registry, sessions: new ToolSessions(), enabled: () => true, nativeChrome: () => chrome });
  const key = `claude:${id}`;
  const started = fakes.queries.length;
  const send = (text: string) => t.claude.send(key, { bin, sessionId: id, chatId: 'chat-1' }, user(text));
  const results = () => t.events.filter((e: any) => e.key === key && e.kind === 'message' && e.msg.type === 'result').length;
  /** One whole turn: the message, then its result. */
  const turn = async (text: string) => {
    const before = results();
    await send(text);
    await until(`the turn "${text}" ended`, () => results() > before);
  };
  const add = async (name: string) => {
    const { key: server } = await w.gateway.add(stdio(name));
    await settled();
    return server;
  };
  return {
    w,
    t,
    key,
    send,
    turn,
    add,
    processes: () => fakes.queries.length - started,
    close: () => t.call('claude:control', key, 'close'),
  };
}

/** The gateway's tools a CLI process was started with. */
const offered = (q: any) =>
  Object.values(q.options.mcpServers)
    .flatMap((s: any) => s.tools.map((x: any) => x.name))
    .filter((n: string) => n.startsWith('mcp_'));

test('a server added while a chat is open is there from the chat’s next turn, and nothing else restarts its CLI', async () => {
  const c = chat('11111111-aaaa-4111-8111-111111111111');
  await c.turn('one');
  await c.turn('two');
  assert.equal(c.processes(), 1, 'turns share a process');
  assert.deepEqual(offered(lastQuery()), []);

  const notes = await c.add('notes');
  await c.turn('three');
  assert.equal(c.processes(), 2, 'the next turn starts the CLI again');
  assert.equal(offered(lastQuery()).length, 1);
  assert.match(offered(lastQuery())[0], /^mcp_notes_[0-9a-f]{6}_list$/);
  assert.deepEqual(
    lastQuery().inputs.map((m: any) => m.message.content),
    ['three'],
  );

  // a server that goes and comes back has the tools this CLI already knows
  await c.w.gateway.setEnabled(notes, false);
  await settled();
  await c.turn('four');
  await c.w.gateway.setEnabled(notes, true);
  await settled();
  await c.turn('five');
  assert.equal(c.processes(), 2);

  // and a tool of MoPilot's own that comes later is not the gateway's: the CLI keeps running
  c.w.registry.register({ name: 'later_tool', policy: 'observe', handler: () => 'ok' });
  await c.turn('six');
  assert.equal(c.processes(), 2);
  await c.close();
});

test('work the CLI still runs is not ended for a new tool: the chat takes it at a later turn', async () => {
  const c = chat('22222222-aaaa-4222-8222-222222222222');
  await c.turn('start the dev server');
  lastQuery().push({ type: 'system', subtype: 'task_started', task_id: 'dev', task_type: 'local_bash', tool_use_id: 'tu' });
  await until('the background command shows', () => c.t.events.some((e: any) => e.kind === 'tasks' && e.tasks.length === 1));
  await c.add('notes');
  await c.turn('while it runs');
  assert.equal(c.processes(), 1);

  lastQuery().push({ type: 'system', subtype: 'task_notification', task_id: 'dev', status: 'completed', output_file: '', summary: '' });
  await until('the background command ended', () => {
    const last = c.t.events.filter((e: any) => e.kind === 'tasks').at(-1);
    return last.tasks.every((x: any) => x.status !== 'running');
  });
  await c.turn('after it');
  assert.equal(c.processes(), 2);
  assert.equal(offered(lastQuery()).length, 1);
  await c.close();
});

test('pages the chat has open in the user’s Chrome are not closed for a new tool: the chat takes it once they are gone', async () => {
  const c = chat('44444444-aaaa-4444-8444-444444444444', true);
  await c.turn('one');
  const q = lastQuery();
  let calls = 0;
  /** The next turn looks at the chat's tabs in Chrome and finds these. */
  const tabs = (...urls: string[]) => {
    const id = `chrome-${++calls}`;
    const found = JSON.stringify({ availableTabs: urls.map((url, i) => ({ tabId: i + 1, title: 'A page', url })) });
    q.reply = () => [
      { type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'mcp__claude-in-chrome__tabs_context_mcp', input: {} }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: found }] }] } },
      { type: 'result', subtype: 'success' },
    ];
  };
  tabs('https://example.com/form');
  await c.turn('open the form');
  await c.add('notes');
  await c.turn('fill it in');
  assert.equal(c.processes(), 1, 'ending the CLI would close the form with it');
  tabs();
  await c.turn('done, close it');
  assert.equal(c.processes(), 1);
  await c.turn('and now');
  assert.equal(c.processes(), 2);
  assert.equal(offered(lastQuery()).length, 1);
  await c.close();
});

test('a message sent into a running turn goes to that turn, whatever was added meanwhile', async () => {
  const c = chat('33333333-aaaa-4333-8333-333333333333');
  await c.turn('one');
  const q = lastQuery();
  q.reply = () => [];
  await c.send('a long turn');
  await c.add('notes');
  await c.send('and this too');
  assert.equal(c.processes(), 1);
  q.push({ type: 'result', subtype: 'success' }, { type: 'result', subtype: 'success' });
  await c.close();
});
