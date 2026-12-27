// A compaction main started on its own (a silent turn) marks no unread, is no turn edge and counts no turn; the person's own turn does all three (src/store/silentTurns.ts, notifications.ts).
import { test, mock, beforeEach, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, callsOf, resetAll, flush, listeners, bootImpls, impl } from './support/store-harness.ts';

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store: S, resetState } = await loadStore();
const { useSessions } = await import('../src/store/session/useSession.ts');
const { EMPTY_SESSION } = await import('../src/store/session/sessionState.ts');
const st = () => S.useStore.getState();
const set = S.useStore.setState;
const note = (method: string, params: any) =>
  listeners['codex.onItem']({ kind: 'notification', chatId: params.threadId ?? null, method, params });

before(async () => {
  bootImpls();
  await S.boot();
  await flush();
});
beforeEach(() => {
  resetState();
  resetAll();
  impl['session.snapshot'] = async () => null;
  useSessions.setState({ sessions: {} });
});

const thread = (id: string) => ({ id, name: id, preview: '', updatedAt: 1, recencyAt: 1, turnEdgeAt: 1, turns: [] }) as any;
/** A chat whose last turn edge was long ago, whose `turn` main says is `silent` (or not) while it runs. */
function begin(silent: boolean) {
  set({
    threads: { c: thread('c'), a: thread('a'), b: thread('b') },
    threadOrder: ['a', 'b', 'c'],
    unread: {},
    prefs: { ...st().prefs, shareUsageData: true },
    runtime: { c: { turns: [{ id: 'T', status: 'inProgress', items: [] }], settings: { model: 'm' } } as any },
  });
  useSessions.setState({
    sessions: { c: { ...EMPTY_SESSION, activeTurn: { id: 'T', human: false, compact: true, ...(silent ? { silent: true } : {}) } } as any },
  });
  note('turn/started', { threadId: 'c', turn: { id: 'T', status: 'inProgress', items: [] } });
}
const end = () => note('turn/completed', { threadId: 'c', turn: { id: 'T', status: 'completed', items: [] } });

test("the person's own turn marks the chat unread, counts as a turn edge and is counted", async () => {
  begin(false);
  // the start is a turn edge
  assert.ok(st().threads.c.turnEdgeAt > 1);
  set({ threads: { ...st().threads, c: { ...st().threads.c, turnEdgeAt: 1 } } });
  end();
  await flush();
  assert.equal(st().unread.c, true);
  assert.ok(st().threads.c.turnEdgeAt > 1);
  assert.equal(callsOf('telemetry.shareTurn').length, 1);
});

test('a silent compaction is no turn edge for the chat, unread unmarked and uncounted, from start to end', async () => {
  begin(true);
  assert.equal(st().threads.c.turnEdgeAt, 1);
  // its session may already be idle when the end arrives: the start remembered it
  useSessions.setState({ sessions: { c: { ...EMPTY_SESSION } as any } });
  end();
  await flush();
  assert.equal(st().threads.c.turnEdgeAt, 1);
  assert.equal(st().unread.c, undefined);
  assert.deepEqual(callsOf('telemetry.shareTurn'), []);
  // the mark ended with the turn: the next turn with the same id would be the person's
  begin(false);
  end();
  await flush();
  assert.equal(st().unread.c, true);
});

test('an end that comes while the session still says silent is silent too', async () => {
  begin(false);
  useSessions.setState({
    sessions: { c: { ...EMPTY_SESSION, activeTurn: { id: 'T', human: false, compact: true, silent: true } } as any },
  });
  set({ threads: { ...st().threads, c: { ...st().threads.c, turnEdgeAt: 1 } } });
  end();
  await flush();
  assert.equal(st().unread.c, undefined);
  assert.equal(st().threads.c.turnEdgeAt, 1);
});
