// The phone's "Moving…" lasts only while the message that carries a held agent move is in flight: a refused, waiting or cancelled send ends it (#6353).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';
import './support/phone/register.ts';

const hookPath = '../mobile/src/remote/useMovingSend';
const { movingOver, useMovingSend } = await import(hookPath);
type Item = { id: string; status: 'queued' | 'sending' | 'failed' };

test('a listed send is over when it is refused or waits for the computer', () => {
  assert.equal(movingOver({ status: 'sending' }, true, false), false);
  assert.equal(movingOver({ status: 'failed' }, false, false), true, 'refused');
  assert.equal(movingOver({ status: 'queued' }, false, false), false, 'a fresh send is queued for an instant');
  assert.equal(movingOver({ status: 'queued' }, true, false), true, 'sent, then waiting again');
  assert.equal(movingOver({ status: 'queued' }, false, true), true, 'the computer is away');
});

let begin: (id: string) => void = () => {};
const stableClear = () => void (cleared += 1);
const stableSettle = () => void (settled += 1);
let cleared = 0;
let settled = 0;
let marked = 0;
let switching = true;
async function mountWith(queued: Item[], away = false) {
  const host = document.createElement('div');
  const root = createRoot(host);
  const Probe = ({ q, a }: { q: Item[]; a: boolean }) => {
    begin = useMovingSend(q as never, a, {
      controls: { switching },
      markMoving: () => void (marked += 1),
      clearMoving: stableClear,
      settleMoving: stableSettle,
    });
    return null;
  };
  await act(async () => root.render(createElement(Probe, { q: queued, a: away })));
  return {
    set: (q: Item[], a = away) => act(async () => root.render(createElement(Probe, { q, a }))),
    unmount: () => act(async () => root.unmount()),
  };
}

test('a refused send clears the pill once', async () => {
  cleared = 0;
  const m = await mountWith([{ id: 's1', status: 'queued' }]);
  begin('s1');
  await m.set([{ id: 's1', status: 'sending' }]);
  assert.equal(cleared, 0);
  await m.set([{ id: 's1', status: 'failed' }]);
  assert.equal(cleared, 1);
  await m.set([
    { id: 's1', status: 'failed' },
    { id: 's2', status: 'queued' },
  ]);
  assert.equal(cleared, 1, 'followed once');
  await m.unmount();
});

test('a send queued while the computer is away clears the pill; a normal send does not until it is answered', async () => {
  cleared = 0;
  const away = await mountWith([{ id: 'a1', status: 'queued' }], true);
  begin('a1');
  await away.set([{ id: 'a1', status: 'queued' }], true);
  assert.equal(cleared, 1, 'Will send when your Mac is back');
  await away.unmount();

  cleared = 0;
  settled = 0;
  const live = await mountWith([{ id: 'b1', status: 'queued' }]);
  begin('b1');
  await live.set([{ id: 'b1', status: 'queued' }]);
  assert.equal(cleared, 0, 'queued for an instant before it is sending');
  await live.set([{ id: 'b1', status: 'sending' }]);
  await live.set([]);
  assert.deepEqual([cleared, settled], [0, 1], 'sent: read again, the mark ends with that read');
  await live.unmount();
});

test('a send cancelled after it was sending is read after; one never followed does nothing', async () => {
  cleared = 0;
  settled = 0;
  const m = await mountWith([]);
  await m.set([{ id: 'c1', status: 'failed' }]);
  assert.equal(cleared, 0, 'nothing followed');
  begin('c1');
  await m.set([{ id: 'c1', status: 'sending' }]);
  await m.set([]);
  assert.deepEqual([cleared, settled], [0, 1]);
  await m.unmount();
});

test('a followed send that is not in the outbox yet is waited for, not taken as gone', async () => {
  cleared = 0;
  settled = 0;
  const m = await mountWith([]);
  begin('y1');
  await m.set([{ id: 'other', status: 'sending' }]);
  assert.deepEqual([cleared, settled], [0, 0], 'not listed yet: nothing is said');
  await m.set([{ id: 'y1', status: 'sending' }]);
  await m.set([]);
  assert.deepEqual([cleared, settled], [0, 1], 'listed, then gone: read again');
  await m.unmount();
});

test('only a message sent while a move is held marks the pill and is followed', async () => {
  cleared = 0;
  marked = 0;
  switching = false;
  const m = await mountWith([]);
  begin('n1');
  await m.set([{ id: 'n1', status: 'failed' }]);
  assert.deepEqual([marked, cleared], [0, 0], 'no held move: nothing is said or followed');
  switching = true;
  await m.set([]);
  begin('n2');
  assert.equal(marked, 1);
  await m.set([{ id: 'n2', status: 'failed' }]);
  assert.equal(cleared, 1);
  await m.unmount();
});
