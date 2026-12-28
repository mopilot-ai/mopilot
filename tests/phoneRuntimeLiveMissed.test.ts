// The computer's `live.missed` notice (events skipped while it thought this phone away) makes the screens read again in place: the phone stays online, the generation stays, and listeners still hear it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const missed = (pair = 'p_first') => rig.push({ kind: 'event', ev: 'live.missed', patch: { reason: 'late-presence' } }, pair);
const relinks = (runtime: any) => runtime.snapshot().relinks ?? 0;

test('live.missed on the chosen computer reads the screens again without leaving online, and listeners still hear it', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  await time.advance(4000);
  const generation = runtime.snapshot().generation;
  const before = relinks(runtime);
  const heard: string[] = [];
  runtime.onEvent((e: any) => heard.push(e.ev));
  const sockets = rig.state.sockets;
  missed();
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().error, null);
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  assert.equal(runtime.snapshot().generation, generation, 'no new connection: the screens read again in place');
  assert.equal(relinks(runtime), before + 1);
  assert.equal(rig.state.sockets, sockets, 'no socket was opened');
  assert.deepEqual(heard, ['live.missed']);
  runtime.disconnect();
});

test('a notice just after the computer arrived is covered by the reading that began with it; a second one within 3 seconds adds nothing', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const before = relinks(runtime);
  missed();
  assert.equal(relinks(runtime), before, 'the arrival already reads everything again');
  await time.advance(3500);
  missed();
  assert.equal(relinks(runtime), before + 1);
  await time.advance(1000);
  missed();
  assert.equal(relinks(runtime), before + 1, 'covered by the reading a second ago');
  await time.advance(2500);
  missed();
  assert.equal(relinks(runtime), before + 2, 'an old reading covers nothing');
  runtime.disconnect();
});

test('a notice on a fresh socket is not covered by a reading begun on the old one', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  await time.advance(4000);
  rig.close();
  await time.advance(2500);
  assert.equal(runtime.snapshot().phase, 'online');
  const before = relinks(runtime);
  assert.ok(before >= 1, 'the computer was met again on the fresh socket');
  missed();
  assert.equal(relinks(runtime), before, 'the reading that began with the new socket covers it');
  rig.close();
  await time.advance(2500);
  const second = relinks(runtime);
  await time.advance(4000);
  missed();
  assert.equal(relinks(runtime), second + 1);
  runtime.disconnect();
});

test('a notice before the computer has been reached is read as a reason to read again', async () => {
  rig.reset();
  rig.state.dial = 'hang';
  const runtime = await rig.ready();
  const connecting = runtime.connect('p_first').catch(() => undefined);
  await rig.settle();
  const before = relinks(runtime);
  missed();
  assert.equal(relinks(runtime), before + 1);
  runtime.disconnect();
  await connecting;
});

test('a notice for a computer that is not the chosen one is ignored', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  await time.advance(4000);
  const before = relinks(runtime);
  const heard: string[] = [];
  runtime.onEvent((e: any) => heard.push(e.ev));
  missed('p_second');
  assert.equal(relinks(runtime), before);
  assert.deepEqual(heard, []);
  const first = rig.session('p_first');
  runtime.disconnect();
  const after = runtime.snapshot();
  first.options.onMessage({ kind: 'event', ev: 'live.missed', patch: {} });
  await time.advance(200);
  assert.equal(relinks(runtime), after.relinks ?? 0, 'no computer is chosen: nothing reads again');
  assert.equal(runtime.snapshot().generation, after.generation);
  assert.equal(runtime.snapshot().phase, after.phase);
  assert.deepEqual(heard, []);
});

test('a hole in what the computer sent reads the screens again, whichever version of MoPilot it runs; one of another computer does not', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  await time.advance(4000);
  const before = relinks(runtime);
  rig.session('p_second').options.onHole();
  assert.equal(relinks(runtime), before);
  rig.session('p_first').options.onHole();
  assert.deepEqual([relinks(runtime), runtime.snapshot().phase], [before + 1, 'online']);
  runtime.disconnect();
});

test('a hole found while another reading covers it is read once more when that is over, for all of them together; a skipped notice is not', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  await time.advance(4000);
  const before = relinks(runtime);
  const hole = () => rig.session('p_first').options.onHole();
  hole();
  assert.equal(relinks(runtime), before + 1);
  await time.advance(1000);
  missed();
  await time.advance(3000);
  assert.equal(relinks(runtime), before + 1, 'what the computer skipped is in the answers');
  hole();
  await time.advance(2000);
  hole();
  hole();
  await time.advance(900);
  assert.equal(relinks(runtime), before + 2, 'the answers may still be on their way');
  await time.advance(200);
  assert.equal(relinks(runtime), before + 3, 'what was lost after them is read too');
  await time.advance(5000);
  assert.equal(relinks(runtime), before + 3);
  runtime.disconnect();
});

test('a reading that is owed is called off by the next one, by another computer and by one that left', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  await time.advance(4000);
  const hole = () => rig.session('p_first').options.onHole();
  const owe = async () => {
    hole();
    await time.advance(1000);
    hole();
  };
  await owe();
  rig.close();
  await time.advance(2500);
  const met = relinks(runtime);
  await time.advance(4000);
  assert.equal(relinks(runtime), met, 'the return read everything');
  await owe();
  rig.presence('p_first', 'gone');
  const left = relinks(runtime);
  await time.advance(4000);
  assert.equal(relinks(runtime), left, 'nobody is there to be asked');
  rig.listing({ p_first: 'online', p_second: 'online' });
  rig.close();
  await time.advance(6000);
  await owe();
  await runtime.connect('p_second');
  const other = relinks(runtime);
  await time.advance(4000);
  assert.equal(relinks(runtime), other, 'the other computer lost nothing');
  runtime.disconnect();
});
