// The chat composer's props are held still while the chat screen draws for something else (#4986), and what they do is never out of date: each handler reads what the screen holds when it is called, so a plan that arrived, a send or a stop the screen changed since the composer last drew is the one used.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const hookPath = '../mobile/src/components/useThreadComposer';
const { useThreadComposer } = await import(hookPath);

type Over = Record<string, unknown>;
const inputs = (calls: string[], tag: string, over: Over = {}) => ({
  send: (skills: string[]) => (calls.push(`${tag}:send:${skills.join(',')}`), true),
  cards: {
    feedback: undefined as string | undefined,
    refusingFirst: (send: () => void) => () => (calls.push(`${tag}:refuse`), send()),
  },
  files: {
    items: [] as unknown[],
    retry: (key: number) => calls.push(`${tag}:retry:${key}`),
    remove: (key: number) => calls.push(`${tag}:remove:${key}`),
  },
  settings: { controls: { model: 'm' } },
  picking: null as unknown,
  running: false,
  busy: false,
  stopping: { stopping: false, stop: () => calls.push(`${tag}:stop`) },
  openModel: () => calls.push(`${tag}:model`),
  openPermission: () => calls.push(`${tag}:permission`),
  openAdd: (box: unknown) => calls.push(`${tag}:add:${JSON.stringify(box)}`),
  ...over,
});

/** Draws the hook with new inputs each time, as the chat screen does, and hands back what it returned on each draw. */
async function draws(rounds: ((calls: string[]) => ReturnType<typeof inputs>)[], calls: string[]) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const seen: any[] = [];
  let index = 0;
  const Probe = () => {
    // the last draw of the round (React may draw twice)
    seen[index] = useThreadComposer(rounds[index](calls) as any);
    return null;
  };
  await act(async () => root.render(createElement(Probe)));
  for (index = 1; index < rounds.length; index += 1) await act(async () => root.render(createElement(Probe)));
  await act(async () => root.unmount());
  host.remove();
  return seen;
}

test('A: a redraw with new handler functions and the same data returns the same props, and each handler calls the newest function', async () => {
  const calls: string[] = [];
  const picking = {};
  const items: unknown[] = [];
  const controls = { model: 'm' };
  const [first, second] = await draws(
    [
      (c) => inputs(c, 'old', { picking, settings: { controls }, files: { ...inputs(c, 'old').files, items } }),
      (c) => inputs(c, 'new', { picking, files: { ...inputs(c, 'new').files, items }, settings: { controls } }),
    ],
    calls,
  );
  for (const key of Object.keys(first)) assert.equal(second[key], first[key], `${key} is the same`);
  second.send(['skill']);
  second.guard(() => calls.push('sent'))();
  second.stop();
  second.retry(1);
  second.remove(2);
  second.pills.props.openModel();
  second.pills.props.openPermission();
  second.onAttach({ x: 8 });
  assert.deepEqual(calls.slice(calls.indexOf('new:send:skill')), [
    'new:send:skill',
    'new:refuse',
    'sent',
    'new:stop',
    'new:retry:1',
    'new:remove:2',
    'new:model',
    'new:permission',
    'new:add:{"x":8}',
  ]);
});

test('B: other controls make other pills and other files another strip; without a camera or a library there is no +; a plan asked about changes the field', async () => {
  const calls: string[] = [];
  const picking = {};
  const items: unknown[] = [];
  const controls = { model: 'm' };
  const same = (x: string[], tag: string) => ({ picking, settings: { controls }, files: { ...inputs(x, tag).files, items } });
  const [a, more, other, d] = await draws(
    [
      (x) => inputs(x, 'a', same(x, 'a')),
      (x) => inputs(x, 'b', { ...same(x, 'b'), files: { ...inputs(x, 'b').files, items: [{ key: 1 }] } }),
      (x) => inputs(x, 'c', { ...same(x, 'c'), settings: { controls: { model: 'other' } } }),
      (x) => inputs(x, 'd', { cards: { ...inputs(x, 'd').cards, feedback: 'plan' }, running: true, busy: true }),
    ],
    calls,
  );
  assert.notEqual(more.items, a.items);
  assert.equal(more.pills, a.pills, 'a file changes nothing about the pills');
  assert.notEqual(other.pills, a.pills);
  assert.equal(other.items, a.items);
  assert.deepEqual([a.placeholder, a.label, a.focusKey, a.autoFocus], ['Message', 'Message this chat', 'message', false]);
  assert.equal(d.focusKey, 'plan');
  assert.equal(d.autoFocus, true);
  assert.equal(d.placeholder, d.label, 'a card that waits for words says what for, to both');
  assert.notEqual(d.placeholder, a.placeholder);
  assert.equal(d.running && d.stopDisabled && d.busy, true);
  assert.equal(d.onAttach, undefined, 'nothing to add from');
  const [moving] = await draws([(x) => inputs(x, 'z', { switchPending: true })], calls);
  assert.equal(moving.busy, true, 'nothing is sent while the chat moves to another agent');
});
