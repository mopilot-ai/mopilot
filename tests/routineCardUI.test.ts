// MoMo's routine result card in its main chat (#6243 P3, src/components/momo/RoutineNoteCard.tsx): a quiet header with the
// routine's name and, once the note carries one, when it ran; "didn't finish" when it did not, with a quiet Open Sources
// link only when `reason` is 'blocked'; the paragraph as Markdown. The header itself opens the run's own chat when the
// note carries a `chatId`. A missing routine or name draws nothing, so the plain note (BlockItems.tsx) shows instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { mockStore, render, settle, callsTo } from './support/thread-kit.ts';

mockStore();
const { RoutineNoteCard } = await import('../src/components/momo/RoutineNoteCard.tsx');

test('a finished routine shows its name and the paragraph as Markdown; no Open Sources link', async () => {
  const v = await render(
    h(RoutineNoteCard, { text: 'Matched **41** of 42 invoices.', routine: { name: 'Morning reconcile', completed: true }, cwd: '/' }),
  );
  assert.match(v.$('.momo-routine-head')!.textContent!, /“Morning reconcile”/);
  assert.equal(v.$('.momo-routine-head')!.textContent!.includes('didn’t finish'), false);
  assert.equal(v.$('.momo-routine-body strong')!.textContent, '41');
  assert.equal(v.$('.momo-routine-sources'), null);
});

test('a finished routine with an `at` shows the time it ran', async () => {
  const at = new Date(2030, 2, 4, 13, 12).getTime();
  const v = await render(h(RoutineNoteCard, { text: 'Done.', routine: { name: 'Morning reconcile', completed: true }, at, cwd: '/' }));
  assert.match(v.$('.momo-routine-head')!.textContent!, /“Morning reconcile” · 1:12 PM/);
});

test('an unfinished routine blocked on its sources says so and offers the quiet Open Sources link, which opens Settings › MoMo › Sources', async () => {
  const v = await render(
    h(RoutineNoteCard, {
      text: 'Files isn’t connected, so this routine is paused.',
      routine: { name: 'Morning reconcile', completed: false, reason: 'blocked' },
      cwd: '/',
    }),
  );
  assert.equal(v.$('.momo-routine-head')!.textContent, '“Morning reconcile” didn’t finish');
  const link = v.$('.momo-routine-sources') as HTMLButtonElement;
  assert.equal(link.textContent, 'Open Sources');
  // openMomoSources dynamically imports ./panes before calling navigate: one more tick than a direct call needs
  await settle(() => link.click());
  await settle();
  assert.deepEqual(callsTo('store:navigate').at(-1), [{ name: 'settings', section: 'momo', tab: 'sources' }]);
});

test('an unfinished routine for any other reason says so, with no Open Sources link: that is never the fix for it', async () => {
  const v = await render(
    h(RoutineNoteCard, {
      text: 'The run took too long, so it was stopped.',
      routine: { name: 'Morning reconcile', completed: false },
      cwd: '/',
    }),
  );
  assert.equal(v.$('.momo-routine-head')!.textContent, '“Morning reconcile” didn’t finish');
  assert.equal(v.$('.momo-routine-sources'), null);
});

test('a routine note with its own chat: the header opens that run, not Settings', async () => {
  const v = await render(
    h(RoutineNoteCard, {
      text: 'Matched 41 of 42 invoices.',
      routine: { name: 'Morning reconcile', completed: true, chatId: 'run-7' },
      cwd: '/',
    }),
  );
  const header = v.$('.momo-routine-head') as HTMLButtonElement;
  assert.equal(header.tagName, 'BUTTON');
  await settle(() => header.click());
  await settle();
  assert.deepEqual(callsTo('store:navigate').at(-1), [{ name: 'momo', tab: 'chat', chatId: 'run-7' }]);
});

test('a routine note with no chat to open (never got one) draws a plain header, not a button', async () => {
  const v = await render(
    h(RoutineNoteCard, { text: 'x', routine: { name: 'Morning reconcile', completed: false, reason: 'blocked' }, cwd: '/' }),
  );
  assert.equal(v.$('.momo-routine-head')!.tagName, 'DIV');
});

test('a missing routine, an empty name, or no text draws nothing broken', async () => {
  assert.equal(await render(h(RoutineNoteCard, { text: 'x', cwd: '/' })).then((v) => v.host.textContent), '');
  assert.equal(
    await render(h(RoutineNoteCard, { text: 'x', routine: { name: '', completed: true }, cwd: '/' })).then((v) => v.host.textContent),
    '',
  );
  const v = await render(h(RoutineNoteCard, { routine: { name: 'Morning reconcile', completed: true }, cwd: '/' }));
  assert.ok(v.$('.momo-routine-head'));
  assert.equal(v.$('.momo-routine-body')!.textContent, '');
});
