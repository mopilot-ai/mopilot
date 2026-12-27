// What the phone shows of its connection (connectionView.ts): the phase stays online through a gap shorter than the reveal delay, goes offline only when the person is told, and comes back at once.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConnectionView, type ConnectionFacts, type ConnectionShown } from '../mobile/src/connectionView.ts';
import type { LinkSnapshot } from '../mobile/src/linkReducer.ts';

const upLink = (): LinkSnapshot => ({ state: 'up', cause: null, upSince: 0, downSince: null, epoch: 1, checking: false });
const downLink = (since: number): LinkSnapshot => ({
  state: 'down',
  cause: null,
  upSince: null,
  downSince: since,
  epoch: 2,
  checking: false,
});

function rig() {
  const facts: ConnectionFacts = {
    link: upLink(),
    net: 'wifi',
    pair: { presence: 'online', goneSince: null, ownSocketClosedAt: null },
    machineName: 'MacBook Pro',
    followPendingSince: null,
    macSilentSince: null,
    there: true,
    halted: false,
  };
  let now = 0;
  const timers: Array<{ at: number; fn: () => void; live: boolean }> = [];
  const shown: ConnectionShown[] = [];
  const view = createConnectionView({
    facts: () => facts,
    now: () => now,
    setTimer: (fn, ms) => {
      const t = { at: now + ms, fn, live: true };
      timers.push(t);
      return () => {
        t.live = false;
      };
    },
    show: (v) => shown.push(structuredClone(v)),
  });
  return {
    facts,
    shown,
    view,
    at: (ms: number) => void (now = ms),
    live: () => timers.filter((t) => t.live),
    /** The timer that is set fires when its time comes. */
    fire() {
      const [t] = timers.filter((x) => x.live);
      t.live = false;
      now = t.at;
      t.fn();
    },
    last: () => shown.at(-1)!,
  };
}

test('a computer that is there is online and nothing is said', () => {
  const r = rig();
  r.view.refresh();
  assert.deepEqual(r.last(), {
    phase: 'online',
    status: { line: null, chip: null, accessibilityValue: 'Connected', announce: null },
  });
  assert.equal(r.live().length, 0);
});

test('before the computer was ever there the phase is offline, and no line is told for a link that has not tried yet', () => {
  const r = rig();
  r.facts.there = false;
  r.facts.link = { ...upLink(), state: 'idle', upSince: null };
  r.view.refresh();
  assert.equal(r.last().phase, 'offline');
  assert.equal(r.last().status.line, null);
});

test('a gap shorter than the reveal delay changes neither the phase nor the words; the timer is set for the moment it ends', () => {
  const r = rig();
  r.view.refresh();
  r.at(1000);
  r.facts.there = false;
  r.facts.link = downLink(1000);
  r.view.refresh();
  assert.deepEqual(r.last(), {
    phase: 'online',
    status: { line: null, chip: null, accessibilityValue: 'Connected', announce: null },
  });
  assert.equal(r.live().length, 1);
  assert.equal(r.live()[0].at, 4000);
  r.at(2500);
  r.facts.there = true;
  r.facts.link = upLink();
  r.view.refresh();
  assert.equal(r.last().phase, 'online');
  assert.equal(r.live().length, 0, 'the timer for the gap went with the gap');
  assert.ok(r.shown.every((v) => v.phase === 'online' && v.status.line === null));
});

test('a gap that lasts past the reveal delay goes offline, with its words, when its timer fires', () => {
  const r = rig();
  r.view.refresh();
  r.at(1000);
  r.facts.there = false;
  r.facts.link = downLink(1000);
  r.view.refresh();
  r.fire();
  assert.equal(r.last().phase, 'offline');
  assert.deepEqual(r.last().status.line, { kind: 'reconnecting', text: 'Reconnecting…' });
  assert.equal(r.last().status.announce, 'Reconnecting…');
  assert.equal(r.last().status.accessibilityValue, 'Reconnecting');
});

test('with no network the phase goes offline after one second, and the computer coming back makes it online at once', () => {
  const r = rig();
  r.view.refresh();
  r.at(100);
  r.facts.there = false;
  r.facts.net = 'none';
  r.facts.link = { ...downLink(100), cause: 'offline' };
  r.view.refresh();
  assert.equal(r.last().phase, 'online');
  r.fire();
  assert.equal(r.last().phase, 'offline');
  assert.equal(r.last().status.line?.text, 'No internet connection');
  r.at(5000);
  r.facts.there = true;
  r.facts.net = 'wifi';
  r.facts.link = upLink();
  r.view.refresh();
  assert.equal(r.last().phase, 'online');
});

test('a halted link is offline at once, and so is a computer the person is told is asleep or gone', () => {
  const halted = rig();
  halted.view.refresh();
  halted.facts.there = false;
  halted.facts.halted = true;
  halted.view.refresh();
  assert.equal(halted.last().phase, 'offline');
  assert.equal(halted.last().status.line, null);

  const asleep = rig();
  asleep.view.refresh();
  asleep.facts.there = false;
  asleep.facts.pair = { presence: 'sleeping', goneSince: null, ownSocketClosedAt: null };
  asleep.view.refresh();
  assert.equal(asleep.last().phase, 'offline');
  assert.equal(asleep.last().status.chip?.kind, 'asleep');

  const gone = rig();
  gone.view.refresh();
  gone.at(3000);
  gone.facts.there = false;
  gone.facts.pair = { presence: 'gone', goneSince: 0, ownSocketClosedAt: null };
  gone.view.refresh();
  assert.equal(gone.last().phase, 'offline');
  assert.equal(gone.last().status.chip?.text, 'MacBook Pro · Offline');
});

test('a computer that is gone for less than 3 s is not told, and online is kept until the chip is due', () => {
  const r = rig();
  r.view.refresh();
  r.at(1000);
  r.facts.there = false;
  r.facts.pair = { presence: 'gone', goneSince: 500, ownSocketClosedAt: null };
  r.view.refresh();
  assert.equal(r.last().phase, 'online');
  assert.equal(r.live()[0].at, 3500);
  r.fire();
  assert.equal(r.last().phase, 'offline');
});

test('there is one timer: every refresh takes back the one before it', () => {
  const r = rig();
  r.at(0);
  r.facts.there = false;
  r.facts.link = downLink(0);
  for (let i = 1; i <= 5; i++) {
    r.at(i * 100);
    r.view.refresh();
    assert.equal(r.live().length, 1);
  }
  assert.equal(r.live()[0].at, 3000);
});

test('reset forgets what was shown: the timer goes, the phase is offline and the words are announced anew', () => {
  const r = rig();
  r.view.refresh();
  r.at(1000);
  r.facts.there = false;
  r.facts.link = downLink(1000);
  r.view.refresh();
  r.fire();
  assert.equal(r.last().status.announce, 'Reconnecting…');
  r.at(4500);
  r.view.refresh();
  assert.equal(r.last().status.announce, null);
  assert.equal(r.live().length, 1);
  r.view.reset(false);
  assert.equal(r.live().length, 0);
  r.at(5000);
  r.facts.there = false;
  r.view.refresh();
  assert.equal(r.last().phase, 'offline');
  assert.equal(r.last().status.announce, 'Reconnecting…');
});

test('after a reset a computer that is there is online again, and a short gap does not take it back', () => {
  const r = rig();
  r.view.refresh();
  r.view.reset(false);
  r.view.refresh();
  assert.equal(r.last().phase, 'online');
  r.at(1000);
  r.facts.there = false;
  r.facts.link = downLink(900);
  r.view.refresh();
  assert.equal(r.last().phase, 'online');
});

test('another computer chosen while the phone itself is cut off: the outage goes on, drawn as it was and said once', () => {
  const r = rig();
  r.view.refresh();
  r.at(1000);
  r.facts.there = false;
  r.facts.link = downLink(1000);
  r.view.refresh();
  r.fire();
  assert.equal(r.last().status.announce, 'Reconnecting…');
  r.at(4500);
  r.view.reset(true);
  assert.equal(r.live().length, 0);
  r.view.refresh();
  assert.equal(r.last().status.line?.kind, 'reconnecting');
  assert.equal(r.last().status.announce, null);
  assert.equal(r.last().phase, 'offline');
  // and its end is said, though it began under the other computer
  r.at(6000);
  r.facts.there = true;
  r.facts.link = upLink();
  r.view.refresh();
  r.fire();
  assert.equal(r.last().status.line, null);
  assert.equal(r.last().status.announce, 'Connected again');
});
