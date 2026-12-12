// The quiet relay reopen: a close under an online pair is reopened, a relay that accepts and drops again and again is shown as lost, and the reopen sends what a lost socket left queued.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRelayReopen, MAX_QUIET_REOPENS, QUIET_WINDOW_MS } from '../mobile/src/relayReopen.ts';
import { Unreachable } from '../mobile/src/reconnect.ts';

const HELLO = { pairs: [{ pair: 'p1', joined: true, peerOnline: true }] };

function rig(over: { pair?: string | null; presence?: string; hello?: unknown } = {}) {
  let at = 0;
  const log: string[] = [];
  const reopen = createRelayReopen({
    pair: () => (over.pair === undefined ? 'p1' : over.pair),
    generation: () => 1,
    connect: async () => (log.push('connect'), over.hello ?? HELLO),
    begin: () => log.push('begin'),
    hello: () => (log.push('hello'), over.presence ?? 'online'),
    flush: (pair) => log.push(`flush ${pair}`),
    now: () => at,
  });
  return { reopen, log, advance: (ms: number) => (at += ms) };
}

test('a close under an online pair is reopened quietly, a close with no pair in use is not', () => {
  assert.equal(rig().reopen.quietClose(), true);
  assert.equal(rig({ pair: null }).reopen.quietClose(), false);
});

test('a relay that keeps closing is shown as lost after a few quiet reopens, and is trusted again after a quiet while', () => {
  const { reopen, advance } = rig();
  for (let i = 0; i < MAX_QUIET_REOPENS; i++) assert.equal(reopen.quietClose(), true);
  assert.equal(reopen.quietClose(), false);
  advance(QUIET_WINDOW_MS);
  assert.equal(reopen.quietClose(), true);
});

test('a reopen reads the hello and sends what waits, once connected', async () => {
  const { reopen, log } = rig();
  assert.equal(await reopen.reopen(1), HELLO);
  assert.deepEqual(log, ['begin', 'connect', 'hello', 'flush p1']);
});

test('a reopen whose computer is away sends nothing and is unreachable', async () => {
  const { reopen, log } = rig({ presence: 'offline' });
  await assert.rejects(reopen.reopen(1), Unreachable);
  assert.ok(!log.some((l) => l.startsWith('flush')));
});

test('a reopen with no pair in use only connects', async () => {
  const { reopen, log } = rig({ pair: null });
  await reopen.reopen(1);
  assert.deepEqual(log, ['connect']);
});

test('a pair the hello no longer lists is unreachable, whatever presence is still remembered', async () => {
  const { reopen, log } = rig({ hello: { pairs: [] } });
  await assert.rejects(reopen.reopen(1), Unreachable);
  assert.ok(!log.some((l) => l.startsWith('flush')));
});
