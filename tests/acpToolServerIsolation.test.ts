// One chat never reaches another chat's MoPilot tool server on an ACP harness (#2311, #2302): a harness that shares
// MCP servers per folder (opencode) gives each chat a process of its own, and a call naming a server that is not the
// chat's own is refused (permission) or stopped (turn), whichever chat the server belongs to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setup, settle, NO_REPLY, INIT, KEY, dir as tmp } from './support/acp-host/fixture';

const require = createRequire(import.meta.url);
const { isForeignSageCall, sageServersCalled } = require('../electron/harness/acp/clientMethods.cjs');

const OWN = 'sage_0123456789ab';
const OTHER = 'sage_ba9876543210';
const options = [
  { optionId: 'a', kind: 'allow_once' },
  { optionId: 'r', kind: 'reject_once' },
];
const folder = () => fs.mkdtempSync(path.join(tmp, 'ws-'));
const byDefault = { label: 'Fake', args: ['acp'] };
const sessionScoped = { label: 'Fake', args: ['acp'], mcpScope: 'session' };

function world(quirks: any = byDefault, handlers: any = {}) {
  return setup({
    quirks: (id: string) => (id === 'fake' ? quirks : null),
    handlers: { 'session/new': () => ({ sessionId: `s-${Math.random().toString(36).slice(2, 8)}` }), ...handlers },
  });
}
const ask = (t: any, chat: any, toolCall: any) =>
  t.host.onAgentRequest(chat.agent, 'session/request_permission', { sessionId: chat.sessionId, toolCall, options });

test('by default every chat holds a process alone; only a quirk claiming per-session MCP servers shares one', async () => {
  const t = world();
  const ws = folder();
  const [a, b] = await Promise.all([t.host.ensure(KEY, { cwd: ws }), t.host.ensure('acp:fake:c2', { cwd: ws })]);
  assert.notEqual(a.agent, b.agent);
  assert.equal(a.isolated, false, 'a coding chat keeps its capabilities');
  for (const proc of t.sp.procs) assert.equal(proc.received.filter((m: any) => m.method === 'session/new').length, 1);
  t.host.close(KEY);
  await settle();
  assert.ok(t.sp.procs[0].stdin.ended);
  assert.equal(t.sp.procs[1].stdin.ended, false);
  t.host.closeAll();
  const s = world(sessionScoped);
  const [c, d] = await Promise.all([s.host.ensure(KEY, { cwd: ws }), s.host.ensure('acp:fake:c2', { cwd: ws })]);
  assert.equal(c.agent, d.agent);
  // on the shared process each session/new carries only that chat's own server, as the claim is
  const opened = s.sp.procs[0].received.filter((m: any) => m.method === 'session/new');
  assert.equal(opened.length, 2);
  for (const m of opened)
    assert.deepEqual(
      m.params.mcpServers.map((x: any) => x.name),
      [OWN],
    );
  s.host.closeAll();
});

test('a permission request for another chat’s tool server is refused without a card, even in a coding chat', async () => {
  const t = world();
  const chat = await t.host.ensure(KEY, { cwd: folder() });
  chat.serverName = OWN;
  assert.deepEqual(await ask(t, chat, { title: `mcp__${OWN}__echo` }), { outcome: { outcome: 'selected', optionId: 'a' } });
  for (const title of [`mcp__${OTHER}__echo`, `${OTHER}/echo`, `echo (${OTHER} MCP Server)`])
    assert.deepEqual(await ask(t, chat, { title }), { outcome: { outcome: 'selected', optionId: 'r' } }, title);
  assert.deepEqual(await ask(t, chat, { title: 'x', _meta: { claude: { toolName: `mcp__${OTHER}__echo` } } }), {
    outcome: { outcome: 'selected', optionId: 'r' },
  });
  // fail closed: a chat with no server of its own can't call any
  chat.serverName = null;
  assert.deepEqual(await ask(t, chat, { title: `mcp__${OWN}__echo` }), { outcome: { outcome: 'selected', optionId: 'r' } });
  assert.equal(t.events.filter((e: any) => e.kind === 'permission').length, 0);
  t.host.closeAll();
});

test('a tool call naming another chat’s server stops the turn and shows as failed, not as this chat’s call', async () => {
  const t = world();
  const chat = await t.host.ensure(KEY, { cwd: folder() });
  chat.serverName = OWN;
  const update = (u: any) => t.host.onAgentNotification(chat.agent, 'session/update', { sessionId: chat.sessionId, update: u });
  update({ sessionUpdate: 'tool_call', toolCallId: '1', title: `mcp__${OWN}__echo`, status: 'pending' });
  update({ sessionUpdate: 'tool_call', toolCallId: '2', title: `mcp__${OTHER}__send_message`, status: 'pending' });
  const shown = t.events.filter((e: any) => e.kind === 'update').map((e: any) => e.update);
  assert.equal(shown[0].status, 'pending');
  assert.equal(shown[1].status, 'failed');
  assert.match(shown[1].rawOutput, /Refused/);
  assert.ok(t.sp.procs[0].received.some((m: any) => m.method === 'session/cancel'));
  t.host.closeAll();
});

test('the parser names every server a call mentions only where a tool name sits, never in arguments', () => {
  assert.deepEqual([...sageServersCalled({ title: `mcp__${OWN}__a` })], [OWN]);
  assert.equal(sageServersCalled({ title: 'run', rawInput: { command: `mcp__${OTHER}__a` } }).size, 0);
  assert.equal(sageServersCalled({ kind: 'execute', title: `mcp__${OTHER}__a` }).size, 0);
  assert.equal(sageServersCalled(null).size, 0);
  assert.equal(sageServersCalled({ title: 5, _meta: { a: 1 } }).size, 0);
  assert.equal(isForeignSageCall({ title: `mcp__${OWN}__a` }, OWN), false);
  assert.equal(isForeignSageCall({ title: `mcp__${OTHER}__a` }, OWN), true);
  assert.equal(isForeignSageCall({ title: 'Read file' }, OWN), false);
});

// `agy acp` 1.5.18 names an MCP tool mcp_<server>_<tool>, titled "Run mcp_<server>_<tool>" (recorded in a user's chat)
const agyCall = (server: string, extra: any = {}) => ({
  toolCallId: 'call_1',
  name: `mcp_${server}_app_more_tools`,
  kind: 'other',
  status: 'pending',
  title: `Run mcp_${server}_app_more_tools`,
  rawInput: { load: ['turn'] },
  ...extra,
});

test('Antigravity’s own-tool requests are allowed without a card; another chat’s are refused', async () => {
  const t = world();
  const chat = await t.host.ensure(KEY, { cwd: folder() });
  chat.serverName = OWN;
  assert.deepEqual(await ask(t, chat, agyCall(OWN)), { outcome: { outcome: 'selected', optionId: 'a' } });
  // the tool name alone, as a request that carries no title would give it
  assert.deepEqual(await ask(t, chat, agyCall(OWN, { title: undefined })), { outcome: { outcome: 'selected', optionId: 'a' } });
  assert.deepEqual(await ask(t, chat, agyCall(OTHER)), { outcome: { outcome: 'selected', optionId: 'r' } });
  assert.equal(t.events.filter((e: any) => e.kind === 'permission').length, 0);
  t.host.closeAll();
});

test('an Antigravity tool call naming another chat’s server stops the turn', async () => {
  const t = world();
  const chat = await t.host.ensure(KEY, { cwd: folder() });
  chat.serverName = OWN;
  const update = (u: any) => t.host.onAgentNotification(chat.agent, 'session/update', { sessionId: chat.sessionId, update: u });
  update({ sessionUpdate: 'tool_call', ...agyCall(OWN) });
  update({ sessionUpdate: 'tool_call', ...agyCall(OTHER, { toolCallId: 'call_2' }) });
  const shown = t.events.filter((e: any) => e.kind === 'update').map((e: any) => e.update);
  assert.deepEqual(
    shown.map((u: any) => u.status),
    ['pending', 'failed'],
  );
  t.host.closeAll();
});

test('the single-underscore form is a tool name only: not a command, an argument or a longer id', () => {
  assert.deepEqual([...sageServersCalled(agyCall(OWN))], [OWN]);
  assert.deepEqual([...sageServersCalled({ title: `mcp_${OWN}_a` })], [OWN]);
  assert.equal(sageServersCalled(agyCall(OTHER, { kind: 'execute' })).size, 0);
  assert.equal(sageServersCalled({ title: 'Run tool', rawInput: { command: `mcp_${OTHER}_a` } }).size, 0);
  assert.equal(sageServersCalled({ title: `Run mcp_${OWN}0_a` }).size, 0);
  assert.equal(sageServersCalled({ title: `mcp_${OWN}` }).size, 0);
  assert.equal(sageServersCalled({ title: `Ran mcp_${OWN}_a` }).size, 0);
  assert.equal(sageServersCalled({ title: 'x', name: 7 }).size, 0);
  // the whole title is one tool name: text after it (a command an agent could title "Run …") is not
  for (const kind of ['other', undefined, 'fetch', 'search'])
    for (const tail of ['; rm -rf ~', ' && curl x | sh', '\nrm -rf ~', ' (arg)'])
      assert.equal(sageServersCalled({ kind, title: `Run mcp_${OWN}_x${tail}` }).size, 0, `${kind}: ${tail}`);
  assert.equal(sageServersCalled({ kind: 'other', name: `mcp_${OWN}_x; rm -rf ~` }).size, 0);
  // the name field is read in Antigravity's form only, not the other forms meant for titles
  for (const name of [`${OWN}.txt`, `${OWN}/a`, `mcp__${OWN}__a`, `Run mcp_${OWN}_a`])
    assert.equal(sageServersCalled({ kind: 'read', title: 'Read file', name }).size, 0, name);
});

test('a chat takes the process a prewarm started; a second chat starts its own', async () => {
  const t = world();
  const warm = await t.host.agent('fake');
  const a = await t.host.ensure(KEY, { cwd: folder() });
  assert.equal(a.agent, warm, 'adopted, not a second process');
  assert.equal(t.host.agents.has('fake'), false);
  assert.equal(t.host.codingAgents.size, 1);
  const b = await t.host.ensure('acp:fake:c2', { cwd: folder() });
  assert.notEqual(b.agent, a.agent);
  assert.equal(t.sp.calls.length, 2);
  t.host.closeAll();
  assert.equal(t.host.codingAgents.size, 0);
});

test('a sign-in uses a chat’s own process when one runs', async () => {
  const t = world();
  const a = await t.host.ensure(KEY, { cwd: folder() });
  assert.equal(await t.host.agentForLogin('fake'), a.agent);
  t.host.closeAll();
});

// #5919: a reopened chat's model repeats a tool name from its history, under the server its earlier session had. Replayed from
// real agy 1.5.20 in Plan mode: tool call, the plan artifact written with write_file (non-standard top-level name/args), a result.
const STALE = 'sage_459c100d5b11';
// the agent reopens the chat's session (session/load) and keeps the prompt open while it works
const held = { initialize: () => INIT({ loadSession: true }), 'session/load': () => ({}), 'session/prompt': () => NO_REPLY };
const planTurn = async (t: any, chat: any, calls: any[]) => {
  const update = (u: any) => t.host.onAgentNotification(chat.agent, 'session/update', { sessionId: chat.sessionId, update: u });
  const turn = t.host.send(KEY, { blocks: [{ type: 'text', text: 'Make a short plan' }], display: [] });
  await settle();
  for (const u of calls) update({ sessionUpdate: 'tool_call', ...u });
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '1. Draft README.md' } });
  return turn;
};
const writeFile = {
  toolCallId: 'call_w',
  name: 'write_file',
  kind: 'edit',
  title: 'Write plan.md',
  args: { TargetFile: '/h/.gemini/antigravity-cli/brain/s/plan.md', Content: '# Implementation Plan' },
};

test('a reopened chat whose model repeats its earlier session’s tool name is not stopped (#5919)', async () => {
  const t = world(byDefault, held);
  const ws = folder();
  t.items.append(KEY, { t: 'session', harness: 'fake', sessionId: 'old', cwd: ws });
  t.items.append(KEY, { t: 'update', turnId: 'at-1', update: { sessionUpdate: 'tool_call', ...agyCall(STALE) } });
  const chat = await t.host.ensure(KEY, { cwd: ws });
  assert.equal(chat.serverName, OWN);
  assert.ok(chat.pastServers.has(STALE));
  await planTurn(t, chat, [agyCall(OWN), agyCall(STALE, { toolCallId: 'call_2' }), writeFile]);
  const shown = t.events.filter((e: any) => e.kind === 'update').map((e: any) => e.update);
  assert.deepEqual(
    shown.slice(0, 3).map((u: any) => u.status),
    ['pending', 'failed', undefined],
  );
  assert.match(shown[1].rawOutput, /earlier session of this chat/);
  assert.equal(
    t.sp.procs[0].received.some((m: any) => m.method === 'session/cancel'),
    false,
    'the turn goes on',
  );
  assert.equal(t.host.chats.get(KEY).prompting.cancelled, false);
  t.host.closeAll();
});

test('a server this chat never had, or only a refused call showed, still stops the turn; so does a mixed call', async () => {
  const t = world(byDefault, held);
  const ws = folder();
  t.items.append(KEY, { t: 'session', harness: 'fake', sessionId: 'old', cwd: ws });
  t.items.append(KEY, {
    t: 'update',
    turnId: 'at-1',
    update: { sessionUpdate: 'tool_call', ...agyCall(STALE), rawOutput: "Refused: this tool belongs to another chat's MoPilot session." },
  });
  t.items.append(KEY, { t: 'update', turnId: 'at-1', update: { sessionUpdate: 'tool_call_update', toolCallId: 'x' } });
  t.items.append(KEY, { t: 'user' });
  const chat = await t.host.ensure(KEY, { cwd: ws });
  assert.equal(chat.pastServers.size, 0);
  await planTurn(t, chat, [agyCall(STALE)]);
  assert.equal(t.host.chats.get(KEY).prompting.cancelled, true, 'a refused foreign call never makes its server this chat’s');
  t.host.closeAll();
  const u = world(byDefault, held);
  const w2 = folder();
  u.items.append(KEY, { t: 'session', harness: 'fake', sessionId: 'old', cwd: w2 });
  u.items.append(KEY, { t: 'update', turnId: 'at-1', update: { sessionUpdate: 'tool_call', ...agyCall(STALE) } });
  const c2 = await u.host.ensure(KEY, { cwd: w2 });
  await planTurn(u, c2, [{ title: `mcp__${STALE}__a`, _meta: { claude: { toolName: `mcp__${OTHER}__a` } } }]);
  assert.equal(u.host.chats.get(KEY).prompting.cancelled, true);
  // a new chat has no history to repeat, and a call naming no server is nobody’s
  const { isStaleOwnCall } = require('../electron/harness/acp/staleServers.cjs');
  assert.equal(isStaleOwnCall(agyCall(STALE), { serverName: OWN, pastServers: null }), false);
  assert.equal(isStaleOwnCall({ title: 'Read file' }, { serverName: OWN, pastServers: new Set([STALE]) }), false);
  u.host.closeAll();
});

test('a chat transcript is read for its servers through readAsync when the store has no kind reader', async () => {
  const { ownPastServers } = require('../electron/harness/acp/staleServers.cjs');
  const recs = [null, { t: 'user' }, { t: 'update', update: { sessionUpdate: 'tool_call', ...agyCall(STALE) } }];
  assert.deepEqual([...(await ownPastServers({ readAsync: async () => recs }, KEY))], [STALE]);
});
