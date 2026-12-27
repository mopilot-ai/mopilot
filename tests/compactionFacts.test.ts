// A chat's compaction rows read their sizes from one subscription to its context snapshot, however many rows it shows, and are not redrawn while the facts stand (CompactionStatus.tsx CompactionFacts).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act, useSyncExternalStore } from 'react';
import { fakeStore, render } from './support/shell-panels-kit.ts';
import { mockContextModules } from './support/context-kit.ts';

const store = fakeStore({ runtime: {}, segments: {} });
mockContextModules(store);
const reads: unknown[] = [];
let snapshot: any = { used: 1, compactions: [{ id: 'a', before: 1, after: 2 }] };
const listeners = new Set<() => void>();
const move = (next: any) => {
  snapshot = next;
  for (const fn of listeners) fn();
};
mock.module('../src/session/useContextSnapshot.ts', {
  namedExports: {
    useContextSnapshot: (chatId: string, purpose: string) => {
      reads.push([chatId, purpose]);
      return useSyncExternalStore(
        (fn) => (listeners.add(fn), () => listeners.delete(fn)),
        () => snapshot,
      );
    },
  },
});
const { CompactionFacts, useCompactionFacts } = await import('../src/components/thread/CompactionStatus.tsx');

let rowRenders = 0;
const Row = () => {
  rowRenders++;
  return h('i', null, useCompactionFacts().length);
};
const rows = (n: number) => Array.from({ length: n }, (_, i) => h(Row, { key: i }));

test('forty compaction rows make one read of the chat snapshot, and a moving token count redraws none of them', async () => {
  // the rows are the same elements throughout, as a transcript's are while only its snapshot moves
  const tree = h(CompactionFacts, { threadId: 'k', children: rows(40) });
  const r = await render(tree);
  assert.equal(reads.length, 1);
  const drawn = rowRenders;
  assert.ok(drawn >= 40);
  assert.equal(r.host.querySelectorAll('i')[39].textContent, '1');
  // the snapshot moved on (more tokens, the same facts as new objects): the rows keep what they drew
  await act(async () => move({ used: 2, compactions: [{ id: 'a', before: 1, after: 2 }] }));
  assert.equal(rowRenders, drawn);
  // a new fact reaches every row; so does a changed size
  await act(async () =>
    move({
      used: 2,
      compactions: [
        { id: 'a', before: 1, after: 2 },
        { id: 'b', before: 3, after: 4, auto: true },
      ],
    }),
  );
  assert.equal(rowRenders, drawn * 2);
  assert.equal(r.host.querySelectorAll('i')[0].textContent, '2');
  await act(async () =>
    move({
      used: 2,
      compactions: [
        { id: 'a', before: 1, after: 2 },
        { id: 'b', before: 3, after: 5, auto: true },
      ],
    }),
  );
  assert.equal(rowRenders, drawn * 3);
  // a chat with none reads an empty list
  await act(async () => move(null));
  assert.equal(r.host.querySelectorAll('i')[0].textContent, '0');
  // a row outside any chat's transcript reads no facts
  const bare = await render(h(Row));
  assert.equal(bare.host.querySelector('i')!.textContent, '0');
  await bare.unmount();
  await r.unmount();
});
