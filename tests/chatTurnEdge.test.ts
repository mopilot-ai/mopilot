// The sidebar's order key: a chat moves at its turn edges (Claude Code's lastTurnEdgeAt), not on every piece of output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityAt, byActivity, touched } from '../src/lib/chatActivity.ts';

type Row = { updatedAt: number; recencyAt?: number | null; turnEdgeAt?: number | null; preview: string };
const state = (rows: Record<string, Row>) => ({ threads: rows, threadOrder: Object.keys(rows) });
const order = (rows: Record<string, Row>) => Object.keys(rows).sort((a, b) => byActivity(rows[a], rows[b]));
const row = (at: number): Row => ({ updatedAt: at, recencyAt: at, preview: '' });

test('two working chats keep their places while their output arrives', () => {
  let s = state({ a: row(1), b: row(2) });
  const apply = (id: string, now: number, started?: { text: string }, edge?: boolean) => {
    s = { ...s, ...touched(s, id, now, started, edge) };
  };
  apply('a', 10, { text: 'go' });
  apply('b', 20, { text: 'go' });
  for (const [id, now] of [
    ['a', 30],
    ['b', 40],
    ['a', 50],
  ] as const) {
    apply(id, now);
    assert.deepEqual(order(s.threads), ['b', 'a'], `output in ${id} at ${now}`);
  }
  assert.equal(s.threads.a.updatedAt, 50, 'the last write is still recorded');
  // a turn edge (its end, or a card raised) does move it
  apply('a', 60, undefined, true);
  assert.deepEqual(order(s.threads), ['a', 'b']);
});

test('output in a chat with no edge seen here holds the place it had', () => {
  let s = state({ running: row(5), other: row(8) });
  s = { ...s, ...touched(s, 'running', 30) };
  assert.equal(activityAt(s.threads.running), 5);
  assert.deepEqual(order(s.threads), ['other', 'running']);
  // a list refresh that re-reads the transcript's newer write time does not move it either
  assert.equal(activityAt({ ...s.threads.running, updatedAt: 90, recencyAt: 90 }), 5);
});

test('an edge never moves a chat back', () => {
  const s = state({ a: { ...row(100), turnEdgeAt: 100 } });
  assert.equal(touched(s, 'a', 3, undefined, true).threads?.a.turnEdgeAt, 100);
});
