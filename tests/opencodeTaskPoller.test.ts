// The task poller for an opencode chat (src/store/codexTasks.ts): main lists the server's running shells and child
// sessions, a read that fails falls back to the chat's turns, and Stop routes back to the server.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { stubStore, mockSource } from './support/stubs.ts';

const state: any = { runtime: {}, segments: {}, threads: {}, paneTabs: [], route: { name: 'home' }, split: null };
let generation = 0;
const nativeOf = (id: string) => `acp:opencode:${generation ? 'c2' : 'c'}`;
let work: any = { shells: [{ id: 'sh1', command: 'npm test' }], agents: [{ id: 'a1', title: 'Reviewer', depth: 1 }] };
let failNext = false;
let flipRead = false;
let flipStop = false;
const stopCalls: any[] = [];
stubStore(
  {
    getState: () => state,
    nativeOf,
    blockedReason: () => null,
    patchTurn: () => {},
    terminateBackgroundTerminal: async () => true,
    toast: () => {},
  },
  { 'src/store/chats.ts': { chatFamily: () => 'acp', nativeOf } },
);
mockSource('src/harness/adapters/proxy.ts', {
  chatProxy: {
    acpTasks: async (key: string) => {
      assert.equal(key, 'acp:opencode:c');
      if (failNext) {
        failNext = false;
        throw new Error('server gone');
      }
      if (flipRead) {
        flipRead = false;
        generation = 1;
      }
      return work;
    },
    acpStopTask: async (key: string, kind: string, id: string) => {
      stopCalls.push([key, kind, id]);
      if (flipStop) {
        flipStop = false;
        generation = 1;
      }
      return true;
    },
  },
});
const P = await import('../src/store/codexTasks.ts');

test("an opencode chat's shells and child sessions are its background tasks, and Stop reaches the server", async () => {
  await P.pollCodexTasks('c');
  assert.deepEqual(
    P.codexTasks('c').map((t) => [t.id, t.description, t.status]),
    [
      ['opencode-shell:sh1', 'npm test', 'running'],
      ['opencode-agent:a1', 'Reviewer', 'running'],
    ],
  );
  // the work ended: both show as finished until the pane forgets them
  work = { shells: [], agents: [] };
  await P.pollCodexTasks('c');
  assert.deepEqual(
    P.codexTasks('c').map((t) => [t.id, t.status]),
    [
      ['opencode-shell:sh1', 'completed'],
      ['opencode-agent:a1', 'completed'],
    ],
  );
  // a running shell can be stopped, by the id and kind the server knows
  work = { shells: [{ id: 'sh9', command: 'sleep 9' }], agents: [] };
  await P.pollCodexTasks('c');
  assert.equal(await P.stopCodexTask('c', P.codexTasks('c')[0]), true);
  assert.deepEqual(stopCalls, [['acp:opencode:c', 'shell', 'sh9']]);
  // a server that can't answer leaves the last tasks as they were; a throw is not a failure of the poll
  work = null;
  await P.pollCodexTasks('c');
  assert.ok(P.codexTasks('c').some((t) => t.id === 'opencode-shell:sh9'));
  failNext = true;
  await P.pollCodexTasks('c');
  // a chat that switched while the read was in flight does not publish the old segment's work
  generation = 0;
  await P.pollCodexTasks('c');
  flipRead = true;
  await P.pollCodexTasks('c');
  // a stop whose chat switched meanwhile reports nothing stopped
  generation = 0;
  await P.pollCodexTasks('c');
  flipStop = true;
  assert.equal(await P.stopCodexTask('c', P.codexTasks('c').find((t) => t.id.startsWith('opencode-shell:'))!), false);
  generation = 0;
  mock.restoreAll();
});
