// A MoMo routine note in a chat's turn (src/components/thread/items/BlockItems.tsx, #6243 P3): a note of kind 'routine' with
// its routine draws as the routine card (src/components/momo/RoutineNoteCard.tsx, tested directly in routineCardUI.test.ts); one
// without a usable routine stays a plain note with its text, as an unknown kind would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { mockStore, autoMock, render } from './support/thread-kit.ts';

mockStore();
autoMock('src/components/momo/RoutineNoteCard.tsx', 'routineCard', {
  RoutineNoteCard: (p: any) => h('div', { 'data-stub': 'RoutineCard', 'data-name': p.routine.name }, p.text),
});
const { BlockItem } = await import('../src/components/thread/Items.tsx');

const ROUTINE = { name: 'Morning reconcile', completed: true };

test('a routine note with its routine is the routine card; without one, a plain note', async () => {
  const v = await render(
    h(BlockItem, {
      item: { type: 'statusNote', id: 'n1', kind: 'routine', text: 'Matched 41 of 42.', routine: ROUTINE },
      cwd: '/',
      threadId: 'm',
    } as any),
  );
  const card = v.$('[data-stub="RoutineCard"]')!;
  assert.equal(card.dataset.name, 'Morning reconcile');
  assert.equal(card.textContent, 'Matched 41 of 42.');
  await v.rerender(
    h(BlockItem, { item: { type: 'statusNote', id: 'n2', kind: 'routine', text: 'No routine' }, cwd: '/', threadId: 'm' } as any),
  );
  assert.equal(v.$('[data-stub="RoutineCard"]'), null);
  assert.ok(v.$('.status-note.routine')!.textContent!.includes('No routine'));
});
