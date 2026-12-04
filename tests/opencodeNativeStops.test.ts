// Stops, failures of the server and what a native opencode agent does around a turn: a stop at any point of a send, a close,
// a server that exits or loses its events, commands that queue nothing, dropped MCP servers and signing in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';
import { Refuse, openedAgent } from './support/opencode-native-serve.ts';

const require = createRequire(import.meta.url);
const { OpencodeAgent } = require('../electron/harness/opencode/native/agent.cjs');

const prompt = (id: string, text = 'hello') => ({ sessionId: id, prompt: [{ type: 'text', text }] });
test('a stop interrupts the turn; one that had not started ends at once; a close stops what runs', async (t) => {
  const { agent, serve, updates, id } = await openedAgent(t);
  agent.notify('session/other', {});
  agent.notify('session/cancel', { sessionId: 'unknown' });
  const done = agent.request('session/prompt', prompt(id));
  await waitFor(() => serve.called('session.prompt').length);
  serve.emit(
    { type: 'session.inbox.delivered', data: { sessionID: id, inboxID: 'msg_1' } },
    { type: 'session.tool.input.started', data: { sessionID: id, id: 'c1', name: 'shell' } },
  );
  await waitFor(() => updates.some((u) => u.toolCallId === 'c1'));
  agent.notify('session/cancel', { sessionId: id });
  await waitFor(() => serve.called('session.interrupt').length);
  serve.emit({ type: 'session.execution.interrupted', data: { sessionID: id } });
  assert.deepEqual(await done, { stopReason: 'cancelled' });
  assert.equal(updates.filter((u) => u.toolCallId === 'c1').at(-1).status, 'failed');
  // accepted but not started: the message is taken out of the inbox and the turn ends here
  serve.routes['session.interrupt'] = () => ({ interrupted: false });
  const idle = agent.request('session/prompt', prompt(id));
  await waitFor(() => agent.sessions.get(id).run?.sent);
  agent.notify('session/cancel', { sessionId: id });
  assert.deepEqual(await idle, { stopReason: 'cancelled' });
  assert.deepEqual(serve.called('inbox.cancel')[0].params, { sessionID: id, inboxID: 'msg_2' });
  // a command has no message to take out
  serve.routes['session.active'] = () => ({ data: { [id]: {} } });
  const command = agent.request('session/prompt', prompt(id, '/init'));
  await waitFor(() => agent.sessions.get(id).run?.sent);
  agent.notify('session/cancel', { sessionId: id });
  assert.deepEqual(await command, { stopReason: 'cancelled' });
  assert.equal(serve.called('inbox.cancel').length, 1);
  // a stop while the hidden context goes out keeps the message from going
  let release: (() => void) | undefined;
  serve.routes['session.synthetic'] = () => new Promise<object>((r) => (release = () => r({ data: {} })));
  const prompts = serve.called('session.prompt').length;
  const early = agent.request('session/prompt', {
    sessionId: id,
    prompt: [{ type: 'text', text: 'n', annotations: { audience: ['assistant'] } }],
  });
  await waitFor(() => release);
  agent.notify('session/cancel', { sessionId: id });
  release!();
  assert.deepEqual(await early, { stopReason: 'cancelled' });
  assert.equal(serve.called('session.prompt').length, prompts);
  // one while the message goes out waits for the server to have it, then stops it; nothing keeps running
  serve.routes['session.prompt'] = () => new Promise<object>((r) => (release = () => r({ data: { id: 'msg_late' } })));
  release = undefined;
  const during = agent.request('session/prompt', prompt(id));
  await waitFor(() => release);
  const before = serve.called('session.interrupt').length;
  agent.notify('session/cancel', { sessionId: id });
  await new Promise((r) => setImmediate(r));
  assert.equal(serve.called('session.interrupt').length, before);
  serve.routes['session.interrupt'] = () => ({ interrupted: true });
  release!();
  await waitFor(() => serve.called('session.interrupt').length > before);
  serve.turn(id, 'msg_late', [], 'interrupted');
  assert.deepEqual(await during, { stopReason: 'cancelled' });
  // an inbox that can't be emptied is noted; a turn that ended meanwhile is left as it ended
  serve.routes['session.prompt'] = () => ({ data: { id: 'msg_x' } });
  serve.routes['inbox.cancel'] = () => {
    serve.turn(id, 'msg_x');
    throw new Refuse(404);
  };
  let second = 0;
  serve.routes['session.interrupt'] = async () => {
    if (second++) await waitFor(() => !agent.sessions.get(id)?.run);
    return { interrupted: false };
  };
  const raced = agent.request('session/prompt', prompt(id));
  await waitFor(() => agent.sessions.get(id).run?.sent);
  agent.notify('session/cancel', { sessionId: id });
  assert.deepEqual(await raced, { stopReason: 'cancelled' });
  // closing: a run is stopped (a failing stop is noted), then the session is gone
  serve.routes['session.prompt'] = () => ({ data: { id: 'msg_c' } });
  const closing = agent.request('session/prompt', prompt(id));
  await waitFor(() => agent.sessions.get(id).run?.inputID === 'msg_c');
  serve.routes['inbox.cancel'] = () => null;
  serve.routes['session.interrupt'] = () => {
    throw new Refuse(500);
  };
  agent.notify('session/cancel', { sessionId: id });
  assert.deepEqual(await agent.request('session/close', { sessionId: id }), {});
  assert.deepEqual(await closing, { stopReason: 'cancelled' });
  assert.deepEqual(await agent.request('session/close', { sessionId: id }), {});
});

test('a server that exits, or whose events are lost, fails what waits and says it exited once', async (t) => {
  const { agent, serve, id } = await openedAgent(t);
  const exits: any[] = [];
  agent.on('exit', (e: unknown) => exits.push(e));
  const done = agent.request('session/prompt', prompt(id));
  await waitFor(() => serve.called('session.prompt').length);
  serve.children[0].emit('exit', 3, null);
  serve.children[0].emit('close');
  await assert.rejects(done, /opencode serve exited \(3\)/);
  agent.kill();
  assert.equal(exits.length, 1);
  const lost = await openedAgent(t, { sleep: async () => {} });
  const ends: any[] = [];
  lost.agent.on('exit', (e: any) => ends.push(e.error));
  const waiting = assert.rejects(lost.agent.request('session/prompt', prompt(lost.id)), /stopped sending events/);
  await waitFor(() => lost.serve.called('session.prompt').length);
  lost.serve.flapping = true;
  for (const stream of lost.serve.streams) stream.end();
  await waiting;
  assert.equal(ends.length, 1);
  // one ended by a signal says which
  const signalled = await openedAgent(t);
  const dying = assert.rejects(signalled.agent.request('session/prompt', prompt(signalled.id)), /exited \(SIGKILL\)/);
  await waitFor(() => signalled.serve.called('session.prompt').length);
  signalled.serve.children[0].emit('exit', null, 'SIGKILL');
  signalled.serve.children[0].emit('close');
  await dying;
  // a server given no spawn of its own is started through the process port
  const own = new OpencodeAgent({
    harness: 'opencode',
    command: '/bin/opencode',
    env: {},
    cwd: '/',
    onRequest: () => null,
    onNotification: () => null,
  });
  assert.equal(typeof own.server.spawnFn, 'function');
  // a failure that is no Error is still said
  const odd = await openedAgent(t, {
    sleep: async () => {
      throw 'plain words';
    },
  });
  odd.serve.routes['mcp.list'] = () => ({ data: [{ name: 'x', status: { status: 'pending' } }] });
  await assert.rejects(odd.agent.request('session/new', { cwd: '/p', mcpServers: [{ name: 'x', command: 'c' }] }), /plain words/);
  odd.serve.routes['mcp.list'] = () => null;
  odd.serve.routes['session.create'] = () => ({ data: { id: 'ses_n' } });
  await odd.agent.request('session/new', { cwd: '/p', mcpServers: [{ name: 'x', command: 'c' }] });
  await odd.agent.request('session/new', { cwd: '/p' });
  // a retry that names no reason, and a turn whose changes read as nothing
  const reported: any[] = [];
  odd.agent.on('providerError', (e: unknown) => reported.push(e));
  odd.serve.routes['session.diff'] = () => null;
  const quiet = odd.agent.request('session/prompt', prompt('ses_n'));
  await waitFor(() => odd.serve.called('session.prompt').length);
  odd.serve.emit({ type: 'session.retry.scheduled', data: { sessionID: 'ses_n', attempt: 1, at: 0 } });
  odd.serve.turn('ses_n', 'msg_1');
  assert.deepEqual(await quiet, { stopReason: 'end_turn' });
  assert.deepEqual(reported, [{ sessionId: 'ses_n', text: '' }]);
  // a run that ended while its second interrupt was on the way is left as it ended
  let n = 0;
  odd.serve.routes['session.interrupt'] = () => {
    if (n++) {
      const s = odd.agent.sessions.get('ses_n');
      s.run.resolve({ stopReason: 'cancelled' });
      s.run = null;
    }
    return { interrupted: false };
  };
  const raced = odd.agent.request('session/prompt', prompt('ses_n'));
  await waitFor(() => odd.agent.sessions.get('ses_n').run?.sent);
  odd.agent.notify('session/cancel', { sessionId: 'ses_n' });
  assert.deepEqual(await raced, { stopReason: 'cancelled' });
  // a session on a model the catalog no longer lists has no effort levels
  odd.agent.sessions.get('ses_n').selection = { model: { providerID: 'gone', id: 'old' } };
  await assert.rejects(
    odd.agent.request('session/set_config_option', { sessionId: 'ses_n', configId: 'effort', value: 'high' }),
    /no effort high/,
  );
  // a model with no effort levels offers none to set
  await odd.agent.request('session/set_config_option', { sessionId: 'ses_n', configId: 'model', value: 'other/big' });
  await assert.rejects(
    odd.agent.request('session/set_config_option', { sessionId: 'ses_n', configId: 'effort', value: 'high' }),
    /no effort high/,
  );
});

test('a command that only changes state ends its turn; one that starts work is waited for', async (t) => {
  const { agent, serve, id } = await openedAgent(t, { sleep: async () => {} });
  assert.deepEqual(await agent.request('session/prompt', prompt(id, '/init pause')), { stopReason: 'end_turn' });
  // the session is working: the turn waits for its execution
  serve.routes['session.active'] = () => ({ data: { [id]: {} } });
  const busy = agent.request('session/prompt', prompt(id, '/init'));
  await waitFor(() => serve.called('session.active').length === 2);
  serve.turn(id, 'msg_any');
  await busy;
  // a message it queued is its turn's, whatever the session says
  serve.routes['session.active'] = () => ({ data: {} });
  serve.routes['session.command'] = () => {
    serve.emit({ type: 'session.inbox.enqueued', data: { sessionID: id, inboxID: 'm', item: { type: 'user' } } });
    return new Promise((r) => setTimeout(() => r(null), 30));
  };
  const queued = agent.request('session/prompt', prompt(id, '/init'));
  await waitFor(() => agent.sessions.get(id).run?.sent);
  serve.turn(id, 'm');
  await queued;
  assert.equal(serve.called('session.active').length, 2);
  // and one that arrives while the session is asked about
  serve.routes['session.command'] = () => null;
  serve.routes['session.active'] = async () => {
    serve.emit({ type: 'session.inbox.enqueued', data: { sessionID: id, inboxID: 'n', item: { type: 'user' } } });
    const run = agent.sessions.get(id).run;
    await waitFor(() => run.queued);
    return { data: {} };
  };
  const late = agent.request('session/prompt', prompt(id, '/init'));
  await waitFor(() => agent.sessions.get(id).run?.queued);
  serve.turn(id, 'n');
  await late;
});

test('MCP servers a folder shutdown dropped are given again before the next message; signing in does nothing', async (t) => {
  const { agent, serve, id } = await openedAgent(t, {}, [{ name: 'sage_0123456789ab', command: '/sage' }]);
  const added = () => serve.called('mcp.add').length;
  serve.emit({ type: 'location.shutdown', data: {}, location: { directory: '/elsewhere' } } as any);
  serve.emit({ type: 'location.shutdown', data: {}, location: { directory: '/p' } } as any);
  await waitFor(() => agent.sessions.get(id).mcpLost);
  const done = agent.request('session/prompt', prompt(id));
  await waitFor(() => serve.called('session.prompt').length);
  assert.equal(added(), 2);
  serve.turn(id, 'msg_1');
  await done;
  serve.emit({ type: 'location.shutdown', data: {} });
  await waitFor(() => agent.sessions.get(id).mcpLost);
  assert.deepEqual(await agent.request('authenticate', { methodId: 'opencode-login' }), {});
  await assert.rejects(agent.request('authenticate', { methodId: 'other' }), { code: -32602 });
});
