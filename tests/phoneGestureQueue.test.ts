// What waits for the reader to rest runs once they do, and a request that is forgotten is told so, so that whoever waits for it can ask again (list-pages 3.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';
const queuePath = '../mobile/src/remote/useGestureQueue';
const { useGestureQueue } = await import(queuePath);

async function queue() {
  const out: { q: ReturnType<typeof useGestureQueue> } = { q: null as never };
  const Probe = () => ((out.q = useGestureQueue()), null);
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Probe)));
  return { q: out.q, done: () => act(async () => root.unmount()) };
}

test('a request runs at once while no finger is down, and in order once it lifts', async () => {
  const t = await queue();
  const ran: string[] = [];
  t.q.after(() => ran.push('now'));
  t.q.hold();
  t.q.after(() => ran.push('first'));
  t.q.after(
    () => ran.push('second'),
    () => ran.push('cancelled'),
  );
  assert.deepEqual(ran, ['now']);
  t.q.rest();
  assert.deepEqual(ran, ['now', 'first', 'second']);
  await t.done();
});

test('clearing forgets what waited and tells the ones that asked to know', async () => {
  const t = await queue();
  const ran: string[] = [];
  t.q.hold();
  t.q.after(() => ran.push('applied'));
  t.q.after(
    () => ran.push('applied too'),
    () => ran.push('cancelled'),
  );
  t.q.clear();
  t.q.rest();
  assert.deepEqual(ran, ['cancelled']);
  await t.done();
});
