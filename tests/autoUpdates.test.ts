// electron/harness/autoUpdates.cjs: "Update by itself" waits for the agent's chats, runs once per version, and one at a time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { AutoUpdates } = createRequire(import.meta.url)('../electron/harness/autoUpdates.cjs');

function rig(kinds = ['claude']) {
  const timers: (() => void)[] = [];
  const launched: string[] = [];
  const busy: Record<string, number> = {};
  const u: any = {
    infos: new Map(kinds.map((k) => [k, { updatable: true, latest: '2.0.0', state: 'idle', waitingFor: 0 }])),
    methods: new Map(kinds.map((k) => [k, { argv: ['npm'] }])),
    pending: new Map(),
    refused: 'busy',
    failed: [] as string[],
    failedStart: (k: string) => u.failed.push(k),
    waits: new Map(),
    all: null,
    accepts: true,
    o: {
      runs: { closed: false },
      busyChats: (k: string) => Array(busy[k] ?? 0).fill({}),
      timers: { setTimeout: (f: () => void) => timers.push(f), clearTimeout() {} },
    },
    set: (k: string, patch: object) => u.infos.set(k, { ...u.infos.get(k), ...patch }),
    launch: (k: string) => (u.accepts && launched.push(k), { ok: u.accepts, error: u.refused }),
  };
  return { u, auto: new AutoUpdates(u), timers, launched, busy, state: (k = 'claude') => u.infos.get(k).state };
}

test('it waits while a chat of the agent runs, then updates once for that version', () => {
  const r = rig();
  r.busy.claude = 2;
  r.auto.choose(['claude']);
  assert.deepEqual([r.state(), r.u.infos.get('claude').waitingFor, r.launched], ['waiting', 2, []]);
  r.busy.claude = 0;
  r.timers.pop()!();
  assert.deepEqual(r.launched, ['claude']);
  // a failed or unchanged update is not run again for the same version
  r.auto.step();
  assert.equal(r.launched.length, 1);
  r.u.set('claude', { latest: '2.1.0' });
  r.auto.step();
  assert.equal(r.launched.length, 2);
});

test('only what can be updated, only for chosen agents, and one at a time', () => {
  const r = rig(['claude', 'codex', 'acp:x']);
  r.u.set('claude', { updatable: false });
  r.u.methods.set('codex', { argv: null });
  r.auto.choose(['claude', 'codex', 'acp:gone']);
  assert.deepEqual([r.launched, r.timers.length], [[], 0]);
  r.u.waits.set('acp:x', 1);
  r.auto.choose(['acp:x']);
  assert.deepEqual(r.launched, []);
  r.u.waits.clear();
  r.u.pending.set('codex', {});
  r.auto.step();
  r.u.pending.clear();
  r.u.all = { running: true };
  r.auto.step();
  r.u.all = null;
  r.u.o.runs.closed = true;
  r.auto.step();
  assert.deepEqual(r.launched, []);
  r.u.o.runs.closed = false;
  r.auto.step();
  assert.deepEqual(r.launched, ['acp:x']);
});

test('a busy terminal is tried again', () => {
  const r = rig();
  r.u.accepts = false;
  r.auto.choose(['claude']);
  assert.equal(r.timers.length, 1);
  r.u.accepts = true;
  r.timers.pop()!();
  assert.deepEqual(r.launched, ['claude']);
});

test('cancelling a wait leaves that version alone; choosing otherwise or losing the update ends it', () => {
  const r = rig();
  assert.equal(r.auto.cancel('claude'), false);
  r.busy.claude = 1;
  r.auto.choose(['claude']);
  assert.equal(r.auto.cancel('claude'), true);
  r.auto.step();
  assert.equal(r.state(), 'idle');

  const s = rig();
  s.busy.claude = 1;
  s.auto.choose(['claude']);
  s.auto.choose([]);
  assert.equal(s.state(), 'idle');
  s.auto.choose(['claude']);
  s.u.set('claude', { updatable: false });
  s.auto.step();
  assert.equal(s.state(), 'idle');

  const c = rig();
  c.u.infos.delete('claude');
  c.auto.held.add('claude');
  c.auto.tried.set('claude', null);
  assert.equal(c.auto.cancel('claude'), true);
});

test('a version cancelled or failed is tried again once the agent is set to update by itself again', () => {
  const r = rig();
  r.busy.claude = 1;
  r.auto.choose(['claude']);
  r.auto.cancel('claude');
  r.busy.claude = 0;
  r.auto.choose(['claude']);
  assert.deepEqual(r.launched, []);
  r.auto.choose([]);
  r.auto.choose(['claude']);
  assert.deepEqual(r.launched, ['claude']);
});

test('an updater that cannot start is said once and not spawned again; a busy terminal ends the wait shown', () => {
  const r = rig();
  r.u.accepts = false;
  r.u.refused = 'spawn';
  r.busy.claude = 1;
  r.auto.choose(['claude']);
  r.busy.claude = 0;
  r.timers.length = 0;
  r.auto.step();
  assert.deepEqual([r.u.failed, r.timers.length, r.state(), r.auto.held.size], [['claude'], 0, 'idle', 0]);
  r.auto.step();
  assert.deepEqual(r.u.failed, ['claude']);

  const s = rig();
  s.u.accepts = false;
  s.busy.claude = 1;
  s.auto.choose(['claude']);
  s.busy.claude = 0;
  s.auto.step();
  assert.deepEqual([s.state(), s.u.failed], ['idle', []]);
});
