// MoPilot's native opencode 2.x agent against a fake `opencode serve`: starting, sessions and their settings, a turn from
// prompt to its end (tools, usage, the turn's changes), stops, failures, and what happens when the server goes away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor } from './support/waitFor.ts';
import { MODEL, Refuse, nativeAgent, openedAgent } from './support/opencode-native-serve.ts';

const prompt = (id: string, text = 'hello') => ({ sessionId: id, prompt: [{ type: 'text', text }] });
const kinds = (updates: any[]) => updates.map((u) => u.sessionUpdate);
const step = (sessionID: string, extra: any = {}) => ({
  type: 'session.step.ended',
  data: { sessionID, finish: 'stop', cost: 0.5, tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } }, ...extra },
});

test('the agent connects only to a 2.x server with every operation, with the to-do tool turned on', async (t) => {
  const old = await nativeAgent(t, { version: '1.19.6' });
  old.agent.start();
  await assert.rejects(old.agent.initialize(), /version 1\.19\.6/);
  const none = await nativeAgent(t);
  none.serve.routes['info.get'] = () => ({});
  none.agent.start();
  await assert.rejects(none.agent.initialize(), /version unknown/);
  const thin = await nativeAgent(t);
  thin.serve.spec = { paths: {} };
  thin.agent.start();
  await assert.rejects(thin.agent.initialize(), /lacks info\.get/);
  const ok = await nativeAgent(t);
  assert.equal(ok.agent.pid, null);
  assert.throws(() => ok.agent.api(), /not running/);
  ok.agent.start();
  const init = await ok.agent.initialize();
  assert.equal(ok.agent.pid, 77);
  assert.equal(init.agentInfo.version, '2.4.3');
  assert.deepEqual([ok.agent.caps.resume, ok.agent.caps.close, ok.agent.native], [true, true, true]);
  const config = JSON.parse(ok.serve.children[0].env.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual([config.share, config.experimental.todo], ['disabled', true]);
  const said: string[] = [];
  ok.agent.on('stderr', (d: string) => said.push(d));
  ok.serve.children[0].stderr.emit('data', Buffer.from('log'));
  assert.deepEqual(said, ['log']);
});

test('a new session offers its models, effort, modes and commands, with MoPilot tools called directly', async (t) => {
  const mcp = [
    { name: 'sage_0123456789ab', command: '/sage', args: ['-x'], env: [{ name: 'A', value: '1' }] },
    { type: 'http', name: 'plug', url: 'http://h', headers: [{ name: 'K', value: 'v' }] },
  ];
  let polls = 0;
  const made = await nativeAgent(t, { sleep: async () => {} });
  made.serve.routes['mcp.list'] = () => ({ data: [{ name: 'sage_0123456789ab', status: { status: polls++ ? 'connected' : 'pending' } }] });
  made.agent.start();
  await made.agent.initialize();
  const opened = await made.agent.request('session/new', { cwd: '/p', mcpServers: mcp });
  assert.equal(opened.sessionId, 'ses_1');
  // two models of one provider are listed by name
  made.serve.routes['model.list'] = () => ({ data: [{ ...MODEL, id: 'z', name: 'Zed' }, MODEL] });
  assert.deepEqual(
    opened.configOptions.map((o: any) => [o.id, o.currentValue]),
    [
      ['model', 'fake/m1'],
      ['effort', 'default'],
      ['mode', 'mopilot-ask'],
    ],
  );
  const added = made.serve.called('mcp.add');
  assert.deepEqual(
    added.map((c) => c.body.config.codemode),
    [false, false],
  );
  assert.deepEqual(added[0].body.config.command, ['/sage', '-x']);
  assert.equal(added[1].body.config.headers.K, 'v');
  assert.equal(made.serve.called('mcp.list').length, 2);
  await waitFor(() => made.updates.length);
  assert.deepEqual(
    made.updates[0].availableCommands.map((c: any) => c.name),
    ['init', 'bare', 'compact', 'docs', 'quiet'],
  );
  // an MCP server that never settles is waited for only so long; one that can't be added leaves no session
  made.serve.routes['mcp.list'] = () => ({ data: [{ name: 'plug', status: { status: 'pending' } }] });
  made.serve.routes['session.create'] = () => ({ data: { id: 'ses_2' } });
  await made.agent.request('session/new', { cwd: '/p', mcpServers: [mcp[1]] });
  made.serve.routes['mcp.add'] = () => {
    throw new Refuse(500);
  };
  made.serve.routes['session.create'] = () => ({ data: { id: 'ses_3' } });
  await assert.rejects(made.agent.request('session/new', { cwd: '/p', mcpServers: [mcp[1]] }), { code: -32603, message: 'refused' });
  assert.equal(made.agent.sessions.has('ses_3'), false);
  await assert.rejects(made.agent.request('session/new', { cwd: '/p', mcpServers: [{ type: 'sse', name: 'x' }] }), /takes no sse/);
});

test('a reopened session keeps its own model and mode; settings are set on the server, and a refusal changes nothing', async (t) => {
  const { agent, serve, updates } = await openedAgent(t);
  const reopened = await agent.request('session/resume', { sessionId: 'ses_9', cwd: '/other' });
  assert.deepEqual(
    reopened.configOptions.map((o: any) => o.currentValue),
    ['fake/m1', 'default', 'plan'],
  );
  assert.equal(agent.sessions.get('ses_9').cwd, '/p');
  serve.routes['session.get'] = () => ({ data: { id: 'ses_8' } });
  await agent.request('session/load', { sessionId: 'ses_8', cwd: '/other', mcpServers: [] });
  assert.equal(agent.sessions.get('ses_8').cwd, '/other');
  const set = (configId: string, value: string) => agent.request('session/set_config_option', { sessionId: 'ses_1', configId, value });
  assert.equal((await set('model', 'other/big')).configOptions[0].currentValue, 'other/big');
  assert.equal((await set('model', 'fake/m1')).configOptions[0].currentValue, 'fake/m1');
  assert.equal((await set('effort', 'high')).configOptions[1].currentValue, 'high');
  assert.equal((await set('effort', 'default')).configOptions[1].currentValue, 'default');
  assert.deepEqual(serve.called('session.model').at(-1)!.body.model, { providerID: 'fake', id: 'm1', variant: 'default' });
  assert.deepEqual(await agent.request('session/set_mode', { sessionId: 'ses_1', modeId: 'plan' }), {});
  await assert.rejects(set('mode', 'nope'), /no mode nope/);
  await assert.rejects(set('model', 'no/model'), /no model no\/model/);
  await assert.rejects(set('effort', 'huge'), /no effort huge/);
  await assert.rejects(set('colour', 'red'), /no colour red/);
  serve.routes['session.agent'] = () => {
    throw new Refuse(400, { message: 'nope', _tag: 'X' });
  };
  await assert.rejects(set('mode', 'mopilot-ask'), /nope/);
  assert.equal(agent.sessions.get('ses_1').selection.agent, 'plan');
  // the agent's own change of mode is told once
  updates.length = 0;
  serve.emit(
    { type: 'session.agent.selected', data: { sessionID: 'ses_1', agent: 'plan' } },
    { type: 'session.agent.selected', data: { sessionID: 'ses_1', agent: 'mopilot-ask' } },
  );
  await waitFor(() => updates.some((u) => u.sessionUpdate === 'config_option_update'));
  assert.equal(updates.filter((u) => u.sessionUpdate === 'config_option_update').length, 1);
  await assert.rejects(agent.request('session/set_mode', { sessionId: 'gone', modeId: 'plan' }), { code: -32602 });
  await assert.rejects(agent.request('session/list', {}), { code: -32601 });
  await assert.rejects(agent.request('session/new', { cwd: '/p' }, { timeoutMs: 0.001 }), /timed out/);
  serve.routes['session.get'] = () => {
    throw new Refuse(401, { message: 'who are you', _tag: 'UnauthorizedError' });
  };
  await assert.rejects(agent.request('session/load', { sessionId: 'x', cwd: '/p' }, { timeoutMs: 5000 }), { code: -32000 });
});

test('a changed catalog is told once, and only when what the session offers changed', async (t) => {
  const { agent, serve, updates, session } = await openedAgent(t);
  await waitFor(() => updates.length);
  updates.length = 0;
  serve.emit({ type: 'model.updated', data: {} });
  await waitFor(() => serve.called('model.list').length >= 2);
  await session.reloading;
  assert.deepEqual(updates, []);
  serve.routes['command.list'] = () => ({ data: [] });
  serve.emit({ type: 'command.updated', data: {} });
  await waitFor(() => updates.length === 2);
  assert.deepEqual(kinds(updates), ['config_option_update', 'available_commands_update']);
  serve.routes['agent.list'] = () => ({ data: [] });
  serve.emit({ type: 'agent.updated', data: {} });
  await waitFor(() => serve.called('agent.list').length >= 4);
  await session.reloading;
  assert.equal(updates.length, 2);
  serve.routes['agent.list'] = () => {
    throw new Refuse(500);
  };
  agent.reload(session);
  await session.reloading;
  agent.kill();
  agent.reload(session);
  await session.reloading;
});

test('a turn: the message goes out, its work comes back, and it ends with its tokens and what it changed', async (t) => {
  const { agent, serve, updates, notes, id } = await openedAgent(t);
  serve.routes['session.diff'] = () => ({ data: [{ patch: 'diff --git a/x b/x' }, { patch: 'diff --git a/y b/y\n' }, {}] });
  const receipt = { received: false };
  const done = agent.request('session/prompt', prompt(id), { receipt });
  await waitFor(() => serve.called('session.prompt').length);
  await assert.rejects(agent.request('session/prompt', prompt(id)), /still working/);
  // an execution that ended without taking the message is not this turn's end
  serve.emit({ type: 'session.execution.succeeded', data: { sessionID: id } });
  serve.turn(id, 'msg_1', [
    { type: 'session.text.delta', data: { sessionID: id, assistantMessageID: 'a1', delta: 'Hi' } },
    step(id),
    step(id, { finish: 'length', tokens: { input: 1, output: 1, reasoning: 2, cache: { read: 3, write: 4 } }, cost: undefined }),
  ]);
  const answer = await done;
  assert.deepEqual(answer, {
    stopReason: 'max_tokens',
    usage: { inputTokens: 11, outputTokens: 6, totalTokens: 26, thoughtTokens: 2, cachedReadTokens: 3, cachedWriteTokens: 4 },
  });
  assert.equal(receipt.received, true);
  const usage = updates.filter((u) => u.sessionUpdate === 'usage_update');
  assert.deepEqual(
    usage.map((u) => [u.used, u.size, u.cost.amount]),
    [
      [15, 100000, 0.5],
      [11, 100000, 0.5],
    ],
  );
  assert.equal(updates.at(-1).diff, 'diff --git a/x b/x\ndiff --git a/y b/y\n');
  assert.equal(serve.called('session.diff')[0].query.get('from'), 'msg_1');
  assert.deepEqual(serve.called('session.prompt')[0].body, { text: 'hello', files: [], delivery: 'steer' });
  assert.deepEqual(notes, []);
  // a content filter is a refusal, by its finish or its error; a step with no window or tokens says nothing
  serve.routes['session.diff'] = () => {
    throw new Refuse(500);
  };
  const filtered = agent.request('session/prompt', prompt(id));
  await waitFor(() => serve.called('session.prompt').length === 2);
  serve.turn(id, 'msg_2', [
    step(id, { finish: 'content-filter', tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } }),
  ]);
  assert.equal((await filtered).stopReason, 'refusal');
  const refused = agent.request('session/prompt', prompt(id));
  await waitFor(() => serve.called('session.prompt').length === 3);
  serve.turn(id, 'msg_3', [{ type: 'session.step.failed', data: { sessionID: id, error: { type: 'provider.content-filter' } } }], 'failed');
  assert.deepEqual(await refused, { stopReason: 'refusal' });
});

test('a failed turn answers with the provider’s words, and a retry it waits on is said meanwhile', async (t) => {
  const { agent, serve, updates, id } = await openedAgent(t);
  const reported: any[] = [];
  agent.on('providerError', (e: unknown) => reported.push(e));
  const run = (n: number) => {
    const done = agent.request('session/prompt', prompt(id));
    return { done, sent: waitFor(() => serve.called('session.prompt').length === n) };
  };
  const first = run(1);
  await first.sent;
  serve.turn(
    id,
    'msg_1',
    [
      { type: 'session.retry.scheduled', data: { sessionID: id, attempt: 1, at: 0, error: { message: 'Rate limit exceeded' } } },
      {
        type: 'session.step.failed',
        data: {
          sessionID: id,
          error: { type: 'provider.auth', message: 'bad key' },
          tokens: { input: 1, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        },
      },
    ],
    'failed',
  );
  await assert.rejects(first.done, { code: -32000, message: 'Authentication required: bad key' });
  assert.deepEqual(reported, [{ sessionId: id, text: 'Rate limit exceeded' }]);
  assert.ok(updates.some((u) => u._meta?.['opencode/retry']));
  const second = run(2);
  await second.sent;
  serve.turn(id, 'msg_2', [], 'failed', { type: 'unknown' });
  await assert.rejects(second.done, { code: -32603, message: 'opencode failed' });
  // an aborted step in a turn that ended well is not its failure
  const third = run(3);
  await third.sent;
  serve.turn(id, 'msg_3', [], 'failed', { type: 'aborted', message: 'x' });
  assert.deepEqual(await third.done, { stopReason: 'end_turn' });
  serve.routes['session.prompt'] = () => {
    throw new Refuse(400, { message: 'bad prompt' });
  };
  await assert.rejects(agent.request('session/prompt', prompt(id)), /bad prompt/);
  assert.equal(agent.sessions.get(id).run, null);
});

test('commands, compactions, skills and hidden context go to their own routes', async (t) => {
  const { agent, serve, id } = await openedAgent(t);
  const command = agent.request('session/prompt', prompt(id, '/init now please'));
  await waitFor(() => serve.called('session.command').length);
  serve.turn(id, 'msg_whatever');
  assert.deepEqual(await command, { stopReason: 'end_turn' });
  assert.deepEqual(serve.called('session.command')[0].body, { name: 'init', text: 'now please', files: [], delivery: 'steer' });
  const compact = agent.request('session/prompt', prompt(id, '/compact'));
  await waitFor(() => serve.called('session.compact').length);
  serve.turn(id, 'msg_1');
  await compact;
  assert.equal(serve.called('session.diff').length, 0, 'neither started with a message of the user’s');
  const blocks = [
    { type: 'text', text: 'secret note', annotations: { audience: ['assistant'] } },
    { type: 'text', text: 'ui only', annotations: { audience: ['user'] } },
    { type: 'text', text: '/docs read this' },
    { type: 'image', data: 'AAA', mimeType: 'image/png' },
    { type: 'image', uri: 'file:///i.png' },
    { type: 'image' },
    { type: 'resource_link', uri: 'file:///a', name: 'a' },
    { type: 'resource_link', uri: 'file:///b' },
    { type: 'resource', resource: { uri: 'file:///c', text: 'body' } },
    { type: 'resource', resource: { blob: 'QQ==', mimeType: 'application/pdf' } },
    { type: 'resource', resource: { blob: 'QQ==' } },
    { type: 'resource' },
    { type: 'audio' },
  ];
  const skill = agent.request('session/prompt', { sessionId: id, prompt: blocks });
  await waitFor(() => serve.called('session.prompt').length);
  serve.turn(id, 'msg_2');
  await skill;
  assert.equal(serve.called('session.synthetic')[0].body.text, 'secret note');
  const sent = serve.called('session.prompt')[0].body;
  assert.equal(sent.text, '/docs read this\n[file:///c]\nbody');
  assert.deepEqual(sent.skills, [{ id: 'docs' }]);
  assert.deepEqual(
    sent.files.map((f: any) => f.uri),
    [
      'data:image/png;base64,AAA',
      'file:///i.png',
      'file:///a',
      'file:///b',
      'data:application/pdf;base64,QQ==',
      'data:application/octet-stream;base64,QQ==',
    ],
  );
  // a request with no prompt sends an empty one
  const empty = agent.request('session/prompt', { sessionId: id });
  await waitFor(() => serve.called('session.prompt').length === 2);
  serve.turn(id, 'msg_3');
  await empty;
});
