// What `opencode serve` says, as the chat reads it: tool calls and their permission previews, the translation of each event,
// sub-agents, compactions, permissions and questions, and catching up after the event stream dropped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { waitFor } from './support/waitFor.ts';
import { Refuse, fakeServe, openedAgent } from './support/opencode-native-serve.ts';

const require = createRequire(import.meta.url);
const tools = require('../electron/harness/opencode/native/tools.cjs');
const { folded, translate, missed, gapped, abandoned } = require('../electron/harness/opencode/native/translate.cjs');
const { loadCatalog, readCatalog, configOptions, WARM_TRIES } = require('../electron/harness/opencode/native/catalog.cjs');
const { createClient } = require('../electron/harness/opencode/native/client.cjs');
const { since, PAGES } = require('../electron/harness/opencode/native/resync.cjs');
const { isSageToolCall } = require('../electron/harness/acp/clientMethods.cjs');

const servers = ['sage_0123456789ab', 'sage'];
const base = { id: 'c1', cwd: '/w', servers };

test('a tool call reads as opencode’s ACP calls do, and an MCP tool as MoPilot reads one', () => {
  const mcp = tools.pendingCall({ ...base, name: 'sage_0123456789ab_browser_script', input: {} });
  assert.equal(mcp.title, 'mcp__sage_0123456789ab__browser_script');
  assert.equal(mcp.name, mcp.title);
  assert.equal(isSageToolCall(mcp, 'sage_0123456789ab'), true);
  const shell = tools.runningCall({ ...base, name: 'Bash', input: { command: 'ls' } });
  assert.deepEqual([shell.kind, shell.title, shell.rawInput.cwd, shell.locations[0].path], ['execute', 'ls', '/w', '/w']);
  assert.equal(tools.runningCall({ ...base, name: 'shell', input: { workdir: 'sub' } }).locations[0].path, '/w/sub');
  assert.equal(tools.pendingCall({ ...base, name: 'shell', input: { cwd: '/c' }, title: 'T' }).title, 'T');
  assert.equal(tools.pendingCall({ ...base, name: 'shell', input: {} }).title, 'shell');
  for (const [name, input, kind, at] of [
    ['read', { filePath: 'a' }, 'read', '/w/a'],
    ['edit', { path: '/e' }, 'edit', '/e'],
    ['grep', { path: 'd' }, 'search', '/w/d'],
    ['external_directory', { filepath: '/x' }, 'other', '/x'],
    ['write', {}, 'edit', null],
    ['todowrite', {}, 'other', null],
  ] as const) {
    const call = tools.runningCall({ ...base, name, input });
    assert.deepEqual([call.kind, call.locations[0]?.path ?? null], [kind, at], name);
  }
  const done = tools.completedCall({
    ...base,
    name: 'read',
    input: {},
    content: [{ type: 'text', text: 't' }, { type: 'file', uri: 'data:image/png;base64,QQ==' }, { type: 'file', uri: 'file:///x' }, {}],
  });
  assert.deepEqual(
    done.content.map((c: any) => c.content.type),
    ['text', 'image'],
  );
  assert.deepEqual(done.rawOutput, {});
  assert.equal(tools.completedCall({ ...base, name: 'sage_x', input: {}, content: [], metadata: { a: 1 } })._meta.toolName, 'mcp__sage__x');
  const failed = tools.failedCall({ ...base, name: 'shell', input: {}, error: 'boom' });
  assert.deepEqual([failed.content.at(-1).content.text, failed.rawOutput], ['boom', { error: 'boom' }]);
  assert.deepEqual(tools.failedCall({ ...base, name: 'x', input: {}, content: [], metadata: 1, error: 'e' }).rawOutput, {
    metadata: 1,
    error: 'e',
  });
});

test('a permission card shows what an edit or write would do, and what an ask is about', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'oc-perm-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'a'), 'old');
  writeFileSync(path.join(dir, 'big'), 'x'.repeat(tools.PREVIEW_MAX + 1));
  const card = (name: string, input: any, ask: any = {}) =>
    tools.permissionCall({ ask: { id: 'per_1', action: name, ...ask }, tool: input ? { id: 'c', name, input } : null, cwd: dir, servers });
  assert.deepEqual(card('write', { path: 'a', content: 'new' }).content, [
    { type: 'diff', path: path.join(dir, 'a'), oldText: 'old', newText: 'new' },
  ]);
  assert.equal(card('write', { path: 'none', content: 'n' }).content[0].oldText, null);
  assert.equal(card('write', { path: 'big', content: 'n' }).content[0].oldText, null);
  assert.equal(card('write', { path: '.', content: 'n' }).content[0].oldText, null);
  assert.equal(card('write', { path: 'a' }).content, undefined);
  assert.equal(card('write', { content: 'x' }).content, undefined);
  assert.equal(card('edit', { filePath: 'a', oldString: 'o', newString: 'n' }).content[0].newText, 'n');
  assert.equal(card('edit', { path: 'a', oldString: 'o' }).content, undefined);
  assert.equal(card('webfetch', { url: 'http://u' }).title, 'http://u');
  assert.equal(card('websearch', { query: 'q' }).title, 'q');
  assert.equal(card('glob', { pattern: '*' }).title, '*');
  assert.equal(card('read', { filePath: 'a' }).title, 'a');
  for (const key of ['description', 'command', 'parentDir']) assert.equal(card('external_directory', { [key]: key }).title, key);
  const bare = card('external_directory', null, { metadata: undefined, resources: ['/o/*', 'rel', '/a/?', '/b'] });
  assert.deepEqual(bare.locations, [{ path: '/o' }, { path: '/b' }]);
  assert.equal(bare.toolCallId, 'per_1');
  assert.deepEqual(card('doom_loop', null, { metadata: { a: 1 } }).locations, []);
});

const session = () => folded('s', '/w', servers);
const ev = (type: string, data: any, id = 'evt_9') => ({ type, id, data: { sessionID: 's', ...data } });
const updates = (s: any, e: any) => translate(s, e).map((o: any) => o.update);

test('each event becomes the update the chat reads; one of another session is nobody’s', () => {
  const s = session();
  assert.deepEqual(translate(s, { type: 'session.text.delta', data: { sessionID: 'x' } }), []);
  assert.deepEqual(translate(s, { type: 'server.other' }), []);
  assert.deepEqual(updates(s, ev('session.reasoning.delta', { assistantMessageID: 'a', ordinal: 0, delta: 'hm' }))[0], {
    sessionUpdate: 'agent_thought_chunk',
    messageId: 'a:reasoning:0',
    content: { type: 'text', text: 'hm' },
  });
  assert.deepEqual(updates(s, ev('session.tool.progress', { id: 'c' })), []);
  assert.equal(updates(s, ev('session.reasoning.delta', { assistantMessageID: 'n', delta: 'x' }))[0].messageId, 'n:reasoning:0');
  // a call whose first sight was missed still shows its end
  assert.equal(updates(s, ev('session.tool.success', { id: 'z' }))[0].status, 'completed');
  assert.equal(updates(s, ev('session.tool.failed', { id: 'y', error: { message: 'e' } }))[0].status, 'failed');
  updates(s, ev('session.tool.input.started', { id: 'c', name: 'shell' }));
  updates(s, ev('session.tool.called', { id: 'c', input: { command: 'ls' } }));
  assert.equal(updates(s, ev('session.tool.progress', { id: 'c' }))[0].title, 'ls');
  assert.equal(updates(s, ev('session.renamed', { title: 'T' }))[0].title, 'T');
  assert.equal(updates(s, ev('session.retry.scheduled', { attempt: 2, at: 0, error: {} }))[0]._meta['opencode/retry'].attempt, 2);
  assert.deepEqual(updates(s, ev('session.step.streamed', {})), []);
});

test('compactions open, say their summary and end however they ended', () => {
  const s = session();
  assert.deepEqual(updates(s, ev('session.compaction.delta', { text: 'x' })), []);
  assert.deepEqual(updates(s, ev('session.compaction.ended', {})), []);
  assert.equal(updates(s, ev('session.compaction.started', { inputID: 'msg_c' }))[0].compactionId, 'msg_c');
  assert.equal(updates(s, ev('session.compaction.delta', { text: 'sum' }))[0].compactionId, 'msg_c');
  assert.deepEqual(updates(s, ev('session.compaction.ended', { text: 'sum' }))[0].summary, [{ type: 'text', text: 'sum' }]);
  updates(s, ev('session.compaction.started', {}));
  assert.equal(updates(s, ev('session.compaction.ended', { text: '' }))[0].summary, null);
  // an automatic one can fail without starting
  const failed = updates(s, ev('session.compaction.failed', { error: { type: 'x', message: 'a\nb' } }));
  assert.deepEqual(
    failed.map((u: any) => [u.status, u.compactionId]),
    [
      ['in_progress', 'msg_9'],
      ['failed', 'msg_9'],
    ],
  );
  assert.equal(failed[1].error, 'Compaction failed');
  updates(s, ev('session.compaction.started', {}));
  assert.equal(updates(s, ev('session.compaction.failed', { error: { type: 'x', message: 'why' } }))[0].error, 'why');
  updates(s, ev('session.compaction.started', {}));
  assert.equal(updates(s, ev('session.compaction.failed', { error: { type: 'aborted' } }))[0].status, 'cancelled');
});

test('a sub-agent’s work is told beside the chat’s, under its own ids, to any depth', () => {
  const s = session();
  const created = (sessionID: string, parentID: string, title?: string) =>
    translate(s, { type: 'session.created', data: { sessionID, parentID, title } });
  assert.deepEqual(created('other', 'elsewhere'), []);
  assert.equal(created('k', 's', 'look')[0].child.status, 'created');
  assert.equal(created('g', 'k')[0].child.depth, 2);
  const of = (type: string, sessionID: string, data: any = {}) => translate(s, { type, data: { sessionID, ...data } });
  assert.equal(of('session.execution.started', 'k')[0].child.status, 'running');
  assert.equal(of('session.execution.succeeded', 'k')[0].child.status, 'completed');
  assert.equal(of('session.execution.interrupted', 'g')[0].child.status, 'interrupted');
  assert.deepEqual(of('session.execution.failed', 'k', { error: { message: 'e' } })[0].child.error, { message: 'e' });
  assert.deepEqual(of('session.renamed', 'k', { title: 'x' }), []);
  const call = of('session.tool.input.started', 'k', { id: 'c', name: 'read' })[0].child;
  assert.deepEqual([call.type, call.update.toolCallId, call.update.title, call.title], ['update', 'k:c', 'look: read', 'look']);
  const words = of('session.text.delta', 'g', { assistantMessageID: 'a', delta: 'x' })[0].child.update;
  assert.equal(words._meta['opencode/child-session'].depth, 2);
  assert.equal(words.title, undefined);
  of('session.compaction.started', 'k');
  const left = abandoned(s);
  assert.deepEqual(
    left.map((o: any) => o.child.update.status),
    ['failed', 'cancelled'],
  );
  assert.deepEqual(abandoned(s), []);
});

test('what a dropped stream lost is sent from the session’s messages, once', () => {
  const s = session();
  translate(s, ev('session.text.delta', { assistantMessageID: 'a', delta: 'He' }));
  translate(s, ev('session.tool.input.started', { id: 'seen', name: 'read' }));
  translate(s, ev('session.tool.success', { id: 'done', content: [] }));
  const messages = [
    { type: 'user' },
    {
      type: 'assistant',
      id: 'a',
      content: [
        { type: 'text', text: 'Hello' },
        { type: 'reasoning', text: 'why' },
        { type: 'tool', id: 'seen', name: 'read', state: { status: 'completed', content: [], input: { path: 'p' } } },
        { type: 'tool', id: 'new', name: 'shell', state: { status: 'error' } },
        { type: 'tool', id: 'worse', name: 'shell', state: { status: 'error', error: { message: 'bad' }, content: [] } },
        { type: 'tool', id: 'done', name: 'x', state: { status: 'completed' } },
        { type: 'tool', id: 'running', name: 'x', state: { status: 'running' } },
        { type: 'tool', id: 'unknown', name: 'x' },
      ],
    },
    { type: 'assistant', id: 'b' },
  ];
  const out = missed(s, messages).map((o: any) => o.update);
  assert.deepEqual(
    out.filter((u: any) => u.sessionUpdate.endsWith('chunk')).map((u: any) => u.content.text),
    ['llo', 'why'],
  );
  assert.deepEqual(
    out.filter((u: any) => u.status === 'completed' || u.status === 'failed').map((u: any) => [u.toolCallId, u.status]),
    [
      ['seen', 'completed'],
      ['new', 'failed'],
      ['worse', 'failed'],
    ],
  );
  assert.deepEqual(missed(s, messages), []);
});

const form = (fields: any[], extra: any = {}) => ({
  id: 'frm_1',
  sessionID: 'ses_1',
  title: 'Questions',
  metadata: { kind: 'question' },
  fields,
  ...extra,
});

test('after a gap, pieces that may be cut wait for the whole text, so nothing is repeated or lost', () => {
  const s = session();
  const delta = (id: string, d: string) =>
    updates(s, ev('session.text.delta', { assistantMessageID: id, ordinal: 0, delta: d })).map((u: any) => u.content.text);
  assert.deepEqual(delta('a', 'AB'), ['AB']);
  gapped(s);
  // CD was lost; EF arrives before the whole text
  assert.deepEqual(delta('a', 'EF'), []);
  assert.deepEqual(updates(s, ev('session.text.ended', { assistantMessageID: 'a', ordinal: 0, text: 'ABCDEF' }))[0].content.text, 'CDEF');
  assert.deepEqual(updates(s, ev('session.text.ended', { assistantMessageID: 'a', ordinal: 0, text: 'ABCDEF' })), []);
  assert.deepEqual(updates(s, ev('session.reasoning.ended', { assistantMessageID: 'a', ordinal: 1 })), []);
  // a part that starts after the gap streams as usual
  updates(s, ev('session.text.started', { assistantMessageID: 'b', ordinal: 0 }));
  updates(s, ev('session.reasoning.started', { assistantMessageID: 'b', ordinal: 0 }));
  assert.deepEqual(delta('b', 'x'), ['x']);
  assert.equal(updates(s, ev('session.reasoning.delta', { assistantMessageID: 'b', ordinal: 0, delta: 'y' })).length, 1);
});

test('after the stream drops, the turn catches up: its words, what waits for an answer, and its end', async (t) => {
  const { serve, agent, updates, asked, id, session } = await openedAgent(t, {
    sleep: async () => {},
    answer: (method, _p, context: any) => {
      if (method !== 'elicitation/create') return { outcome: { outcome: 'selected', optionId: 'once' } };
      const reply = context.defer(() => {});
      context.respond({ action: 'decline' });
      return reply;
    },
  });
  const done = agent.request('session/prompt', { sessionId: id, prompt: [{ type: 'text', text: 'go' }] });
  await waitFor(() => session.run?.sent);
  serve.routes['session.active'] = () => ({ data: { [id]: { type: 'running' } } });
  // the turn's first message is a page back
  serve.routes['session.messages'] = (c) =>
    c.query.get('cursor')
      ? { data: [{ id: 'msg_1', type: 'user' }], cursor: {} }
      : { data: [{ type: 'assistant', id: 'a', content: [{ type: 'text', text: 'Mid' }] }], cursor: { next: 'older' } };
  // a sub-agent whose start was missed waits for an answer; another chat's ask is left alone
  serve.routes['session.get'] = (c) => ({
    data: c.params.sessionID === 'kid' ? { id: 'kid', parentID: id, title: 'look' } : { id: c.params.sessionID },
  });
  serve.routes['permission.pending'] = () => ({
    data: [
      { id: 'per_9', sessionID: 'kid', action: 'shell' },
      { id: 'per_x', sessionID: 'stranger', action: 'shell' },
    ],
  });
  serve.routes['form.pending'] = () => ({ data: [form([{ key: 'q', type: 'boolean' }], { sessionID: id })] });
  let fails = 1;
  const active = serve.routes['session.active'];
  serve.routes['session.active'] = (c) => {
    if (fails-- > 0) throw new Refuse(500);
    return active(c);
  };
  const drop = () => {
    for (const stream of serve.streams) stream.end();
  };
  drop();
  await waitFor(() => updates.some((u) => u.content?.text === 'Mid'));
  await waitFor(() => asked.length === 2 && serve.called('permission.reply').length === 1);
  assert.equal(serve.called('permission.reply')[0].params.sessionID, 'kid');
  assert.ok(session.run.delivered.has('msg_1'), 'its message is there, so it was delivered');
  // the end event alone now ends the turn
  serve.emit({ type: 'session.execution.succeeded', data: { sessionID: id } });
  assert.deepEqual(await done, { stopReason: 'end_turn' });
  // an end that was missed is read from the session
  const failed = agent.request('session/prompt', { sessionId: id, prompt: [] });
  await waitFor(() => session.run?.sent);
  serve.routes['session.active'] = () => ({ data: {} });
  serve.routes['session.messages'] = () => ({
    data: [
      { type: 'idle', outcome: 'failed' },
      { type: 'assistant', id: 'b', content: [], error: { type: 'unknown', message: 'lost it' } },
      { id: 'msg_2', type: 'user' },
    ],
  });
  const lost = assert.rejects(failed, /lost it/);
  await agent.resync();
  await lost;
  // an end with no reply to blame
  const bare = agent.request('session/prompt', { sessionId: id, prompt: [] });
  await waitFor(() => session.run?.sent);
  serve.routes['session.messages'] = () => ({
    data: [
      { type: 'idle', outcome: 'succeeded' },
      { id: 'msg_3', type: 'user' },
    ],
  });
  await agent.resync();
  assert.deepEqual(await bare, { stopReason: 'end_turn' });
  // a command's turn with the session idle is over
  serve.routes['session.active'] = () => ({ data: { [id]: {} } });
  const command = agent.request('session/prompt', { sessionId: id, prompt: [{ type: 'text', text: '/init' }] });
  await waitFor(() => session.run?.sent);
  await agent.resync();
  assert.ok(session.run);
  serve.routes['session.active'] = () => ({ data: {} });
  await agent.resync();
  assert.deepEqual(await command, { stopReason: 'end_turn' });
  // with nothing running only what waits is read; a catch-up that keeps failing gives up
  serve.routes['permission.pending'] = () => {
    throw new Refuse(500);
  };
  const reads = serve.called('permission.pending').length;
  await agent.resync();
  assert.equal(serve.called('permission.pending').length, reads + 3);
  serve.routes['permission.pending'] = () => null;
  serve.routes['form.pending'] = () => null;
  await agent.resync();
  serve.routes['session.messages'] = () => null;
  assert.deepEqual(await since(agent, id, 'msg_1'), []);
  serve.routes['session.messages'] = () => ({ data: [], cursor: { next: 'more' } });
  const pages = serve.called('session.messages').length;
  assert.deepEqual(await since(agent, id, 'msg_1'), []);
  assert.equal(serve.called('session.messages').length, pages + PAGES);
});

test('the catalog is waited for while a folder gets ready', async (t) => {
  const serve = fakeServe();
  t.after(serve.close);
  const child = serve.spawnFn('x', [], { env: {} });
  const origin: string = await new Promise((r) => child.stdout.on('data', (d: Buffer) => r(JSON.parse(String(d)).url)));
  const client = createClient({ origin, authorization: 'a' });
  let waits = 0;
  serve.routes['plugin.list'] = () => ({ data: waits < 2 ? [] : [{}] });
  assert.ok(await loadCatalog(client, '/p', async () => void waits++));
  assert.equal(waits, 2);
  // a server that lists no plugin is read as it is, in the end
  serve.routes['plugin.list'] = () => ({});
  waits = 0;
  assert.ok(await loadCatalog(client, '/p', async () => void waits++));
  assert.equal(waits, WARM_TRIES - 1);
  serve.routes['model.list'] = () => ({ data: [] });
  serve.routes['model.default'] = () => ({ data: null });
  await assert.rejects(
    loadCatalog(client, '/p', async () => {}),
    /no models or agents/,
  );
  serve.routes['model.list'] = () => ({ data: [{ id: 'm', providerID: 'p', name: 'M' }] });
  serve.routes['provider.list'] = () => ({ data: [] });
  const bare = await readCatalog(client, '/p');
  const options = configOptions(bare, {});
  assert.deepEqual(
    options.map((o: any) => o.id),
    ['model', 'mode'],
  );
  assert.equal(options[0].options[0].name, 'p / M');
  // the default wait is the app's clock
  serve.routes['plugin.list'] = () => ({ data: waits++ > WARM_TRIES ? [{}] : [] });
  waits = WARM_TRIES;
  assert.ok(await loadCatalog(client, '/p'));
});
