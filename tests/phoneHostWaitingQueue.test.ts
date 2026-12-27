// The messages that wait for a machine the phone reaches itself (mobile/src/remote/hostWaiting.ts): sent once each time the machine is back, never by the change their own failure makes, and looked for while they wait.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHostWaiting, LOOK_MS } from '../mobile/src/remote/hostWaiting.ts';

type Path = 'up' | 'down' | 'unknown';

function rig() {
  const paths: Record<string, Path> = { m1: 'unknown', m2: 'unknown' };
  let items: { pairId: string; status: string }[] = [];
  const flushed: string[] = [];
  const looks: string[] = [];
  const waiting = createHostWaiting({
    machines: () => Object.keys(paths).map((machineId) => ({ machineId })),
    link: (id) => paths[id],
    items: () => items as never,
    flush: (id) => {
      flushed.push(id);
      // what a message that is sent and does not get through does: it changes twice, and every change is heard here
      waiting.changed();
      waiting.changed();
    },
    watch: (ms) => {
      looks.push(`every ${ms}`);
      return () => void looks.push('stop');
    },
  });
  return {
    paths,
    flushed,
    looks,
    waiting,
    set: (next: { pairId: string; status: string }[]) => {
      items = next;
      waiting.changed();
    },
    path: (id: string, to: Path) => {
      paths[id] = to;
      waiting.changed();
    },
  };
}

test('what waits for a machine goes once each time it is back, and a failure is not a return', () => {
  const r = rig();
  r.waiting.changed();
  assert.deepEqual(r.flushed, []);
  r.path('m1', 'up');
  assert.deepEqual(r.flushed, ['m1']);
  for (let i = 0; i < 5; i++) r.waiting.changed();
  assert.deepEqual(r.flushed, ['m1'], 'other changes while it is there send nothing');
  r.path('m1', 'down');
  assert.deepEqual(r.flushed, ['m1']);
  r.path('m1', 'up');
  assert.deepEqual(r.flushed, ['m1', 'm1']);
  r.path('m2', 'up');
  assert.deepEqual(r.flushed, ['m1', 'm1', 'm2'], 'one machine is not another');
});

test('a machine that is set up again is told as back; one that was removed is forgotten', () => {
  const r = rig();
  r.path('m1', 'up');
  delete r.paths.m1;
  r.waiting.changed();
  r.path('m1', 'up');
  assert.deepEqual(r.flushed, ['m1', 'm1']);
});

test('while a message waits its machine is looked for, and no longer once none does', () => {
  const r = rig();
  r.set([{ pairId: 'm1', status: 'sending' }]);
  assert.deepEqual(r.looks, [], 'one on its way waits for nobody');
  r.set([{ pairId: 'm1', status: 'queued' }]);
  r.waiting.changed();
  assert.deepEqual(r.looks, [`every ${LOOK_MS}`]);
  r.set([]);
  r.waiting.changed();
  assert.deepEqual(r.looks, [`every ${LOOK_MS}`, 'stop']);
  r.set([{ pairId: 'gone', status: 'queued' }]);
  assert.equal(r.looks.length, 2, 'a machine this phone does not have is not looked for');
  r.set([{ pairId: 'm2', status: 'queued' }]);
  r.waiting.rest();
  assert.deepEqual(r.looks.slice(2), [`every ${LOOK_MS}`, 'stop'], 'nor is anything after the person signed out');
});
