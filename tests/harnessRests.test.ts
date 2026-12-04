// electron/session/harnessRests.cjs and shared/fallbackChain.mjs on a fake clock: how long a login rests, what survives a restart, and which step of the user's order comes next.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fakeClock } from './support/ports/clock.ts';
import { MAX_FALLBACK_STEPS, fallbackNotice, fallbackStep, fallbackSteps, loginKey, nextSteps } from '../shared/fallbackChain.mjs';

const require = createRequire(import.meta.url);
const { HarnessRests, BACKOFF, UNKNOWN_RESET, LONGEST } = require('../electron/session/harnessRests.cjs');
const { installClock } = require('../electron/platform/ports/clock.cjs');

const T0 = 10_000_000;
const MINUTE = 60_000;
let clock: ReturnType<typeof fakeClock>;
let dir: string;
beforeEach(() => {
  clock = fakeClock(T0);
  installClock(clock);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rests-'));
});
afterEach(() => {
  installClock(null);
  fs.rmSync(dir, { recursive: true, force: true });
});
const file = () => path.join(dir, 'harness-rests.json');
const make = (io?: unknown) => new HarnessRests(io ? { file: file(), io } : { file: file() });

test('failures in a row rest 1, 5, 25, then 60 minutes, and a quiet hour starts over', () => {
  assert.deepEqual(
    [...BACKOFF],
    [1, 5, 25, 60].map((m) => m * MINUTE),
  );
  const rests = make();
  for (const reason of ['overload', 'signed-out', 'will-not-start']) {
    const waits: number[] = [];
    for (let i = 0; i < 5; i++) {
      const rest = rests.record(reason, reason);
      waits.push((rest.until - clock.now()) / MINUTE);
      clock.advance(rest.until - clock.now());
      assert.equal(rests.active(reason), null, 'over at its end');
    }
    assert.deepEqual(waits, [1, 5, 25, 60, 60], reason);
    clock.advance(60 * MINUTE);
    assert.equal(rests.record(reason, reason).until - clock.now(), MINUTE, 'the ladder starts over');
  }
});

test('one failure reported twice is one failure, and each login rests on its own', () => {
  const rests = make();
  const first = rests.record('a', 'overload');
  clock.advance(1000);
  assert.deepEqual(rests.record('a', 'overload'), first);
  assert.equal(rests.active('b'), null);
  assert.equal(rests.record('a', 'signed-out').failures, 2, 'another reason is another failure');
});

test('a usage limit rests until its reset, or an hour when none is named', () => {
  const rests = make();
  assert.equal(rests.record('a', 'usage-limit', { resetsAt: T0 + 3 * 3_600_000 }).until, T0 + 3 * 3_600_000);
  assert.equal(rests.record('b', 'usage-limit').until, T0 + UNKNOWN_RESET);
  assert.equal(rests.record('c', 'usage-limit', { resetsAt: T0 - 1 }).until, T0 + UNKNOWN_RESET, 'a reset in the past is none');
  assert.equal(
    rests.record('b', 'usage-limit', { resetsAt: T0 + 2 * UNKNOWN_RESET }).until,
    T0 + 2 * UNKNOWN_RESET,
    'a later report names it',
  );
});

test('no rest outlasts a week, whatever the harness names or the clock does', () => {
  assert.equal(LONGEST, 7 * 24 * 60 * MINUTE);
  const rests = make();
  assert.equal(rests.record('a', 'usage-limit', { resetsAt: T0 + 400 * 24 * 60 * MINUTE }).until, T0 + LONGEST);
  rests.record('b', 'overload');
  // the clock set back a month
  installClock(fakeClock(T0 - 30 * 24 * 60 * MINUTE));
  const back = make();
  assert.equal(back.active('a').until, T0 - 30 * 24 * 60 * MINUTE + LONGEST);
  assert.equal(make().active('b').until, T0 - 30 * 24 * 60 * MINUTE + LONGEST, 'and saved so');
});

test('a file of another version reads as empty', () => {
  for (const version of [undefined, 2, '1']) {
    fs.writeFileSync(file(), JSON.stringify({ version, rests: { a: { until: T0 + MINUTE, failures: 1, reason: 'overload' } } }));
    assert.equal(make().active('a'), null, String(version));
  }
});

test('a gone model and an unclassified failure do not rest the login', () => {
  const rests = make();
  assert.equal(rests.record('a', 'model-gone'), null);
  assert.equal(rests.record('a', 'other'), null);
  assert.equal(rests.active('a'), null);
});

test('rests survive a restart, clearing ends one, and old ones are dropped', () => {
  make().record('a', 'usage-limit', { resetsAt: T0 + 3_600_000 });
  const again = make();
  assert.equal(again.active('a').reason, 'usage-limit');
  again.clear('a');
  again.clear('never');
  assert.equal(make().active('a'), null);
  again.record('old', 'overload');
  clock.advance(3 * 3_600_000);
  again.record('new', 'overload');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file(), 'utf8')).rests), ['new']);
});

test('a file that cannot be read keeps a copy and starts empty; entries that are no rest are ignored', () => {
  fs.writeFileSync(file(), '{ not json');
  assert.equal(make().active('a'), null);
  assert.ok(fs.existsSync(`${file()}.unreadable`));
  fs.writeFileSync(
    file(),
    JSON.stringify({ version: 1, rests: { a: { until: 'soon' }, b: null, c: { until: T0 + 5, failures: 1, reason: 'overload' } } }),
  );
  const rests = make();
  assert.equal(rests.active('a'), null);
  assert.equal(rests.active('c').until, T0 + 5);
  fs.writeFileSync(file(), JSON.stringify({ version: 1, rests: 3 }));
  assert.equal(make().active('c'), null);
});

test('a read or write that fails keeps this run’s rests in memory', () => {
  const broken = {
    ...fs,
    writeFileSync: () => {
      throw new Error('disk full');
    },
  };
  const rests = make(broken);
  rests.record('a', 'overload');
  assert.equal(rests.active('a').reason, 'overload');
  fs.mkdirSync(file());
  assert.equal(make().active('a'), null, 'a folder where the file should be reads as no rests');
});

test('the order is the user’s: off until switched on, at most three, no repeats, nothing unreadable', () => {
  const chain = [
    { harness: 'claude' },
    { harness: 'claude', account: null },
    { harness: 'codex', account: 'work' },
    null,
    { harness: 42 },
    { harness: 'nope' },
    { harness: 'acp:kimi', account: '' },
    { harness: 'acp:goose' },
  ];
  assert.deepEqual(fallbackSteps({ fallbackChain: chain }), []);
  assert.deepEqual(fallbackSteps(null), []);
  assert.deepEqual(fallbackSteps({ fallbackOn: true }), []);
  assert.deepEqual(fallbackSteps({ fallbackOn: true, fallbackChain: chain }), [
    { harness: 'claude', account: null },
    { harness: 'codex', account: 'work' },
    { harness: 'acp:kimi', account: null },
  ]);
  assert.equal(MAX_FALLBACK_STEPS, 3);
  assert.equal(fallbackStep('claude'), null);
  assert.notEqual(loginKey({ harness: 'a","b', account: null }), loginKey({ harness: 'a', account: 'b",null' }));
});

test('the next step skips the failed login, the tried and the resting ones', () => {
  const steps = ['codex', 'claude', 'acp:kimi', 'acp:goose'].map((harness) => ({ harness, account: null }));
  const key = (harness: string) => loginKey({ harness, account: null });
  const left = nextSteps({ steps, current: key('codex'), tried: [key('claude')], resting: (k) => k === key('acp:kimi') });
  assert.deepEqual(
    left.map((s) => s.harness),
    ['acp:goose'],
  );
  assert.equal(nextSteps({ steps, current: key('codex'), resting: () => false }).length, 3);
});

test('the banner says where a moved chat is, and nothing once it is home or going there', () => {
  const home = { harness: 'codex', account: null, label: 'Codex' };
  const on = { harness: 'claude', account: null, label: 'Claude Code' };
  const record = { home, on, reason: 'overload', tried: [], at: 1 };
  assert.equal(fallbackNotice(record), 'Codex is overloaded. This chat is on Claude Code.');
  assert.equal(
    fallbackNotice({ ...record, reason: 'near-limit', pending: true }),
    'Codex is nearly at its usage limit. Your next message goes to Claude Code.',
  );
  for (const none of [null, undefined, { ...record, on: home }, { ...record, declined: true }, { ...record, returning: true }, {} as any])
    assert.equal(fallbackNotice(none), null);
});
