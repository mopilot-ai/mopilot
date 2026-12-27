// The one selector for every connection line: its delays, its words, the minimum time on screen, the pause before it clears, and what is announced.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calmStatus, initialCalmMemory, sameOutage, type CalmInput, type CalmMemory, type CalmPair } from '../mobile/src/calmStatus.ts';
import type { LinkSnapshot } from '../mobile/src/linkReducer.ts';

const up = (): LinkSnapshot => ({ state: 'up', cause: null, upSince: 0, downSince: null, epoch: 1, checking: false });
const down = (since: number, cause: LinkSnapshot['cause'] = null): LinkSnapshot => ({
  state: 'down',
  cause,
  upSince: null,
  downSince: since,
  epoch: 2,
  checking: false,
});
const base = (over: Partial<CalmInput> = {}): CalmInput => ({
  link: up(),
  net: 'wifi',
  pair: null,
  machineName: 'MacBook Pro',
  followPendingSince: null,
  macSilentSince: null,
  ...over,
});
const pair = (over: Partial<CalmPair> = {}): CalmPair => ({ presence: 'online', goneSince: null, ownSocketClosedAt: null, ...over });

/** Feeds the memory forward through a list of (time, input) steps, as a caller's timer would. */
function walk(steps: Array<[number, CalmInput]>, memory: CalmMemory = initialCalmMemory) {
  return steps.map(([at, input]) => {
    const r = calmStatus(input, memory, at);
    memory = r.memory;
    return { at, ...r };
  });
}

test('a healthy link draws nothing and plans nothing', () => {
  const r = calmStatus(base(), initialCalmMemory, 100);
  assert.deepEqual(r.status, { line: null, chip: null, accessibilityValue: 'Connected', announce: null });
  assert.equal(r.nextEvaluationAt, null);
});

test('row 6: no network is drawn after 1 s, a network present waits 3 s, and after 20 s the words change', () => {
  const off = walk([
    [500, base({ link: down(0, 'offline'), net: 'none' })],
    [1000, base({ link: down(0, 'offline'), net: 'none' })],
    [30_000, base({ link: down(0, 'offline'), net: 'none' })],
  ]);
  assert.equal(off[0].status.line, null);
  assert.equal(off[0].nextEvaluationAt, 1000);
  assert.equal(off[1].status.line?.text, 'No internet connection');
  assert.equal(off[2].status.line?.text, 'No internet connection');
  const on = walk([
    [2999, base({ link: down(0) })],
    [3000, base({ link: down(0) })],
    [19_999, base({ link: down(0) })],
    [20_000, base({ link: down(0) })],
  ]);
  assert.deepEqual(
    on.map((s) => s.status.line?.text ?? null),
    [null, 'Reconnecting…', 'Reconnecting…', 'Still trying to reach MoPilot…'],
  );
  assert.equal(on[0].nextEvaluationAt, 3000);
  assert.equal(on[1].nextEvaluationAt, 20_000);
  assert.equal(on[1].status.accessibilityValue, 'Reconnecting');
});

test('the network type none counts as no internet even when the link was not told why', () => {
  const r = calmStatus(base({ link: down(0), net: 'none' }), initialCalmMemory, 1000);
  assert.equal(r.status.line?.kind, 'noInternet');
});

test('rows 8, 10, 12: an outage shorter than its delay draws nothing, not even for a moment', () => {
  for (const [length, offline] of [
    [2100, false],
    [2900, false],
    [900, true],
    [0, false],
  ] as const) {
    const link = (at: number) => (at >= length ? up() : down(0, offline ? 'offline' : null));
    const steps: Array<[number, CalmInput]> = [];
    for (let at = 0; at <= 5000; at += 100) steps.push([at, base({ link: link(at), net: offline ? 'none' : 'wifi' })]);
    assert.ok(
      walk(steps).every((s) => s.status.line === null && s.status.announce === null),
      `length ${length}`,
    );
  }
});

test('row 13: a line drawn stays at least 1.5 s and clears 1 s after the link is healthy, whichever is later', () => {
  const r = walk([
    [3000, base({ link: down(0) })],
    [3100, base()],
    [3500, base()],
    [4100, base()],
    [4499, base()],
    [4500, base()],
  ]);
  assert.deepEqual(
    r.map((s) => s.status.line?.text ?? null),
    ['Reconnecting…', 'Reconnecting…', 'Reconnecting…', 'Reconnecting…', 'Reconnecting…', null],
  );
  assert.equal(r[1].nextEvaluationAt, 4500);
  assert.equal(r[4].nextEvaluationAt, 4500);
  const late = walk([
    [3000, base({ link: down(0) })],
    [3100, base()],
    [4399, base()],
    [4500, base()],
  ]);
  assert.equal(late[2].status.line?.kind, 'reconnecting');
  assert.equal(late[3].status.line, null);
  const quick = walk([
    [3000, base({ link: down(0) })],
    [9000, base()],
    [9500, base()],
    [10_000, base()],
  ]);
  assert.deepEqual(
    quick.map((s) => s.status.line === null),
    [false, false, false, true],
  );
});

test('a line that comes back during the pause stays and the pause starts again', () => {
  const r = walk([
    [3000, base({ link: down(0) })],
    [5000, base()],
    [5500, base({ link: down(0) })],
    [6000, base()],
    [7000, base()],
  ]);
  assert.equal(r[2].status.line?.text, 'Reconnecting…');
  assert.equal(r[3].status.line?.text, 'Reconnecting…');
  assert.equal(r[4].status.line, null);
});

test('a line that changes kind restarts its minimum time', () => {
  const r = walk([
    [3000, base({ link: down(0) })],
    [20_000, base({ link: down(0) })],
    [20_500, base()],
    [21_499, base()],
    [21_500, base()],
  ]);
  assert.equal(r[1].status.line?.kind, 'stillTrying');
  assert.equal(r[3].status.line?.kind, 'stillTrying');
  assert.equal(r[4].status.line, null);
});

test('the Mac asleep is a chip at once; gone is a chip after 3 s, or after 12 s when our own socket just closed', () => {
  assert.deepEqual(calmStatus(base({ pair: pair({ presence: 'sleeping' }) }), initialCalmMemory, 0).status.chip, {
    kind: 'asleep',
    text: 'Asleep',
  });
  assert.equal(
    calmStatus(base({ pair: pair({ presence: 'sleeping' }) }), initialCalmMemory, 0).status.accessibilityValue,
    'Computer asleep',
  );
  const gone = (own: number | null) => base({ pair: pair({ presence: 'gone', goneSince: 1000, ownSocketClosedAt: own }) });
  assert.equal(calmStatus(gone(null), initialCalmMemory, 3999).status.chip, null);
  assert.equal(calmStatus(gone(null), initialCalmMemory, 3999).nextEvaluationAt, 4000);
  const chip = calmStatus(gone(null), initialCalmMemory, 4000).status;
  assert.deepEqual(chip.chip, { kind: 'macOffline', text: 'MacBook Pro · Offline' });
  assert.equal(chip.accessibilityValue, 'Computer offline');
  // relayEventNeverBlamesComputer: a relay deploy closes our socket, then the Mac is reported gone while it reconnects
  for (const own of [500, 1000, -11_000]) {
    assert.equal(calmStatus(gone(own), initialCalmMemory, 12_999).status.chip, null, `own ${own}`);
  }
  assert.equal(calmStatus(gone(500), initialCalmMemory, 13_000).status.chip?.kind, 'macOffline');
  assert.equal(calmStatus(gone(-11_001), initialCalmMemory, 4000).status.chip?.kind, 'macOffline');
  // the other order: our own socket closes within 3 s after the Mac is reported gone, and a relay that restarts drops both
  for (const own of [1000, 1500, 3999]) {
    assert.equal(calmStatus(gone(own), initialCalmMemory, 12_999).status.chip, null, `own ${own}`);
    assert.equal(calmStatus(gone(own), initialCalmMemory, 13_000).status.chip?.kind, 'macOffline', `own ${own}`);
  }
  assert.equal(calmStatus(gone(3999), initialCalmMemory, 4000).nextEvaluationAt, 13_000);
  // a close 3 s or more after the Mac was reported gone came after its chip was drawn, and does not take it back
  assert.equal(calmStatus(gone(4000), initialCalmMemory, 4000).status.chip?.kind, 'macOffline');
  assert.equal(calmStatus(gone(5000), initialCalmMemory, 4000).status.chip?.kind, 'macOffline');
  assert.equal(calmStatus(gone(4000), initialCalmMemory, 5000).status.chip?.kind, 'macOffline');
});

test('a chip does not blink in an outage nobody is told about, and goes once the outage has its line', () => {
  const asleep = pair({ presence: 'sleeping' });
  const short = calmStatus(base({ link: down(5000), pair: asleep }), initialCalmMemory, 7000).status;
  assert.equal(short.chip?.kind, 'asleep');
  assert.equal(short.line, null);
  const told = calmStatus(base({ link: down(5000), pair: asleep }), initialCalmMemory, 8000).status;
  assert.equal(told.line?.kind, 'reconnecting');
  assert.equal(told.chip, null);
  // a computer reported gone just before the link dropped: its chip waits for the link, because nobody can say if it came back
  const gone = pair({ presence: 'gone', goneSince: 4000 });
  assert.equal(calmStatus(base({ link: down(5000), pair: gone }), initialCalmMemory, 7900).status.chip, null);
  assert.equal(calmStatus(base({ link: down(7500), pair: gone }), initialCalmMemory, 7900).status.chip?.kind, 'macOffline');
});

test('a chip needs a wanted link and a known pair; an online or unknown Mac has none', () => {
  const idle: LinkSnapshot = { ...up(), state: 'idle', upSince: null };
  assert.equal(calmStatus(base({ link: idle, pair: pair({ presence: 'sleeping' }) }), initialCalmMemory, 0).status.chip, null);
  for (const presence of ['online', 'unknown'] as const)
    assert.equal(calmStatus(base({ pair: pair({ presence }) }), initialCalmMemory, 0).status.chip, null);
  assert.equal(calmStatus(base({ pair: pair({ presence: 'gone' }) }), initialCalmMemory, 99_999).status.chip, null);
});

test('a Mac that does not answer says so at once, over Updating, and clears like any line', () => {
  const r = walk([
    [100, base({ macSilentSince: 100, followPendingSince: 0 })],
    [200, base({ followPendingSince: 0 })],
    [1700, base()],
  ]);
  assert.equal(r[0].status.line?.text, "Your computer isn't answering");
  assert.equal(r[1].status.line?.text, "Your computer isn't answering");
  assert.equal(r[2].status.line, null);
  const down1 = calmStatus(base({ link: down(0), macSilentSince: 0 }), initialCalmMemory, 100);
  assert.equal(down1.status.line, null);
});

test('a follow that takes more than 3 s says Updating…, and says nothing while the link is down', () => {
  const r = walk([
    [2999, base({ followPendingSince: 0 })],
    [3000, base({ followPendingSince: 0 })],
  ]);
  assert.equal(r[0].status.line, null);
  assert.equal(r[0].nextEvaluationAt, 3000);
  assert.equal(r[1].status.line?.text, 'Updating…');
  assert.equal(r[1].status.accessibilityValue, 'Connected');
  assert.equal(calmStatus(base({ link: down(2900), followPendingSince: 0 }), initialCalmMemory, 3000).status.line, null);
});

test('the link line wins over the Mac and update lines', () => {
  const r = calmStatus(base({ link: down(0), followPendingSince: 0, macSilentSince: 0 }), initialCalmMemory, 4000);
  assert.equal(r.status.line?.kind, 'reconnecting');
});

test('one announcement per episode, none for a repeat within 30 s, and Connected again only after a spoken outage', () => {
  const r = walk([
    [3000, base({ link: down(0) })],
    [3500, base({ link: down(0) })],
    [5000, base()],
    [6000, base()],
    [10_000, base({ link: down(9000) })],
    [12_000, base({ link: down(9000) })],
    [14_000, base()],
    [15_000, base()],
    [60_000, base({ link: down(50_000) })],
    [70_000, base()],
    [71_000, base()],
  ]);
  const said = r.map((s) => s.status.announce);
  assert.equal(said[0], 'Reconnecting…');
  assert.equal(said[1], null);
  assert.equal(said[3], 'Connected again');
  assert.equal(said[5], null);
  assert.equal(r[5].status.line?.text, 'Reconnecting…');
  assert.equal(said[7], null);
  assert.equal(said[8], 'Reconnecting…');
  assert.equal(said[10], 'Connected again');
});

test('an episode that was not spoken because of a repeat is not followed by Connected again', () => {
  const r = walk([
    [3000, base({ link: down(0) })],
    [5000, base()],
    [6000, base()],
    [9000, base({ link: down(8000) })],
    [12_000, base({ link: down(8000) })],
    [14_000, base()],
    [15_000, base()],
    [16_000, base()],
  ]);
  assert.equal(r[5].status.announce, null);
  assert.equal(r[6].status.line, null);
  assert.equal(r[7].status.announce, null);
});

test('an update line is announced as it appears but is no outage: nothing follows when it clears', () => {
  const r = walk([
    [3000, base({ followPendingSince: 0 })],
    [4000, base()],
    [5100, base()],
  ]);
  assert.equal(r[0].status.announce, 'Updating…');
  assert.equal(r[2].status.line, null);
  assert.equal(r[2].status.announce, null);
});

test('an outage that begins while a smaller line is shown is announced, and so is its end; the words of one outage change in silence', () => {
  const r = walk([
    [3000, base({ followPendingSince: 0 })],
    [4000, base({ link: down(1000) })],
    [21_000, base({ link: down(1000) })],
    [22_000, base()],
    [23_000, base()],
  ]);
  assert.deepEqual(
    r.map((x) => x.status.announce),
    ['Updating…', 'Reconnecting…', null, null, 'Connected again'],
  );
  // a small line right after a spoken outage is a repeat for the ear
  const again = walk([[24_000, base({ followPendingSince: 21_000 })]], r.at(-1)!.memory);
  assert.equal(again[0].status.line?.kind, 'updating');
  assert.equal(again[0].status.announce, null);
});

test('a memory restored with a chip kind in it draws no line', () => {
  const memory: CalmMemory = { ...initialCalmMemory, shown: 'asleep', shownAt: 0 };
  const r = calmStatus(base(), memory, 100);
  assert.equal(r.status.line, null);
});

test('a cold start draws nothing: the first try of a link that was never up is silent for 3 s', () => {
  const first = { state: 'down', cause: null, upSince: null, downSince: 0, epoch: 1, checking: false } as const;
  const r = walk([
    [0, base({ link: first })],
    [1500, base({ link: first })],
    [2999, base({ link: first })],
  ]);
  assert.ok(r.every((s) => s.status.line === null && s.status.announce === null));
});

test('a line stays while the link is still down after the network is back: the health clock waits for an up link', () => {
  const net = (n: 'none' | 'wifi', cause: LinkSnapshot['cause']) => base({ link: down(0, cause), net: n });
  const r = walk([
    [1000, net('none', 'offline')],
    [1200, net('wifi', null)],
    [2600, net('wifi', null)],
    [3000, net('wifi', null)],
  ]);
  assert.equal(r[0].status.line?.kind, 'noInternet');
  assert.equal(r[2].status.line?.kind, 'noInternet');
  assert.equal(r[3].status.line?.kind, 'reconnecting');
  assert.equal(r[2].memory.healthySince, null);
  const back = calmStatus(base(), r[3].memory, 3500);
  assert.equal(back.status.line?.kind, 'reconnecting');
  assert.equal(calmStatus(base(), back.memory, 4500).status.line, null);
});

test('a chip once drawn stays 1.5 s as a line does; a told outage, a link that is off and no computer take it at once', () => {
  const gone = base({ pair: pair({ presence: 'gone', goneSince: 1000 }) });
  const shown = calmStatus(gone, initialCalmMemory, 4000);
  assert.equal(shown.status.chip?.kind, 'macOffline');
  // the computer is back 100 ms after the person was told that it had left
  const [back, still, over] = walk(
    [
      [4100, base({ pair: pair() })],
      [5499, base({ pair: pair() })],
      [5500, base({ pair: pair() })],
    ],
    shown.memory,
  );
  assert.deepEqual(
    [back.status.chip, back.status.accessibilityValue, back.nextEvaluationAt],
    [shown.status.chip, 'Computer offline', 5500],
  );
  assert.equal(still.status.chip?.kind, 'macOffline');
  assert.deepEqual([over.status.chip, over.status.accessibilityValue, over.nextEvaluationAt], [null, 'Connected', null]);
  // another chip is drawn at once and has its own time
  const asleep = calmStatus(base({ pair: pair({ presence: 'sleeping' }) }), shown.memory, 4100);
  assert.equal(asleep.status.chip?.kind, 'asleep');
  assert.equal(calmStatus(base({ pair: pair() }), asleep.memory, 5550).status.chip?.kind, 'asleep');
  for (const ends of [
    base({ link: down(1000), pair: pair() }),
    base({ link: { ...up(), state: 'idle', upSince: null }, pair: pair() }),
    base(),
  ])
    assert.equal(calmStatus(ends, shown.memory, 4100).status.chip, null);
});

test('an outage kept quiet as a repeat is said once when it lasts 20 s, and then its end is said too', () => {
  for (const [net, words] of [
    ['wifi', 'Still trying to reach MoPilot…'],
    ['none', 'No internet connection'],
  ] as const) {
    const first = walk([
      [3000, base({ link: down(0) })],
      [4000, base()],
      [5600, base()],
    ]);
    assert.equal(first[2].status.announce, 'Connected again');
    const out = base({ link: down(10_000), net });
    const second = walk(
      [
        [13_000, out],
        [29_999, out],
        [30_000, out],
        [50_000, out],
        [51_000, base()],
        [52_000, base()],
      ],
      first[2].memory,
    );
    assert.deepEqual(
      second.map((s) => s.status.announce),
      [null, null, words, null, null, 'Connected again'],
    );
    assert.equal(second[0].nextEvaluationAt, 30_000, 'looked at when it has lasted');
  }
});

test('one outage across a change of computer keeps what was drawn and said of it; what was shown of the computer goes', () => {
  const outage = calmStatus(base({ link: down(0) }), initialCalmMemory, 3000).memory;
  assert.deepEqual(sameOutage({ ...outage, chip: { kind: 'asleep', text: 'Asleep' }, chipAt: 1 }), outage);
  const updating = calmStatus(base({ followPendingSince: 0 }), initialCalmMemory, 3000).memory;
  assert.equal(updating.shown, 'updating');
  assert.deepEqual(sameOutage(updating), initialCalmMemory);
  // an outage that is over but was just said still keeps the next one quiet
  const said = walk([
    [3000, base({ link: down(0) })],
    [4000, base()],
    [5000, base()],
  ])[2].memory;
  assert.deepEqual(sameOutage(said), { ...initialCalmMemory, spokenOutage: true, spokenAt: 3000 });
});
