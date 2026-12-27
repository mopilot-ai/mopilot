// What the phone's relay link costs while nothing happens: the relay's word about a computer proves the socket and is no activity, and a relay that stays away is asked less often.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialLinkModel, reduce, snapshotOf, type LinkEffect, type LinkEvent, type LinkModel } from '../mobile/src/linkReducer.ts';

/** A link in the foreground, with its relay played by the test: `up` says whether a dial opens. */
function link(up = true) {
  const s = { now: 1_000_000, up, dials: [] as number[], pings: 0, wakes: 0 };
  let model: LinkModel = initialLinkModel(s.now, 'wifi', 7);
  let wakeAt: number | null = null;
  const later: Array<{ at: number; event: LinkEvent }> = [];
  const run = (effects: LinkEffect[]) => {
    for (const f of effects) {
      if (f.type === 'dial') {
        s.dials.push(s.now);
        const hello = { acks: true, tokenExpiresAt: s.now + 86_400_000, info: {} };
        // the result of a dial comes later than what else the reducer asked for with it, however soon it is
        later.push({ at: s.now, event: s.up ? { type: 'opened', epoch: f.epoch, hello } : { type: 'dialFailed', epoch: f.epoch } });
      } else if (f.type === 'ping') {
        s.pings++;
        later.push({ at: s.now + 80, event: { type: 'pong', epoch: f.epoch } });
      } else if (f.type === 'wake') wakeAt = f.at;
    }
  };
  function dispatch(event: LinkEvent) {
    const r = reduce(model, event, s.now);
    model = r.model;
    run(r.effects);
  }
  /** Lets time pass, with an event every `every` ms. */
  const pass = (ms: number, every = Infinity, event: LinkEvent = { type: 'progress' }) => {
    const end = s.now + ms;
    let beat = s.now + every;
    for (;;) {
      later.sort((a, b) => a.at - b.at);
      const next = Math.min(wakeAt ?? Infinity, later[0]?.at ?? Infinity, beat);
      if (next > end) break;
      s.now = Math.max(s.now, next);
      if (later[0] && later[0].at <= s.now) dispatch(later.shift()!.event);
      else if (beat <= s.now) (beat += every), dispatch(event);
      else (wakeAt = null), s.wakes++, dispatch({ type: 'wake' });
    }
    s.now = end;
  };
  dispatch({ type: 'want', reason: 'chat', on: true });
  pass(5_000);
  return { s, pass, dispatch, state: () => snapshotOf(model).state };
}

test('an open chat where nothing happens asks the relay twice a minute at most, whether or not the computer’s heartbeat comes by', () => {
  for (const every of [30_000, Infinity]) {
    const l = link();
    l.pass(120_000, every, { type: 'progress', event: true });
    l.s.pings = 0;
    l.pass(3_600_000, every, { type: 'progress', event: true });
    assert.equal(l.state(), 'up');
    assert.ok(l.s.pings <= 121, `heartbeat ${every}: ${l.s.pings} an hour`);
  }
});

test('a frame of the chat is activity: for the next minute the link is asked every 10 seconds', () => {
  const l = link();
  l.pass(300_000);
  l.dispatch({ type: 'progress' });
  l.s.pings = 0;
  l.pass(59_000);
  assert.ok(l.s.pings >= 5, `${l.s.pings} pings`);
});

test('a relay that stays away is dialled every few seconds for half a minute, then half as often; it is found again within ten seconds', () => {
  const l = link(false);
  l.pass(35_000);
  const early = l.s.dials.length;
  assert.ok(early >= 12, `${early} dials in the first 40 s`);
  l.s.dials.length = 0;
  l.pass(600_000);
  const perMinute = l.s.dials.length / 10;
  assert.ok(perMinute <= 14, `${perMinute} dials a minute later on`);
  l.s.up = true;
  l.pass(10_000);
  assert.equal(l.state(), 'up');
});

test('an approval answered behind the lock screen does not keep the link awake the next time the person leaves', () => {
  const l = link();
  l.dispatch({ type: 'background' });
  l.pass(10_000);
  assert.equal(l.state(), 'idle');
  l.dispatch({ type: 'want', reason: 'selected', on: true, urgent: true });
  l.pass(5_000);
  assert.equal(l.state(), 'up');
  l.dispatch({ type: 'foreground', awayMs: 15_000 });
  l.pass(5_000);
  l.dispatch({ type: 'waiting', on: true, queuedBytes: 100 });
  l.dispatch({ type: 'background' });
  l.pass(6_000);
  assert.equal(l.state(), 'up', 'the message is still on its way');
  l.dispatch({ type: 'waiting', on: false, queuedBytes: 0 });
  l.pass(1_500);
  assert.equal(l.state(), 'idle', 'a second after its answer nothing holds the link');
});
