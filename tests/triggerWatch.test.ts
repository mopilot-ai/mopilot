// The trigger watcher against fakes and a real run ledger: a new watch takes what matches as seen, each new event runs once across restarts and two MoPilots, a revoked sign-in or a rate limit is said and waited out, a burst is bounded, and a pause during a look wins.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTriggerWatcher, BACKOFF_MS, FORGET_MS, MAX_FIRES, MIN_POLL_MS } from '../shared/triggers/watch.mjs';
import { RunLedger } from '../electron/platform/runLedger.cjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trigger-watch-'));
const ev = (n: number) => ({
  key: `k${n}`,
  source: 'github' as const,
  what: `event ${n}`,
  title: `t${n}`,
  url: `https://x/${n}`,
  body: '',
});
const task = (over: Record<string, unknown> = {}) => ({
  id: 'task-1',
  name: 'Fix CI',
  status: 'ACTIVE',
  prompt: 'p',
  created_at: 1,
  trigger: { kind: 'github.check-failed' },
  trigger_from: 10,
  ...over,
});

/** A watcher over a real ledger in `dir`; `look` is what GitHub answers now; `fired` collects the events run. */
function watcher(
  dir: string,
  o: {
    look: () => any;
    tasks?: () => any[];
    validate?: (t: any) => any;
    fire?: (t: any, e: any) => Promise<unknown>;
    enabled?: () => boolean;
    now?: () => number;
  } = { look: () => ({ ok: true, events: [] }) },
) {
  const ledger = new RunLedger({ dir, by: { pid: 1 } });
  const fired: string[] = [];
  const lines: string[] = [];
  let looks = 0;
  const w = createTriggerWatcher({
    list: async () => (o.tasks ? o.tasks() : [task()]),
    sources: {
      github: async () => (looks++, o.look()),
      linear: async () => ({ ok: true, events: [] }),
    },
    ledger: {
      seen: (id, key) => ledger.seen(id, key),
      claimEvent: (id, key, fields) => ledger.claimEvent(id, key, fields),
      setStatus: (id, patch) => ledger.setTriggerStatus(id, patch),
      status: (id) => ledger.triggerStatus(id),
      forgetEvent: (id, key) => ledger.forgetEvent(id, key),
    },
    fire: o.fire ?? (async (_t, e) => void fired.push(e.key)),
    validate: o.validate,
    enabled: o.enabled,
    now: o.now ?? (() => 1000),
    log: (l) => lines.push(l),
  });
  return { w, ledger, fired, lines, looks: () => looks };
}

test('a new watch takes what already matches as seen; a later event runs once, across a restart and a second MoPilot', async () => {
  const dir = tmp();
  let events = [ev(1), ev(2)];
  const a = watcher(dir, { look: () => ({ ok: true, events }) });
  await a.w.tick();
  assert.deepEqual(a.fired, [], 'what was there when the trigger was set is not an event');
  assert.deepEqual(await a.ledger.triggerStatus('task-1'), { checkedAt: 1000, error: null, reason: null });
  await a.w.tick();
  assert.deepEqual(a.fired, []);
  events = [ev(3), ev(1), ev(2)];
  // a second MoPilot (another build or profile) and a restart of the first share the ledger
  const b = watcher(dir, { look: () => ({ ok: true, events }) });
  await Promise.all([a.w.tick(), b.w.tick()]);
  assert.deepEqual([...a.fired, ...b.fired], ['k3'], 'one event runs once');
  const restarted = watcher(dir, { look: () => ({ ok: true, events }) });
  await restarted.w.tick();
  assert.deepEqual(restarted.fired, []);
});

test('an edited trigger or a resume is a new watch: what matches then is seen, not run', async () => {
  const dir = tmp();
  let current = task();
  const events = [ev(1)];
  const a = watcher(dir, { look: () => ({ ok: true, events }), tasks: () => [current] });
  await a.w.tick();
  events.unshift(ev(2));
  current = task({ trigger_from: 20 });
  await a.w.tick();
  assert.deepEqual(a.fired, [], 'the event during the old watch is seen by the new one');
  events.unshift(ev(3));
  await a.w.tick();
  assert.deepEqual(a.fired, ['k3']);
});

test('a burst runs the oldest few and records the rest as skipped, never run later', async () => {
  const dir = tmp();
  const events: any[] = [];
  const a = watcher(dir, { look: () => ({ ok: true, events }) });
  await a.w.tick();
  for (let n = 1; n <= MAX_FIRES + 2; n++) events.unshift(ev(n));
  await a.w.tick();
  assert.deepEqual(a.fired, ['k1', 'k2', 'k3']);
  assert.deepEqual(await a.ledger.triggerStatus('task-1'), {
    checkedAt: 1000,
    error: null,
    reason: null,
    firedAt: 1000,
    runError: null,
    skipped: 2,
  });
  assert.match(a.lines[0], /2 more events in one look were recorded as skipped/);
  await a.w.tick();
  assert.deepEqual(a.fired, ['k1', 'k2', 'k3']);
});

test('a revoked sign-in is said in words and kept trying; a rate limit is waited out', async () => {
  const dir = tmp();
  let look: any = { ok: false, reason: 'sign-in', error: 'GitHub CLI isn’t signed in' };
  let at = 1000;
  const a = watcher(dir, { look: () => look, now: () => at });
  await a.w.tick();
  assert.deepEqual(await a.ledger.triggerStatus('task-1'), { checkedAt: 1000, error: 'GitHub CLI isn’t signed in', reason: 'sign-in' });
  look = { ok: false, reason: 'rate-limited', error: 'slow down' };
  await a.w.tick();
  assert.equal(a.looks(), 2);
  at += BACKOFF_MS - 1;
  await a.w.tick();
  assert.equal(a.looks(), 2, 'a rate-limited source is left alone for a while');
  at += 1;
  look = { ok: true, events: [ev(1)] };
  await a.w.tick();
  assert.equal(a.looks(), 3);
  assert.deepEqual(await a.ledger.triggerStatus('task-1'), { checkedAt: at, error: null, reason: null });
  assert.deepEqual(a.fired, [], 'the first look after signing in again starts the watch');
});

test('tasks with one trigger share a look; paused, unwatchable and switching tasks are not looked at', async () => {
  const dir = tmp();
  const tasks = [
    task(),
    task({ id: 'task-2' }),
    task({ id: 'paused', status: 'PAUSED' }),
    task({ id: 'moving', transfer_from: 'codex' }),
    task({ id: 'plain', trigger: undefined }),
    task({ id: 'odd', trigger: { kind: 'later.kind' } }),
    task({ id: 'linear', trigger: { kind: 'linear.issue-assigned' } }),
  ];
  const a = watcher(dir, { look: () => ({ ok: true, events: [] }), tasks: () => tasks });
  await a.w.tick();
  assert.equal(a.looks(), 1);
  assert.ok(await a.ledger.seen('task-2', `watch:${JSON.stringify({ kind: 'github.check-failed' })}@10`));
  assert.equal(await a.ledger.seen('paused', 'anything'), false);
  assert.ok(Object.keys(await a.ledger.triggerStatus('linear')).length, 'the Linear source was looked at');
});

test('a pause, an edit or turning schedules off during a look keeps the event for the task as it is now', async () => {
  const dir = tmp();
  const events: any[] = [];
  let now: any = task();
  let on = true;
  const a = watcher(dir, { look: () => ({ ok: true, events }), validate: async () => now, enabled: () => on });
  await a.w.tick();
  events.unshift(ev(1));
  now = task({ status: 'PAUSED' });
  await a.w.tick();
  now = null;
  await a.w.tick();
  now = task({ trigger_from: 99 });
  await a.w.tick();
  assert.deepEqual(a.fired, []);
  assert.equal(await a.ledger.seen('task-1', 'k1'), false, 'not claimed: the next look decides');
  now = task();
  const b = watcher(dir, { look: () => ({ ok: true, events }), validate: async () => now, enabled: () => on });
  // the setting goes off between the list and the claim
  let calls = 0;
  const c = watcher(dir, {
    look: () => ({ ok: true, events }),
    validate: async (t) => t,
    enabled: () => (calls++ < 2 ? true : false),
  });
  await c.w.tick();
  assert.deepEqual(c.fired, []);
  on = false;
  await b.w.tick();
  assert.equal(b.looks(), 0, 'schedules off: no look at all');
  on = true;
  await b.w.tick();
  assert.deepEqual(b.fired, ['k1']);
});

test('a run that fails to start is said, and its event is not run again', async () => {
  const dir = tmp();
  const events: any[] = [];
  let tries = 0;
  const a = watcher(dir, {
    look: () => ({ ok: true, events }),
    fire: async () => {
      tries++;
      throw new Error('Codex isn’t available');
    },
  });
  await a.w.tick();
  events.unshift(ev(1));
  await a.w.tick();
  await a.w.tick();
  assert.equal(tries, 1);
  const s = await a.ledger.triggerStatus('task-1');
  assert.equal(s.runError, 'The run for “event 1” didn’t start: Codex isn’t available', 'kept until a run starts');
  assert.equal(s.error, null, 'the looks themselves work');
  assert.match(a.lines[0], /didn’t start: Codex isn’t available/);
});

test('a failed look of one task is logged and the others still run; a failed list is the tick’s', async () => {
  const dir = tmp();
  const ledger = new RunLedger({ dir });
  const lines: string[] = [];
  const w = createTriggerWatcher({
    list: async () => [task()],
    sources: { github: async () => Promise.reject('down'), linear: async () => ({ ok: true, events: [] }) },
    ledger: {
      seen: (i, k) => ledger.seen(i, k),
      claimEvent: (i, k, f) => ledger.claimEvent(i, k, f),
      setStatus: (i, p) => ledger.setTriggerStatus(i, p),
      status: (i) => ledger.triggerStatus(i),
      forgetEvent: (i, k) => ledger.forgetEvent(i, k),
    },
    fire: async () => {},
    log: (l) => lines.push(l),
  });
  await w.tick();
  assert.deepEqual(lines, ['triggered task task-1: a look failed: down']);
  const broken = createTriggerWatcher({
    list: async () => {
      throw new Error('store unreadable');
    },
    sources: { github: async () => ({ ok: true, events: [] }), linear: async () => ({ ok: true, events: [] }) },
    ledger: {
      seen: async () => false,
      claimEvent: async () => null,
      setStatus: async () => {},
      status: async () => ({}),
      forgetEvent: async () => {},
    },
    fire: async () => {},
  });
  await assert.rejects(broken.tick(), /store unreadable/);
  // with no logger, a failed look is still survived
  const quiet = createTriggerWatcher({
    list: async () => [task()],
    sources: { github: async () => Promise.reject(new Error('down')), linear: async () => ({ ok: true, events: [] }) },
    ledger: {
      seen: async () => false,
      claimEvent: async () => null,
      setStatus: async () => {},
      status: async () => ({}),
      forgetEvent: async () => {},
    },
    fire: async () => {},
  });
  await quiet.tick();
  await broken.tick().catch(() => {});
});

test('start looks now and on an interval no shorter than the minimum, and stops', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    let looks = 0;
    const lines: string[] = [];
    const w = createTriggerWatcher({
      list: async () => {
        looks++;
        if (looks === 2) throw new Error('flaky');
        if (looks === 3) throw 'plain';
        return [];
      },
      sources: { github: async () => ({ ok: true, events: [] }), linear: async () => ({ ok: true, events: [] }) },
      ledger: {
        seen: async () => false,
        claimEvent: async () => null,
        setStatus: async () => {},
        status: async () => ({}),
        forgetEvent: async () => {},
      },
      fire: async () => {},
      pollMs: 1,
      log: (l) => lines.push(l),
    });
    const stop = w.start();
    await new Promise((r) => setImmediate(r));
    assert.equal(looks, 1);
    mock.timers.tick(MIN_POLL_MS - 1);
    await new Promise((r) => setImmediate(r));
    assert.equal(looks, 1);
    mock.timers.tick(1);
    await new Promise((r) => setImmediate(r));
    assert.equal(looks, 2);
    assert.deepEqual(lines, ['triggers: a look failed: flaky']);
    mock.timers.tick(MIN_POLL_MS);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(lines, ['triggers: a look failed: flaky', 'triggers: a look failed: plain']);
    stop();
    mock.timers.tick(MIN_POLL_MS);
    await new Promise((r) => setImmediate(r));
    assert.equal(looks, 3);
  } finally {
    mock.timers.reset();
  }
});

test('the ledger keeps events by a hash of their key, a run an event started apart from scheduled times, and the watch’s status', async () => {
  const dir = tmp();
  const ledger = new RunLedger({ dir, by: { pid: 7 }, now: () => 500 });
  assert.equal(await ledger.seen('t', 'a/b:c'), false);
  assert.deepEqual(await ledger.claimEvent('t', 'a/b:c', { status: 'claimed' }), {
    key: 'a/b:c',
    claimedAt: 500,
    by: { pid: 7 },
    status: 'claimed',
  });
  assert.equal(await ledger.claimEvent('t', 'a/b:c', {}), null);
  assert.equal(await ledger.seen('t', 'a/b:c'), true);
  const at = await ledger.recordEvent('t', { harness: 'codex', event: { what: 'w', url: 'u' } });
  assert.equal(at, -500);
  assert.equal(await ledger.recordEvent('t', {}), -501, 'two in one millisecond keep apart');
  assert.equal(await ledger.latest('t'), 0, 'an event run never advances the scheduler’s last handled time');
  await ledger.update('t', at, { status: 'started', chatId: 'c1' });
  const [, run] = await ledger.list('t');
  assert.deepEqual(
    { status: run.status, chatId: run.chatId, event: run.event, scheduledFor: run.scheduledFor },
    {
      status: 'started',
      chatId: 'c1',
      event: { what: 'w', url: 'u' },
      scheduledFor: 500,
    },
  );
  assert.deepEqual(await ledger.triggerStatus('t'), {});
  await ledger.setTriggerStatus('t', { checkedAt: 1 });
  await ledger.setTriggerStatus('t', { error: 'x' });
  assert.deepEqual(await ledger.triggerStatus('t'), { checkedAt: 1, error: 'x' });
  // a task folder that is not a folder: the ledger can't tell, so it says so
  fs.writeFileSync(path.join(dir, 'blocked'), '');
  await assert.rejects(ledger.seen('blocked', 'k'), /ENOTDIR/);
  await assert.rejects(ledger.claimEvent('blocked', 'k', {}), /ENOTDIR|EEXIST/);
  // an events folder it may not write to: the claim fails, it is not taken as someone else's
  await ledger.claimEvent('ro', 'first', {});
  const events = path.dirname(ledger.eventFile('ro', 'first'));
  fs.chmodSync(events, 0o500);
  try {
    await assert.rejects(ledger.claimEvent('ro', 'second', {}), /EACCES|EPERM/);
  } finally {
    fs.chmodSync(events, 0o700);
  }
  // a link the file system refuses is a failure, and leaves nothing behind
  const link = mock.method(fs.promises, 'link', async () => {
    throw Object.assign(new Error('links refused'), { code: 'EPERM' });
  });
  try {
    await assert.rejects(ledger.claimEvent('t', 'linkless', {}), /links refused/);
  } finally {
    link.mock.restore();
  }
  assert.deepEqual(
    fs.readdirSync(path.dirname(ledger.eventFile('t', 'x'))).filter((f) => f.endsWith('.tmp')),
    [],
  );
  await ledger.forget('t');
  assert.equal(await ledger.seen('t', 'a/b:c'), false, 'a deleted task forgets its events');
});

test('an item every whole look has missed for a while is forgotten, so its coming back (a review asked again) runs again', async () => {
  const dir = tmp();
  let look: any = { ok: true, complete: true, events: [] };
  let at = 1000;
  const a = watcher(dir, { look: () => look, now: () => at });
  await a.w.tick();
  look = { ok: true, complete: true, events: [ev(1)] };
  await a.w.tick();
  assert.deepEqual(a.fired, ['k1']);
  // gone for less than FORGET_MS (a search index that lags, two MoPilots looking seconds apart): back is not new
  look = { ok: true, complete: true, events: [] };
  at += 1000;
  await a.w.tick();
  at += FORGET_MS - 2000;
  await a.w.tick();
  look = { ok: true, complete: true, events: [ev(1)] };
  await a.w.tick();
  assert.deepEqual(a.fired, ['k1']);
  // a look that didn't read every match says nothing of what left
  look = { ok: true, complete: false, events: [] };
  at += FORGET_MS * 2;
  await a.w.tick();
  look = { ok: true, complete: true, events: [ev(1)] };
  await a.w.tick();
  assert.deepEqual(a.fired, ['k1']);
  // missed by every whole look for FORGET_MS: reviewed, then asked again
  look = { ok: true, complete: true, events: [] };
  await a.w.tick();
  at += FORGET_MS;
  await a.w.tick();
  assert.equal(await a.ledger.seen('task-1', 'k1'), false);
  look = { ok: true, complete: true, events: [ev(1)] };
  await a.w.tick();
  assert.deepEqual(a.fired, ['k1', 'k1']);
});

test('an event its source dates before the watch began is not new; a task in a native app’s store is not watched', async () => {
  const dir = tmp();
  let events: any[] = [];
  const a = watcher(dir, { look: () => ({ ok: true, complete: true, events }) });
  await a.w.tick();
  events = [
    { ...ev(1), at: 10 },
    { ...ev(2), at: 11 },
  ];
  await a.w.tick();
  assert.deepEqual(a.fired, ['k2'], 'a check that failed at the watch’s start or before is old');
  assert.equal(await a.ledger.seen('task-1', 'k1'), true);
  const b = watcher(tmp(), { look: () => ({ ok: true, events: [] }), tasks: () => [task({ native_app: 'codex-app' })] });
  await b.w.tick();
  assert.equal(b.looks(), 0);
});

test('a watch with no trigger_from counts from when the task was made, or from the start', async () => {
  for (const [over, fires] of [
    [{ trigger_from: undefined }, ['k2']],
    [{ trigger_from: undefined, created_at: undefined }, ['k1', 'k2']],
  ] as const) {
    let events: any[] = [];
    const a = watcher(tmp(), { look: () => ({ ok: true, events }), tasks: () => [task(over)] });
    await a.w.tick();
    events = [
      { ...ev(1), at: 1 },
      { ...ev(2), at: 2 },
    ];
    await a.w.tick();
    assert.deepEqual(a.fired.sort(), [...fires]);
  }
});
