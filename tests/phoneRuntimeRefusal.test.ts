// The phone runtime when the relay turns it away: a full relay or an account at its device limit shows why, keeps the reason through the tries that follow and waits the refusal's time between them; an account switched off stops trying and says so.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RemoteCryptoError } from '../shared/remote/crypto.mjs';
import { RelayRefused } from '../shared/remote/relayRefusal.mjs';
import { PAIR_LOST_LINE } from '../mobile/src/pairLost.ts';
import { errorLine, refusalIn } from '../mobile/src/relayRefused.ts';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;
/** What a person sees of the refusal: the phase, the reason, and whether the phone is still trying. */
const shown = (runtime: any) => {
  const s = runtime.snapshot();
  return [s.phase, s.refusal ?? null, s.error ?? null, !!s.reconnect];
};
/** Runs the clock forward until the next dial starts, and says how long that took (to within `step`). */
async function untilNextDial(time: ReturnType<typeof rig.timers>, limit: number, step = 500) {
  const dials = S.sockets;
  let waited = 0;
  while (S.sockets === dials && waited < limit) {
    await time.advance(step, step);
    waited += step;
  }
  return waited;
}

test('a tap the relay refuses as full shows why, and the phone asks again by itself after 7.5 to 15 s, then twice as long, keeping the reason', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  S.dial = 'refuse';
  const runtime = rig.create();
  await runtime.start();
  await assert.rejects(runtime.connect('p_first'), /at capacity/);
  assert.deepEqual(shown(runtime), ['offline', 'capacity', null, true]);
  assert.equal(runtime.snapshot().reconnect?.pairId, 'p_first');
  assert.equal(S.sockets, 1);
  const first = await untilNextDial(time, 20_000);
  assert.ok(first >= 7500 && first <= 15_000, `the first refusal waits 7.5 to 15 s, not the second of a lost socket (${first} ms)`);
  assert.equal(S.sockets, 2);
  assert.deepEqual(shown(runtime), ['offline', 'capacity', null, true], 'the reason stays through the tries');
  const second = await untilNextDial(time, 40_000);
  assert.ok(second >= 15_000 && second <= 30_000, `and the wait doubles (${second} ms)`);
  assert.equal(S.sockets, 3);
  // the relay has room again and the computer is simply away: the reason goes
  S.dial = 'open';
  rig.listing({ p_first: 'sleeping' });
  await untilNextDial(time, 70_000);
  assert.equal(S.sockets, 4);
  assert.deepEqual(shown(runtime).slice(0, 3), ['offline', null, null]);
  runtime.disconnect();
  assert.equal(runtime.snapshot().refusal ?? null, null);
});

test('nothing speeds up the wait a refusal asks for: not a return to the app, not a change of network', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  S.dial = 'refuse';
  const runtime = rig.create();
  await runtime.start();
  await assert.rejects(runtime.connect('p_first'), /at capacity/);
  await time.advance(2000);
  rig.foreground(2000);
  rig.network('cellular');
  await time.advance(3000);
  assert.equal(S.sockets, 1, 'a phone the relay turned away does not come back at once');
  assert.equal(runtime.snapshot().refusal, 'capacity');
  runtime.disconnect();
});

test('a live socket the relay closes with a refusal says which, and an ordinary close does not', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  // the relay lists the computer, which is away: the phone waits for it on the open socket
  rig.listing({ p_first: 'sleeping' });
  const runtime = rig.create();
  await runtime.start();
  await assert.rejects(runtime.connect('p_first'), /offline/);
  rig.close(4429);
  assert.deepEqual(shown(runtime), ['offline', 'account_limit', null, true]);
  assert.equal(runtime.snapshot().reconnect?.pairId, 'p_first', 'the next try learns whether the relay still refuses');
  const waited = await untilNextDial(time, 20_000);
  assert.ok(waited >= 7500 && waited <= 15_000, `${waited} ms`);
  assert.equal(S.sockets, 2);
  assert.equal(runtime.snapshot().refusal ?? null, null, 'the relay took the phone again');
  rig.close(1006);
  assert.equal(runtime.snapshot().refusal ?? null, null);
  assert.equal(runtime.snapshot().error ?? null, null);
  runtime.disconnect();
});

test('an account switched off: the relay says so, the phone says so and stops trying until the person comes back', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  rig.listing({ p_first: 'sleeping' });
  const runtime = rig.create();
  await runtime.start();
  await assert.rejects(runtime.connect('p_first'), /offline/);
  rig.close(4423);
  assert.deepEqual(shown(runtime).slice(0, 3), ['offline', 'disabled', null]);
  await time.advance(600_000, 5000);
  assert.equal(S.sockets, 1, 'nothing dials again');
  assert.equal(runtime.snapshot().refusal, 'disabled');
  // a tap says the same at once, asks the relay again as the person is back, and is refused the same way
  let asked = 0;
  S.relayOver = { connect: () => (asked++, Promise.reject(new RelayRefused('disabled'))) };
  await assert.rejects(runtime.connect('p_first'), /turned off for this account/);
  await time.advance(2000);
  assert.equal(asked, 1);
  assert.deepEqual(shown(runtime).slice(0, 3), ['offline', 'disabled', null]);
  await time.advance(600_000, 5000);
  assert.equal(asked, 1, 'and stops again');
  // the relay now lets the phone in
  S.relayOver = {};
  rig.foreground(600_000);
  await time.advance(2000);
  assert.equal(S.sockets, 2);
  assert.equal(runtime.snapshot().refusal ?? null, null);
  runtime.disconnect();
});

test('an account the account service refuses for the relay stops the same way', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  S.authOver = { relayToken: () => Promise.reject(new RelayRefused('disabled')), relayExpiresAt: () => 0 };
  const runtime = rig.create();
  await runtime.start();
  await assert.rejects(runtime.connect('p_first'), /turned off for this account/);
  assert.deepEqual(shown(runtime).slice(0, 3), ['offline', 'disabled', null]);
  await time.advance(600_000, 5000);
  assert.equal(S.sockets, 0, 'no socket was opened and none is tried');
  runtime.disconnect();
});

test('the line a failed connection shows keeps its own words, and says what to do for a computer too far ahead', () => {
  assert.equal(errorLine(new RemoteCryptoError('lost', 'counter too far ahead')), PAIR_LOST_LINE);
  assert.equal(errorLine(new RemoteCryptoError('replay', 'replayed frame')), 'replayed frame');
  assert.equal(errorLine(new Error('Relay inbox overflow')), 'Relay inbox overflow');
  assert.equal(errorLine('not an error'), 'Operation failed');
  assert.equal(refusalIn(new RelayRefused('account_limit')), 'account_limit');
  assert.equal(refusalIn(new Error('relay disconnected')), null);
  assert.equal(refusalIn('capacity'), null);
});

test('a computer the relay no longer lists is said to be unpaired, by its name', async () => {
  const { errorLine } = await import('../mobile/src/relayRefused' as string);
  const { NotJoined } = await import('../mobile/src/linkErrors' as string);
  assert.match(errorLine(new NotJoined('Computer is offline', 'Studio')), /^Studio is no longer paired with this phone\. To add it again/);
  assert.match(errorLine(new NotJoined('Computer is offline')), /^This computer is no longer paired/);
});
