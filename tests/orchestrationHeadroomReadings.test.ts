// How long a usage figure holds a linked session (electron/session/orchestration/headroom.cjs): readings that age and the reads tried on them, what each identity driver says of their time, and the user's "Start now".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import './support/dom.ts';
import { tick } from './support/async-scenarios.ts';
import { fakeTimers, held, low, full, out } from './support/orchestration-headroom.ts';

const require = createRequire(import.meta.url);
const { shortageOf, noteRead, headroomDeps, STALE_MS } = require('../electron/session/orchestration/headroom.cjs');
const { settleDependants, startNow } = require('../electron/session/orchestration/dependants.cjs');
const { LoginMarks } = require('../electron/identity/contract/loginMarks.cjs');
const { ClaudeDriver } = require('../electron/identity/drivers/claude.cjs');
const { CodexDriver } = require('../electron/identity/drivers/codex.cjs');
const { AcpDriver } = require('../electron/identity/drivers/acp.cjs');
const { BasicUsageService } = require('../electron/harness/planUsage/index.cjs');

/** The clock moved by hand, for readings that age. */
function movingClock() {
  let at = 1_000_000;
  const timers = fakeTimers(() => at);
  return { timers, now: () => at, pass: (ms: number) => void (at += ms) };
}

test('a low figure expires only once a read tried when it was old left it as it was: failing reads release the session', async () => {
  const time = movingClock();
  let measured = time.now();
  // a failed read leaves the old figure and its old time behind, and says nothing
  const state = { cap: low as any, refresh: async () => {} };
  const h = held(state, {});
  h.orch.o.now = time.now;
  h.orch.o.quotaReadAt = () => measured;
  const id = (await h.start('API')).chat_id;
  assert.equal(h.journal.data.dependants[id].usage.readAt, measured);
  // age alone releases nothing: after a restart or a sleep nothing has tried to read yet
  time.pass(10 * STALE_MS);
  settleDependants(h.orch);
  assert.ok(h.journal.data.dependants[id]);
  // a read that works moves the time on
  measured = time.now();
  settleDependants(h.orch);
  time.pass(STALE_MS - 1);
  await time.timers.at(-1)!.fn();
  assert.ok(h.journal.data.dependants[id], 'tried while still young enough');
  time.pass(1);
  await time.timers.at(-1)!.fn();
  await tick();
  assert.equal(h.journal.data.dependants[id], undefined);
  assert.equal(h.sentTo(id).length, 1);
  // and the figure that read left behind holds no new one
  assert.equal(shortageOf(h.orch, 'codex'), null);
});

test('out with no known reset expires the same way; a known reset holds until it passes, however old the reading', () => {
  const time = movingClock();
  const o: any = { headroomHold: () => true, quota: () => out, quotaReset: () => null, now: time.now };
  const orch = { o };
  const first = shortageOf(orch, 'codex')!;
  assert.deepEqual(first, { harness: 'codex', left: 0, until: null, readAt: time.now() });
  time.pass(STALE_MS);
  assert.ok(shortageOf(orch, 'codex', first), 'nothing tried yet');
  noteRead(orch, ['acp:kimi'], time.now());
  assert.ok(shortageOf(orch, 'codex', first), 'another harness’s read is not this one’s');
  noteRead(orch, ['codex'], time.now());
  assert.equal(shortageOf(orch, 'codex', first), null, 'with no reading time it ages from when it first held');
  o.quotaReset = () => time.now() + 10;
  o.quotaReadAt = () => 0;
  assert.deepEqual(shortageOf(orch, 'codex'), { harness: 'codex', left: 0, until: time.now() + 10 });
  o.quota = () => low;
  assert.equal(shortageOf(orch, 'codex'), null);
});

test('each driver says when its figure was read, and the oldest of the plan logins counts', () => {
  const marks = new LoginMarks();
  assert.equal(marks.readAt('a'), null);
  marks.seen({ login: true }, 'a', 4, 500);
  assert.equal(marks.readAt('a'), 500);
  marks.seen({ login: true }, 'a', 4, undefined, 700);
  assert.equal(marks.readAt('a'), 700);
  marks.seen({ login: true }, 'a', 4);
  assert.equal(marks.readAt('a'), 700);
  marks.usage({ login: true }, 'b', { status: 'allowed', utilization: 0.5, rateLimitType: 'five_hour' }, 900);
  assert.equal(marks.readAt('b'), 900);
  const claude = new ClaudeDriver({
    accounts: () => null,
    keyInfo: () => null,
    gatewaySet: () => false,
    readUsage: async () => '',
    marks: () => marks,
  });
  assert.deepEqual([claude.readAt('a'), claude.readAt('none'), new ClaudeDriver({} as any).readAt('a')], [700, null, null]);
  const codex = new CodexDriver({ get: (id: string) => (id === 'a' ? { limits: { at: 800 } } : undefined) } as any);
  assert.deepEqual([codex.readAt('a'), codex.readAt('b')], [800, null]);
  const basic = new BasicUsageService({ list: () => [] });
  assert.equal(basic.readAt('kimi'), null);
  basic.entries.set('kimi', { at: 0 });
  assert.equal(basic.readAt('kimi'), null);
  basic.entries.set('kimi', { at: 600 });
  const acp = new AcpDriver({ list: () => [], readAt: (id: string) => basic.readAt(id) });
  assert.deepEqual([acp.readAt('kimi'), new AcpDriver({ list: () => [] }).readAt('kimi')], [600, null]);

  const instances = [
    { account: 'a', status: 'ok', billing: 'subscription' },
    { account: 'b', status: 'ok', billing: 'subscription' },
    { account: 'key', status: 'ok', billing: 'apiKey' },
    { account: 'old', status: 'signedOut', billing: 'subscription' },
    { account: 'none', status: 'ok', billing: 'subscription' },
  ];
  const at: Record<string, number> = { a: 700, b: 300, key: 1, old: 2 };
  const identity = { instances: () => instances, driver: () => ({ readAt: (id: string) => at[id] ?? null }) };
  const deps = headroomDeps(
    { identity },
    () => true,
    () => null,
  );
  assert.equal(deps.quotaReadAt('codex'), 300);
  assert.equal(deps.quotaReadAt('nonsense'), null);
  assert.equal(
    headroomDeps(
      {},
      () => true,
      () => null,
    ).quotaReadAt('codex'),
    null,
  );
  const one = {
    instances: () => [
      { account: 'kimi', status: 'ok', billing: 'harness' },
      { account: 'qwen', status: 'ok', billing: 'harness' },
    ],
    driver: () => ({ readAt: (id: string) => (id === 'kimi' ? 9 : 1) }),
  };
  assert.equal(
    headroomDeps(
      { identity: one },
      () => true,
      () => null,
    ).quotaReadAt('acp:kimi'),
    9,
  );
  assert.equal(
    headroomDeps(
      { identity: { instances: () => instances, driver: () => undefined } },
      () => true,
      () => null,
    ).quotaReadAt('codex'),
    null,
  );
});

test('a login out until a reset ahead does not age the others, and a folded login’s older figure counts', () => {
  const instances = [
    { account: 'a', status: 'ok', billing: 'subscription' },
    { account: 'b', status: 'ok', billing: 'subscription', limited: true, limitedUntil: Date.now() + 60_000 },
  ];
  const identity = { instances: () => instances, driver: () => ({ readAt: (id: string) => (id === 'a' ? 700 : 300) }) };
  assert.equal(
    headroomDeps(
      { identity },
      () => true,
      () => null,
    ).quotaReadAt('codex'),
    700,
  );
  const marks = { readAt: (id: string) => ({ a: 900, old: 100 })[id as 'a'] ?? null };
  const view = () => ({ same: { old: 'a', other: 'z' } });
  const folded = new ClaudeDriver({ accounts: () => ({ view }), marks: () => marks } as any);
  assert.equal(folded.readAt('a'), 100);
});

test('"Start now" makes a session waiting for usage the user’s: it starts and does not wait for usage again', async () => {
  fakeTimers();
  const h = held({ cap: low });
  const id = (await h.start('API')).chat_id;
  startNow(h.orch, id);
  await tick();
  assert.equal(h.journal.data.dependants[id], undefined);
  assert.equal(h.sentTo(id).length, 1);
  assert.throws(
    () => startNow(h.orch, id),
    (e: any) => e.code === 'not_waiting',
  );
  // one that waits for another session is not waiting for usage: there is nothing to start now
  const first = (await h.start('DOCS')).chat_id;
  const second = (await h.start('NEXT', { after: [first] })).chat_id;
  assert.throws(
    () => startNow(h.orch, second),
    (e: any) => e.code === 'not_waiting',
  );
});

test('an agent’s start_session cannot mark itself the user’s, or pass for a hand-off', async () => {
  fakeTimers();
  const h = held({ cap: low });
  const r = await h.start('API', { byUser: true, by_user: true, initiation: 'user_asked' });
  assert.equal(r.status, 'waiting');
  assert.equal(h.journal.data.dependants[r.chat_id].byUser, undefined);
  // a hand-off is never held, so it is not a word an agent's start_session may say: only the hand-off tool makes one
  const before = Object.keys(h.journal.data.dependants);
  await assert.rejects(
    async () => h.start('DOCS', { initiation: 'hand_off', byUser: true }),
    (e: any) => e.code === 'invalid_initiation',
  );
  assert.deepEqual(Object.keys(h.journal.data.dependants), before);
  assert.deepEqual(Object.keys(h.journal.data.children), before);
});

test('Start now under a waiting card asks main once, and says why when it cannot', async (t) => {
  const { mount, click, flush } = await import('./support/harness-ui-kit.ts');
  const { createElement } = await import('react');
  const { useFakeNative } = await import('./support/ports/native.ts');
  const asked: unknown[][] = [];
  let fail = false;
  useFakeNative(t, {
    orchestration: {
      child: async (...a: unknown[]) => {
        asked.push(a);
        if (fail) throw new Error('gone');
      },
    },
  });
  const { StartNow } = await import('../src/components/thread/StartNow.tsx');
  const v = await mount(createElement(StartNow, { chatId: 'c1' }));
  await click(v.host.querySelector('button'));
  await flush();
  fail = true;
  await click(v.host.querySelector('button'));
  await flush();
  assert.deepEqual(asked, [
    ['c1', 'startNow'],
    ['c1', 'startNow'],
  ]);
  assert.equal(v.host.querySelector('button')!.disabled, false);
  await v.unmount();
});

test('a card whose Start failed and is open again is no longer the user’s click', async () => {
  fakeTimers();
  const h = held({ cap: full });
  const p = await h.start('OFFER', { initiation: 'own_initiative' });
  const usable = h.orch.o.usable;
  h.orch.o.usable = async () => false;
  await assert.rejects(h.orch.act(p.task_id, 'start', null));
  assert.equal(h.journal.data.proposals[p.task_id].status, 'open');
  assert.equal(h.journal.data.proposals[p.task_id].byUser, undefined);
  h.orch.o.usable = usable;
});
