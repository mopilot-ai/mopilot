// The phone runtime's handling of the computer's `pair.resync` notice: one request decides whether the notice is still true; a link or a computer that went away meanwhile comes back by itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const resync = (pair = 'p_first') => rig.push({ kind: 'event', ev: 'pair.resync', patch: { reason: 'gap' } }, pair);
const hellos = () => rig.sent('p_first').filter((m: any) => m.method === 'machine.hello').length;
const SILENT_LINE = /stopped accepting messages.*Restart MoPilot.*pair it again/;

test('a resync notice from a computer that still answers is stale: nothing changes', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const generation = runtime.snapshot().generation;
  const before = hellos();
  const heard: string[] = [];
  runtime.onEvent((e: any) => heard.push(e.ev));
  resync();
  await time.advance(100);
  assert.equal(rig.sent().at(-1).method, 'machine.hello', 'one cheap request decided it');
  assert.equal(hellos(), before + 1);
  rig.answer({ app: 'x' });
  await time.advance(20000, 1000);
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().error, null);
  assert.equal(runtime.snapshot().generation, generation);
  assert.equal(hellos(), before + 1, 'asked once');
  assert.deepEqual(heard, ['pair.resync'], 'listeners still hear the notice');
  runtime.disconnect();
});

test('a resync notice from a computer that stays silent says what to do, and keeps the pair so it can be removed', async (t) => {
  rig.reset();
  rig.state.distinctIds = true;
  const time = rig.timers(t);
  const runtime = await rig.online();
  const before = hellos();
  resync();
  await time.advance(7000);
  assert.equal(runtime.snapshot().phase, 'online', 'the first 8 seconds are only waiting');
  await time.advance(2000);
  assert.equal(hellos(), before + 2, 'asked a second time before giving up');
  await time.advance(8000);
  assert.equal(runtime.snapshot().phase, 'error');
  assert.match(runtime.snapshot().error!, SILENT_LINE);
  assert.deepEqual(
    runtime.snapshot().pairs.map((p: any) => p.pairId),
    ['p_first', 'p_second'],
  );
  runtime.disconnect();
});

test('a notice checked while the computer goes away blames nothing and the phone is online again when it returns', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  resync();
  await time.advance(100);
  rig.presence('p_first', 'sleeping');
  await time.advance(10000, 500);
  assert.equal(runtime.snapshot().phase, 'offline', 'a computer that sleeps is shown at once');
  assert.doesNotMatch(runtime.snapshot().error ?? '', SILENT_LINE);
  rig.presence('p_first', 'online');
  await time.advance(1000);
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  runtime.disconnect();
});

test('after the silent computer ended the connection, tapping the computer again works', async (t) => {
  rig.reset();
  rig.state.distinctIds = true;
  const time = rig.timers(t);
  const runtime = await rig.online();
  resync();
  await time.advance(17000, 500);
  assert.equal(runtime.snapshot().phase, 'error');
  const again = runtime.connect('p_first');
  await time.advance(3000);
  await again;
  assert.equal(runtime.snapshot().phase, 'online', 'tapping the computer again works');
  assert.equal(runtime.snapshot().error, null);
  runtime.disconnect();
});
