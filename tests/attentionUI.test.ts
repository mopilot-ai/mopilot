// The attention feed in a window: the count on the sidebar menu's Activity view item, the activity view's Priority cards, "Mark all as read", and opening a chat from a card or a notification (src/lib/attention.ts, components/sidebar/PrioritySection.tsx, session/openNeededChat.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import {
  calls,
  reset,
  getState,
  click,
  flush,
  thread,
  project,
  byText,
  mountSidebar,
  openHeaderMenu,
  toggleActivity,
} from './support/shell-sidebar-kit.ts';
import { installedNative } from '../src/lib/native.ts';

const { resetAttention, attentionNow, clearAttention } = await import('../src/lib/attention.ts');
const { openNeededChat } = await import('../src/session/openNeededChat.ts');

const item = (chatId: string, kind: string, extra: object = {}) => ({
  chatId,
  kind,
  at: 1,
  title: `Feed ${chatId}`,
  detail: '',
  machine: null,
  host: null,
  ...extra,
});

/** Main's side of window.native.attention: what the read answers, what was cleared, and a way to tell the window of a change. */
function main(first: unknown[] | Promise<unknown[]> = []) {
  const m = { told: (_items: unknown) => {}, cleared: 0, follows: 0, off: 0 };
  (installedNative() as any).attention = {
    list: () => Promise.resolve(first),
    dismiss: async () => void m.cleared++,
    onChanged: (cb: (items: unknown) => void) => {
      m.follows++;
      m.told = cb;
      return () => void m.off++;
    },
  };
  return m;
}

const state = () => ({
  threadOrder: ['a', 'b', 'c'],
  threads: {
    a: thread('a', { projectId: 'p1' }),
    b: thread('b', { preview: 'Wrote the report' }),
    c: thread('c', { preview: '' }),
  },
  savedProjects: [project('p1', 'Proj')],
  unread: { c: true, b: true },
  prefs: { sidebarFolders: [], sidebarProjectOrder: [] },
});

test('the Activity view item counts the chats that need you, and Priority lists them first with what they need', async () => {
  resetAttention();
  reset(state());
  const m = main([
    item('a', 'approval'),
    item('x', 'question', { machine: 'build-box', host: { machineId: 'm1', chatId: 'x' } }),
    item('b', 'failed', { detail: 'The agent quit' }),
  ]);
  const view = await mountSidebar();
  await flush();
  assert.equal((await openHeaderMenu(view)).querySelector('.activity-count')!.textContent, '3');
  assert.equal((await openHeaderMenu(view)).querySelector('.activity-count')!.getAttribute('aria-label'), '3 chats need you');
  assert.equal((await openHeaderMenu(view)).querySelector('.activity-dot'), null);
  await toggleActivity(view);
  const cards = () => view.$$('.priority-card');
  const read = (sel: string) => cards().map((c) => c.querySelector(sel)!.textContent);
  assert.deepEqual(read('.priority-title'), ['Chat a p1', 'Feed x build-box', 'Chat b ', 'Chat c ']);
  assert.deepEqual(read('.priority-snippet'), ['Needs your approval', 'Has a question', 'Failed · The agent quit', '']);
  assert.deepEqual(
    cards().map((c) => c.getAttribute('data-attention')),
    ['approval', 'question', 'failed', null],
  );

  // main's changes follow: a finished chat shows its reply, one with neither says so, and past 99 the count is capped
  const next = [item('b', 'finished'), item('y', 'finished'), item('z', 'finished', { detail: 'Done on build-box', title: '' })];
  await act(async () => m.told(next));
  assert.deepEqual(read('.priority-snippet').slice(0, 3), ['Wrote the report', 'Finished', 'Done on build-box']);
  assert.equal(read('.priority-title')[2], 'Untitled chat ');
  await act(async () => m.told([item('a', 'handoff', { detail: 'Sign in to github.com' })]));
  assert.equal(read('.priority-snippet')[0], 'Your turn · Sign in to github.com');
  await act(async () => m.told(Array.from({ length: 120 }, (_, i) => item(`n${i}`, 'finished'))));
  assert.equal((await openHeaderMenu(view)).querySelector('.activity-count')!.textContent, '99+');
  await act(async () => m.told([item('a', 'approval')]));
  assert.equal((await openHeaderMenu(view)).querySelector('.activity-count')!.getAttribute('aria-label'), '1 chat needs you');

  await click(view.$('[aria-label="Mark all as read"]'));
  assert.equal(m.cleared, 1);
  assert.deepEqual(getState().unread, {});
  // an answer that is no list lists nothing
  await act(async () => m.told(undefined));
  assert.equal((await openHeaderMenu(view)).querySelector('.activity-count'), null);
  assert.ok(byText(view.host, '.empty-note', 'Nothing needs attention'));
  await view.unmount();
  resetAttention();
  assert.equal(m.off, 1);
});

test('a change heard before the first read answers is the newer one', async () => {
  resetAttention();
  reset(state());
  let answer: (items: unknown[]) => void = () => {};
  const m = main(new Promise<unknown[]>((r) => (answer = r)));
  const view = await mountSidebar();
  // the window follows the feed once something shows it: the menu's Activity view count
  await openHeaderMenu(view);
  await act(async () => m.told([item('a', 'approval')]));
  await act(async () => answer([]));
  await flush();
  assert.equal(attentionNow().length, 1);
  assert.equal(m.follows, 1);
  await view.unmount();
  resetAttention();
});

test('a failed read or clear is noted, and a window without the feed shows the dot alone', async () => {
  resetAttention();
  reset(state());
  const m = main();
  (installedNative() as any).attention.list = () => Promise.reject(new Error('gone'));
  (installedNative() as any).attention.dismiss = () => Promise.reject(new Error('gone'));
  const view = await mountSidebar();
  await openHeaderMenu(view);
  await flush();
  clearAttention();
  await flush();
  assert.equal(m.follows, 1);
  assert.ok((await openHeaderMenu(view)).querySelector('.activity-dot'));
  await view.unmount();
  resetAttention();
  delete (installedNative() as any).attention;
  const bare = await mountSidebar();
  clearAttention();
  assert.ok((await openHeaderMenu(bare)).querySelector('.activity-dot'));
  await bare.unmount();
});

test('opening a chat this window has goes straight to it; one only its machine lists is taken in', async () => {
  resetAttention();
  reset(state());
  const opened: unknown[] = [];
  (installedNative() as any).hostChats = {
    open: async (...a: unknown[]) => {
      opened.push(a);
      throw new Error('offline');
    },
  };
  calls.length = 0;
  await openNeededChat('a');
  assert.deepEqual(getState().route, { name: 'thread', id: 'a' });
  // a name nothing lists, a window without the feed and a failed read open nothing
  main();
  await openNeededChat('nowhere');
  (installedNative() as any).attention.list = () => Promise.reject(new Error('gone'));
  await openNeededChat('nowhere');
  (installedNative() as any).attention.list = async () => undefined;
  await openNeededChat('nowhere');
  delete (installedNative() as any).attention;
  await openNeededChat('nowhere');
  assert.deepEqual(getState().route, { name: 'thread', id: 'a' });
  // a counted chat this window has not listed opens by its id, also when only main's list names it (a click before the window read it)
  await openNeededChat('x', item('x', 'approval') as any);
  assert.deepEqual(getState().route, { name: 'thread', id: 'x' });
  main([item('late', 'finished')]);
  await openNeededChat('late');
  assert.deepEqual(getState().route, { name: 'thread', id: 'late' });
  await openNeededChat('x', item('x', 'approval', { machine: 'build-box', host: { machineId: 'm1', chatId: 'claude:x' } }) as any);
  await openNeededChat('x', item('x', 'approval', { host: { machineId: 'm2', chatId: 'y' } }) as any);
  assert.deepEqual(opened, [
    ['m1', 'claude:x'],
    ['m2', 'y'],
  ]);
});
