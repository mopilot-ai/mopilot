// A native harness that lists its background work (opencode's server): the controller keeps the count on the chat for a
// window that opens later, and Stop reaches the server with the task's kind and id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, selectSegment } from './support/controller/fixture.ts';

const KEY = 'acp:opencode:c1';

test('a chat whose harness lists background work keeps its count, and Stop reaches the server', async () => {
  const { c, chats, state, acpTaskReads, acpStops } = setup({
    acpTasks: () => ({ shells: [{ id: 'sh1', command: 'sleep 9' }], agents: [{ id: 'a1', title: 'Reviewer', depth: 1 }] }),
  });
  selectSegment(c, chats, 'c1', [['acp:opencode', KEY]]);
  state.get('c1'); // a live session, as main has one for a chat its window shows
  const tasks = await c.acpTasks(KEY);
  assert.deepEqual(tasks, { shells: [{ id: 'sh1', command: 'sleep 9' }], agents: [{ id: 'a1', title: 'Reviewer', depth: 1 }] });
  assert.deepEqual(acpTaskReads, [KEY]);
  assert.deepEqual(state.get('c1').backgroundWork, { source: { kind: 'acp', key: KEY }, shells: 1, agents: 1 });
  assert.equal(await c.acpStopTask(KEY, 'shell', 'sh1'), true);
  assert.deepEqual(acpStops, [[KEY, 'shell', 'sh1']]);
  // a work event from main (a turn ended with work still running) keeps the count the window polls from
  c.onAcpEvent({ key: KEY, kind: 'work', work: { source: { kind: 'acp', key: KEY }, shells: 2, agents: 1 } });
  assert.deepEqual(state.get('c1').backgroundWork, { source: { kind: 'acp', key: KEY }, shells: 2, agents: 1 });
  c.onAcpEvent({ key: KEY, kind: 'work', work: null });
  assert.equal(state.get('c1').backgroundWork, null);
  // an event from a segment the chat switched away from changes nothing
  c.onAcpEvent({ key: 'acp:opencode:old', kind: 'work', work: { source: { kind: 'acp', key: 'old' }, shells: 9, agents: 9 } });
  assert.equal(state.get('c1').backgroundWork, null);
  c.isCurrentSource = () => false;
  c.onAcpEvent({ key: KEY, kind: 'work', work: { source: { kind: 'acp', key: KEY }, shells: 7, agents: 7 } });
  assert.equal(state.get('c1').backgroundWork, null);
});

test('a harness with no list, a stale segment, and work that ended answer nothing or clear the count', async () => {
  const { c, chats, state, acpStops } = setup({ acpTasks: () => ({ shells: [], agents: [] }) });
  selectSegment(c, chats, 'c1', [['acp:opencode', KEY]]);
  state.get('c1');
  // a segment the chat switched away from does not take over its count
  assert.equal(await c.acpTasks('acp:opencode:old'), null);
  // zero work clears the count a window reads
  state.patch('c1', { backgroundWork: { source: { kind: 'acp', key: KEY }, shells: 1, agents: 0 } });
  assert.deepEqual(await c.acpTasks(KEY), { shells: [], agents: [] });
  assert.equal(state.get('c1').backgroundWork, null);
  // a server that refuses the stop answers false
  c.acp = { ...c.acp, stopBackgroundTask: async () => false };
  assert.equal(await c.acpStopTask(KEY, 'shell', 'gone'), false);
  c.acp = {
    ...c.acp,
    stopBackgroundTask: async () => {
      throw new Error('refused');
    },
  };
  assert.equal(await c.acpStopTask(KEY, 'shell', 'gone'), false);
  assert.deepEqual(acpStops, []);
  // a read that answered nothing at all, and a host with no task list
  c.acp = { ...c.acp, backgroundTasks: async () => null };
  assert.equal(await c.acpTasks(KEY), null);
  c.acp = null;
  assert.equal(await c.acpTasks(KEY), null);
  assert.equal(await c.acpStopTask(KEY, 'shell', 'sh1'), false);
});
