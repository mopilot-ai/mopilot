// An opencode chat's background tasks (src/harness/opencodeTasks.ts): its server's running shells and child sessions,
// a task gone from a read of the list has ended, the ones the user stopped settle as stopped, Finished keeps the newest.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const O = await import('../src/harness/opencodeTasks.ts');

const shell = (id: string) => ({ id, command: `run ${id}` });
const agent = (id: string) => ({ id, title: `Agent ${id}`, depth: 1 });
const input = (over: any = {}) => ({
  shells: [],
  agents: [],
  prev: [],
  stopped: new Set<string>(),
  now: 1000,
  ...over,
});

test('running shells and child sessions are tasks, with stable start times across polls', () => {
  const first = O.buildOpencodeTasks(input({ shells: [shell('sh1')], agents: [agent('a1')], now: 1000 }));
  assert.deepEqual(
    first.tasks.map((t: any) => [t.id, t.type, t.description, t.status, t.stoppable]),
    [
      ['opencode-shell:sh1', 'local_bash', 'run sh1', 'running', true],
      ['opencode-agent:a1', 'local_agent', 'Agent a1', 'running', true],
    ],
  );
  const second = O.buildOpencodeTasks(input({ shells: [shell('sh1')], agents: [agent('a1')], prev: first.tasks, now: 5000 }));
  assert.deepEqual(
    second.tasks.map((t: any) => t.startedAt),
    [1000, 1000],
    'a still-running task keeps its start',
  );
  assert.deepEqual(second.settled, []);
});

test('a task gone from a read of the list has ended; one the user stopped says so', () => {
  const prev = O.buildOpencodeTasks(input({ shells: [shell('sh1')], agents: [agent('a1')], now: 1000 })).tasks;
  const ended = O.buildOpencodeTasks(input({ prev, now: 3000 }));
  assert.deepEqual(
    ended.tasks.map((t: any) => [t.id, t.status, t.completedAt, t.stoppable]),
    [
      ['opencode-shell:sh1', 'completed', 3000, false],
      ['opencode-agent:a1', 'completed', 3000, false],
    ],
  );
  assert.deepEqual(
    ended.settled.map((t: any) => t.id),
    ['opencode-shell:sh1', 'opencode-agent:a1'],
  );
  const stopped = O.buildOpencodeTasks(input({ prev, stopped: new Set(['opencode-shell:sh1']), now: 3000 }));
  assert.equal(stopped.tasks.find((t: any) => t.id === 'opencode-shell:sh1')!.status, 'stopped');
  assert.equal(stopped.tasks.find((t: any) => t.id === 'opencode-agent:a1')!.status, 'completed');
});

test('a shell with no command and a child with no title still get a description; a finished task with no time sorts last', () => {
  const first = O.buildOpencodeTasks(input({ shells: [{ id: 's', command: '' }], agents: [{ id: 'a', title: null, depth: 1 }] }));
  assert.deepEqual(
    first.tasks.map((t: any) => t.description),
    ['Background command', 'Sub-agent'],
  );
  // a finished task a read left without a time (an older record) sorts after timed ones
  const prev = [...first.tasks, { ...first.tasks[0], id: 'opencode-shell:old', status: 'completed', completedAt: null }];
  const next = O.buildOpencodeTasks(input({ prev, now: 5000 }));
  assert.equal(next.tasks.at(-1)!.id, 'opencode-shell:old');
});

test('finished tasks stay listed newest first, without a start-time note on the next poll', () => {
  const prev = O.buildOpencodeTasks(input({ shells: [shell('sh1'), shell('sh2')], now: 1000 })).tasks;
  const settled = O.buildOpencodeTasks(input({ prev, now: 3000 })).tasks;
  const again = O.buildOpencodeTasks(input({ prev: settled, now: 9000 }));
  assert.deepEqual(again.tasks, settled, 'a finished task is not settled twice');
  assert.deepEqual(again.settled, []);
  // ids route back to the server's own id and kind
  assert.deepEqual(O.opencodeTaskId({ id: 'opencode-shell:sh1' }), { kind: 'shell', id: 'sh1' });
  assert.deepEqual(O.opencodeTaskId({ id: 'opencode-agent:a1' }), { kind: 'agent', id: 'a1' });
  assert.equal(O.opencodeTaskId({ id: 'codex-agent:x' }), null);
  assert.equal(O.opencodeTaskId({} as any), null, 'an old task shape with no id');
});
