// opencode's native server work as background tasks: the running shell commands its API lists, and the child sessions
// (sub-agents) still running, with Stop removing a shell or interrupting a child.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { openedAgent } from './support/opencode-native-serve.ts';
import { selectSegment, setup } from './support/controller/fixture.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { redactor, DOTS } = require('../shared/secretRedact.cjs');

const listed = (shells: any[]) => ({ location: { directory: '/p' }, data: shells });

test('the server’s running shells and its running child sessions are the chat’s background work', async (t) => {
  const { agent, serve, id } = await openedAgent(t);
  serve.routes['shell.list'] = (c: any) => {
    assert.equal(c.query.get('location[directory]'), '/p');
    return listed([
      { id: 'sh1', command: 'npm test' },
      { id: 'sh2', command: 'npm run build' },
    ]);
  };
  serve.emit(
    { type: 'session.created', data: { sessionID: 'child1', parentID: id, title: 'Reviewer' } },
    { type: 'session.execution.started', data: { sessionID: 'child1' } },
  );
  assert.deepEqual(await agent.backgroundTasks(), {
    shells: [
      { id: 'sh1', command: 'npm test' },
      { id: 'sh2', command: 'npm run build' },
    ],
    agents: [{ id: 'child1', title: 'Reviewer', depth: 1 }],
  });
  // a finished child is no longer background work
  serve.emit({ type: 'session.execution.succeeded', data: { sessionID: 'child1' } });
  assert.deepEqual((await agent.backgroundTasks()).agents, []);
});

test("a saved secret in a running shell's command or a sub-agent's title reaches the window as its name and dots", async (t) => {
  const { agent, serve, id } = await openedAgent(t);
  const value = 'sk-proj-Back1Ground2Value3';
  redactor.add('TASK_KEY', value);
  serve.routes['shell.list'] = () => listed([{ id: 'sh1', command: `API=${value} npm run dev` }]);
  serve.emit(
    { type: 'session.created', data: { sessionID: 'child1', parentID: id, title: `Try ${value}` } },
    { type: 'session.execution.started', data: { sessionID: 'child1' } },
  );
  const { c, chats } = setup({ acpTasks: () => agent.backgroundTasks() });
  const key = 'acp:opencode:c1';
  selectSegment(c, chats, 'c1', [['acp:opencode', key]]);
  c.state.get('c1');
  // what session:acpTasks answers a window
  assert.deepEqual(await c.acpTasks(key), {
    shells: [{ id: 'sh1', command: `API=TASK_KEY ${DOTS} npm run dev` }],
    agents: [{ id: 'child1', title: `Try TASK_KEY ${DOTS}`, depth: 1 }],
  });
});

test('an answer without the wrapper, an entry without an id and a child without a title still read safely', async (t) => {
  const { agent, serve, id } = await openedAgent(t);
  // a bare array, a null answer (nothing running), and an entry the server gave no id for: the entry is skipped
  serve.routes['shell.list'] = () => [{ id: 'sh1' }, { command: 'no id' }];
  assert.deepEqual((await agent.backgroundTasks()).shells, [{ id: 'sh1', command: '' }]);
  serve.routes['shell.list'] = () => null;
  assert.deepEqual((await agent.backgroundTasks()).shells, []);
  // a child renamed after its start takes the new title; one never named reads as null
  serve.emit(
    { type: 'session.created', data: { sessionID: 'child1', parentID: id } },
    { type: 'session.created', data: { sessionID: 'child2', parentID: id } },
    { type: 'session.renamed', data: { sessionID: 'child1', title: 'Worker' } },
  );
  await waitFor(async () => (await agent.backgroundTasks()).agents.some((a: any) => a.title === 'Worker'));
  assert.deepEqual(
    (await agent.backgroundTasks()).agents.sort((a: any, b: any) => a.id.localeCompare(b.id)),
    [
      { id: 'child1', title: 'Worker', depth: 1 },
      { id: 'child2', title: null, depth: 1 },
    ],
  );
});

test('a shell not listed this time is still stopped at the chat’s folder', async (t) => {
  const { agent, serve } = await openedAgent(t);
  serve.routes['shell.remove'] = () => null;
  assert.equal(await agent.stopBackgroundTask('shell', 'gone'), true);
  assert.equal(serve.called('shell.remove')[0].query.get('location[directory]'), '/p');
});

test('a shell is stopped by removing it from the server, a child by interrupting its session', async (t) => {
  const { agent, serve, id } = await openedAgent(t);
  serve.routes['shell.list'] = () => listed([{ id: 'sh1', command: 'sleep 99' }]);
  serve.routes['shell.remove'] = () => null;
  await agent.backgroundTasks();
  assert.equal(await agent.stopBackgroundTask('shell', 'sh1'), true);
  const removed = serve.called('shell.remove')[0];
  assert.equal(removed.params.id, 'sh1');
  assert.equal(removed.query.get('location[directory]'), '/p');
  // a child session is interrupted, with no resume of queued work
  serve.emit(
    { type: 'session.created', data: { sessionID: 'child1', parentID: id, title: 'Worker' } },
    { type: 'session.execution.started', data: { sessionID: 'child1' } },
  );
  await waitFor(async () => (await agent.backgroundTasks()).agents.length === 1);
  assert.equal(await agent.stopBackgroundTask('agent', 'child1'), true);
  const interrupted = serve.called('session.interrupt').at(-1)!;
  assert.equal(interrupted.params.sessionID, 'child1');
  assert.equal(interrupted.query.get('resume'), 'false');
  assert.equal(interrupted.query.get('location[directory]'), '/p');
  // anything else is not the server's to stop
  assert.equal(await agent.stopBackgroundTask('agent', 'gone'), false);
  assert.equal(await agent.stopBackgroundTask('workflow', 'x'), false);
});
