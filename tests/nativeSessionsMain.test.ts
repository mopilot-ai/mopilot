// The Mac's list of the sessions people started outside MoPilot on each machine (electron/host/nativeSessions.cjs, #5576 Phase 4): a machine's Host is asked for native rows only while a window shows its group and only when it offers the native features; a group folded, a window hidden or closed, or the flag off stops the watch; a machine that went offline keeps its last list; a failed list is read again on Try again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useFakeClock } from './support/ports/clock.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { createNativeSessions, MAX_SHOWN } = require('../electron/host/nativeSessions.cjs');
const { RETRY_MS } = require('../electron/host/chatIndex.cjs');

const NATIVE = ['chatList', 'chatPaging', 'chatEvents', 'nativeList', 'nativeEvents', 'nativeRead'];
const nrow = (n: number, o: object = {}) => ({
  chatId: `native:claude:s${n}`,
  title: `session ${n}`,
  harness: 'claude',
  createdAt: n,
  updatedAt: n * 1000,
  epoch: 0,
  rev: 1,
  state: 'unknown',
  origin: 'native',
  readOnly: true,
  folder: `/p${n}`,
  ...o,
});

type Opts = { features?: string[]; rows?: any[]; notes?: any[]; fail?: () => boolean; flag?: () => boolean; allowed?: () => boolean };
function rig(o: Opts = {}) {
  const machines = [
    { id: 'm1', status: 'online', repositoryScope: 'k1' },
    { id: 'm2', status: 'online', repositoryScope: 'k2' },
  ];
  const calls: [string, string, any][] = [];
  const sessions: { id: string; onEvent: (e: any) => void; closed: number }[] = [];
  const changes: number[] = [];
  const reported: unknown[] = [];
  let flag = true;
  const sessionsApi = createNativeSessions({
    service: () => ({
      list: () => ({ machines }),
      session: async (id: string, onEvent: (e: any) => void) => {
        const s = { id, onEvent, closed: 0 };
        sessions.push(s);
        return {
          close: () => void s.closed++,
          call: async (method: string, params: any) => {
            calls.push([id, method, params]);
            if (method === 'host.hello')
              return { protocol: { minor: 1, floor: 1 }, features: o.features ?? NATIVE, capabilities: {}, moved: [] };
            if (method === 'host.chats.watch') return { watching: true, at: 0, generation: 'g1' };
            if (method === 'host.chats') {
              if (o.fail?.()) throw new Error('the list failed');
              return {
                // a Host's own chat in the answer is the other index's: never a native row here
                chats: [...(o.rows ?? [nrow(1), nrow(2)]), { ...nrow(9), chatId: 'claude:own' }],
                at: 0,
                generation: 'g1',
                ...(o.notes ? { native: { notes: o.notes } } : {}),
              };
            }
            if (method === 'host.native.read') return { items: [{ t: 'user', turnId: 't1', text: params.chatId }], end: 'e1' };
            throw new Error(`unexpected ${method}`);
          },
        };
      },
    }),
    allowed: o.allowed ?? (() => true),
    flagOn: o.flag ?? (() => flag),
    onChange: () => changes.push(1),
    report: (e: unknown) => reported.push(e),
    turns: (items: any[]) => items,
  });
  return {
    api: sessionsApi,
    machines,
    calls,
    sessions,
    changes,
    reported,
    setFlag: (v: boolean) => (flag = v),
    state: (id: string) => sessionsApi.snapshot().find((e: any) => e.machineId === id)?.state,
    rows: (id: string) =>
      sessionsApi
        .snapshot()
        .find((e: any) => e.machineId === id)
        ?.rows.map((r: any) => r.chatId) ?? [],
    asked: (id: string) => calls.filter((c) => c[0] === id).map((c) => c[1]),
  };
}

test('nothing is asked until a window shows a machine; then only that machine, for native rows and their events', async (t) => {
  const clock = useFakeClock(t, 0);
  const r = rig({ notes: [{ family: 'codex', reason: 'not_started', words: "Codex isn't running on m1." }, { nope: 1 }] });
  r.api.sync();
  assert.equal(r.sessions.length, 0, 'no window shows a machine: no Host is dialled');
  assert.deepEqual(r.api.snapshot(), []);
  r.api.show('w1', ['m1']);
  await waitFor(() => r.state('m1') === 'ready', 'the list');
  assert.deepEqual(r.asked('m1'), ['host.hello', 'host.chats.watch', 'host.chats']);
  assert.deepEqual(r.calls[1][2], { native: true }, 'the watch asks for native rows');
  assert.equal(r.calls[2][2].origin, 'native');
  assert.deepEqual(r.asked('m2'), [], 'a machine no window shows is never asked');
  assert.deepEqual(r.rows('m1'), ['native:claude:s2', 'native:claude:s1'], "newest first; the Host's own chat is not one");
  assert.deepEqual(r.api.snapshot()[0].notes, [{ family: 'codex', reason: 'not_started', words: "Codex isn't running on m1." }]);
  clock.advance(200);
  assert.ok(r.changes.length > 0, 'the windows hear of it');
  // an event of a native row applies; an event of a Host chat on the same watch does not
  r.sessions[0].onEvent({ event: 'chats', op: 'upsert', kind: 'changed', seq: 1, generation: 'g1', chat: nrow(3) });
  r.sessions[0].onEvent({ event: 'chats', op: 'upsert', kind: 'changed', seq: 2, generation: 'g1', chat: { ...nrow(4), chatId: 'c4' } });
  assert.deepEqual(r.rows('m1'), ['native:claude:s3', 'native:claude:s2', 'native:claude:s1']);
});

test('folding the group, hiding or closing the window stops the watch and keeps the last list; another window still showing keeps it open', async (t) => {
  useFakeClock(t, 0);
  const r = rig();
  r.api.show('w1', ['m1']);
  r.api.show('w2', ['m1', 'm2']);
  await waitFor(() => r.state('m1') === 'ready' && r.state('m2') === 'ready', 'both lists');
  const m1 = r.sessions.find((s) => s.id === 'm1')!;
  const m2 = r.sessions.find((s) => s.id === 'm2')!;
  r.api.show('w2', ['m1']);
  assert.equal(m2.closed, 1, 'w2 folded m2: its watch stops');
  assert.equal(r.state('m2'), 'stale');
  assert.deepEqual(r.rows('m2'), ['native:claude:s2', 'native:claude:s1'], 'its last list stays');
  assert.equal(m1.closed, 0, 'm1 is still shown by both');
  r.api.show('w1', 'not a list');
  assert.equal(m1.closed, 0, 'w2 still shows m1');
  r.api.show('w2', []);
  assert.equal(m1.closed, 1, 'no window shows m1 now');
  assert.equal(r.sessions.length, 2, 'nothing is dialled again');
  // a window says at most MAX_SHOWN machines; ids that are not ids are left out
  r.api.show(
    'w3',
    [...Array(MAX_SHOWN + 5)].map((_, i) => (i === 0 ? 'm1' : i === 1 ? 7 : `x${i}`)),
  );
  await waitFor(() => r.sessions.length === 3, 'm1 again');
});

test('a machine that is offline is never dialled and keeps the rows it last listed', async (t) => {
  useFakeClock(t, 0);
  const r = rig();
  r.api.show('w', ['m1']);
  await waitFor(() => r.state('m1') === 'ready', 'the list');
  r.machines[0].status = 'offline';
  r.api.sync();
  assert.equal(r.state('m1'), 'stale');
  assert.deepEqual(r.rows('m1'), ['native:claude:s2', 'native:claude:s1']);
  assert.equal(r.sessions[0].closed, 1);
  r.api.show('w', ['m1']);
  assert.equal(r.sessions.length, 1, 'shown again while offline: still not dialled');
});

test('a Host without the native features is never asked for native rows', async (t) => {
  useFakeClock(t, 0);
  for (const features of [
    ['chatList', 'chatPaging', 'chatEvents'],
    ['chatList', 'chatPaging', 'chatEvents', 'nativeList'],
  ]) {
    const r = rig({ features });
    r.api.show('w', ['m1']);
    await waitFor(() => r.state('m1') === 'unsupported', 'refused');
    assert.deepEqual(r.asked('m1'), ['host.hello'], features.join());
    assert.deepEqual(r.rows('m1'), []);
  }
});

test('with the flag off or Host access closed nothing is asked, listed or read; turning it off drops what was kept', async (t) => {
  useFakeClock(t, 0);
  const off = rig({ flag: () => false });
  off.api.show('w', ['m1']);
  assert.equal(off.sessions.length, 0);
  assert.deepEqual(off.api.snapshot(), []);
  await assert.rejects(off.api.read('m1', 'native:claude:s1'), { code: 'not_allowed' });
  assert.throws(() => off.api.again('m1'), { code: 'not_allowed' });
  const closed = rig({ allowed: () => false });
  closed.api.show('w', ['m1']);
  assert.equal(closed.sessions.length, 0);

  const r = rig();
  r.api.show('w', ['m1']);
  await waitFor(() => r.state('m1') === 'ready', 'the list');
  r.setFlag(false);
  r.api.sync();
  assert.equal(r.sessions[0].closed, 1);
  assert.deepEqual(r.api.snapshot(), []);
  r.setFlag(true);
  assert.deepEqual(r.api.snapshot(), [], 'nothing was kept');
  r.api.dispose();
});

test('Try again reads a failed list at once; on a list that did not fail it does nothing', async (t) => {
  const clock = useFakeClock(t, 0);
  let failing = true;
  const r = rig({ fail: () => failing });
  r.api.show('w', ['m1']);
  await waitFor(() => r.state('m1') === 'failed', 'the failure');
  assert.match(String(r.reported[0]), /the list failed/, 'the failure is reported');
  failing = false;
  r.api.again('m1');
  await waitFor(() => r.state('m1') === 'ready', 'read again');
  const opened = r.sessions.length;
  r.api.again('m1');
  r.api.again('nowhere');
  assert.equal(r.sessions.length, opened, 'a list that did not fail is not read again');
  clock.advance(RETRY_MS[0]);
  assert.equal(r.sessions.length, opened, 'the retry it had waiting was let go');
});

test('reading a session goes to its machine through the reader, with the turns main makes of its items', async (t) => {
  useFakeClock(t, 0);
  const r = rig();
  const got = await r.api.read('m2', 'native:claude:s1');
  assert.deepEqual(got, { turns: [{ t: 'user', turnId: 't1', text: 'native:claude:s1' }], more: false, older: false });
  assert.deepEqual(r.asked('m2'), ['host.hello', 'host.native.read']);
  r.api.dispose();
  r.api.again('m1');
  assert.equal(r.sessions.length, 1, 'a disposed list reads nothing');
});
