// Whose turn a Codex thread's unfinished newest turn is when a chat opens (src/store/codexOpen.ts): another client's, or one MoPilot's own end cut off.
import { test, mock, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, impl, flush, bootImpls } from './support/store-harness.ts';

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store: S, sessions } = await loadStore();
const st = () => S.useStore.getState();
const set = S.useStore.setState;
const serverTurn = (id: string, o: any = {}) => ({
  id,
  status: 'completed',
  items: [],
  startedAt: 1,
  completedAt: 2,
  durationMs: 1000,
  error: null,
  ...o,
});
const session = (id: string, o: any) =>
  sessions.useSessions.setState((s) => ({ sessions: { ...s.sessions, [id]: { ...sessions.sessionOf(id), rev: 1, ...o } } }));

before(async () => {
  bootImpls();
  await S.boot();
  await flush();
  impl['session.snapshot'] = async () => null;
});

test("a turn without an end is another client's only while it is the newest, freshly written and not the one MoPilot cut off", async () => {
  const cut = (id: string) => serverTurn(id, { status: 'interrupted', completedAt: null, durationMs: null });
  const seconds = Math.floor(Date.now() / 1000);
  const open = async (id: string, data: any[], updatedAt: number, live: object = {}) => {
    impl['api.threadRead'] = async () => ({ thread: { id, path: `/r/${id}.jsonl`, updatedAt } });
    impl['api.threadTurns'] = async () => ({ data, nextCursor: null });
    set({ route: { name: 'thread', id } as any });
    session(id, live);
    await S.openThread(id);
    await flush();
    return [st().elsewhere[id]?.running ?? false, st().runtime[id].turns.at(-1)!.status];
  };
  assert.deepEqual(await open('o1', [cut('t1')], seconds), [true, 'inProgress']);
  assert.deepEqual(await open('o2', [cut('t1')], seconds, { cutOffTurn: 't1' }), [false, 'interrupted']);
  assert.deepEqual(await open('o3', [cut('t1')], seconds - 600), [false, 'interrupted'], 'cut off long ago');
  assert.deepEqual(await open('o4', [serverTurn('t2'), cut('t1')], seconds), [false, 'completed']);
  // the poll finds the fresh one still going: nobody is told that it finished
  mock.timers.tick(4000);
  await flush();
  assert.deepEqual(st().toasts, []);
  // off screen, none of them is followed any more
  set({ route: { name: 'home' } as any });
  mock.timers.tick(4000);
  await flush();
});
