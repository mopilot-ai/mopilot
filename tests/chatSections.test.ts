// Sidebar sections that hold chats: the split (src/lib/chatSections.ts), the meta round trip of a chat's section, the
// filing actions (src/session/sectionActions.ts), the Shift-click selection and what a fork keeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';
import { sectionKey, sectionNameOf, sectionOfChat, sectionOfKey, splitBySection, withoutFiled } from '../src/lib/chatSections.ts';
import { chatChanges, chatMapsOf, mapsFromSnapshot } from '../src/lib/chatMeta.ts';

installNativeStub({});
const require = createRequire(import.meta.url);
const { get, set, dismissToast } = await import('../src/store/core.ts');
const actions = await import('../src/session/sectionActions.ts');
const { useChatSelection, shiftSelect: shiftRows, clearChatSelection } = await import('../src/store/chatSelection.ts');
/** A Shift-click on `id` in a list with one row a chat, `openId` the open one. */
const shiftSelect = (id: string, order: string[], openId: string | null) =>
  shiftRows(
    order.map((row) => ({ id: row, key: row, open: row === openId })),
    order.indexOf(id),
  );
const { forkWithWorkspace } = await import('../src/store/forkWorkspace.ts');

const sections = [
  { id: 's1', name: 'Release' },
  { id: 's2', name: 'Research' },
];
const rows = ['a', 'b', 'c'].map((id) => ({ id }));

test('a filed chat has one home; an id no section has counts as none', () => {
  const map = { a: 's1', b: 'removed', c: 's2', __proto__x: 's1' };
  const { members, filed } = splitBySection(sections, map, rows);
  assert.deepEqual(
    [...members].map(([id, chats]) => [id, chats.map((t) => t.id)]),
    [
      ['s1', ['a']],
      ['s2', ['c']],
    ],
  );
  assert.deepEqual([...filed], ['a', 'c']);
  assert.equal(sectionOfChat(sections, map, 'b'), null);
  assert.equal(sectionOfChat(sections, map, 'z'), null);
  assert.equal(sectionNameOf(sections, map, 'c'), 'Research');
  assert.equal(sectionNameOf(sections, map, 'b'), undefined);
  assert.equal(sectionOfKey(sectionKey('s1')), 's1');
  assert.equal(sectionOfKey('@recents'), null);
  // a snoozed or hidden-machine chat is not among the roots, so no section holds it until it is back
  assert.deepEqual(splitBySection(sections, map, [{ id: 'b' }]).members.get('s1'), []);
});

test('projects lose their filed chats; untouched ones stay the same object', () => {
  const groups = [
    { name: 'web', threads: [{ id: 'a' }, { id: 'b' }] },
    { name: 'docs', threads: [{ id: 'c' }] },
    { name: 'app', threads: [{ id: 'd' }] },
  ];
  const [web, docs, app] = withoutFiled(groups, new Set(['a', 'c']));
  assert.deepEqual([web.threads, web.allFiled], [[{ id: 'b' }], false]);
  assert.deepEqual([docs.threads, docs.allFiled], [[], true]);
  assert.equal(app, groups[2]);
});

test('a chat’s section round-trips through its meta, and another patch keeps it', async (t) => {
  const { emptyMeta } = require('../electron/platform/chatRecord.cjs');
  assert.equal(emptyMeta().section, null);
  const { ChatsStore } = require('../electron/platform/chats.cjs');
  const { windowPatch } = require('../electron/platform/windowMetaPatch.cjs');
  const dir = await mkdtemp(path.join(tmpdir(), 'sections-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new ChatsStore(dir, {});
  const before = chatMapsOf(mapsFromSnapshot(null));
  const next = { ...before, chatSection: { x: 's1' } };
  const { meta } = chatChanges(before, next);
  assert.deepEqual(meta, { x: { section: 's1' } });
  assert.equal(store.patchMeta('x', windowPatch(meta.x, store.get('x')?.meta)), true);
  // an unrelated patch keeps the section
  store.patchMeta('x', windowPatch({ pinned: true }, store.get('x')?.meta));
  const read = mapsFromSnapshot(store.snapshot());
  assert.deepEqual(read.chatSection, { x: 's1' });
  assert.deepEqual(read.pinned, { x: true });
  assert.deepEqual(chatChanges(next, { ...next, chatSection: {} }).meta, { x: { section: null } });
  const unfiled = mapsFromSnapshot({ chats: { y: { segments: null, meta: { ...emptyMeta(), pinned: true } } }, newer: [] });
  assert.deepEqual(unfiled.chatSection, {});
});

const chat = (id: string) => ({ id, cwd: '/w', updatedAt: 1 }) as any;
function seed() {
  clearChatSelection();
  set((s) => ({
    threads: { a: chat('a'), b: chat('b'), momo: chat('momo') },
    threadOrder: ['a', 'b', 'momo'],
    momoChats: { momo: 'main' },
    botChats: {},
    chatSection: {},
    toasts: [],
    prefs: { ...s.prefs, sidebarSections: [...sections], projectSection: { p1: 's1', p2: 's2' } },
  }));
}

test('filing takes known chats only, clears the selection and can be undone by unfiling', () => {
  seed();
  shiftSelect('a', ['a', 'b'], null);
  actions.fileChats(['a', 'momo', 'cloud-task'], 's1');
  assert.deepEqual(get().chatSection, { a: 's1' });
  assert.deepEqual(useChatSelection.getState(), { ids: [], anchor: null });
  const held = get().chatSection;
  actions.fileChats(['nothing'], 's1');
  assert.equal(get().chatSection, held);
  assert.equal(actions.fileDragged('a', 's1'), false);
  assert.equal(actions.fileDragged('b', null), false);
  assert.equal(actions.fileDragged('a', null), true);
  assert.deepEqual(get().chatSection, {});
});

test('a drag of one of several selected rows carries them all', () => {
  seed();
  shiftSelect('b', ['a', 'b'], 'a');
  assert.deepEqual(actions.draggedChats('a'), ['a', 'b']);
  assert.deepEqual(actions.draggedChats('z'), ['z']);
  clearChatSelection();
  assert.deepEqual(actions.draggedChats('a'), ['a']);
});

test('sections are created, renamed, placed, and removed with Undo', () => {
  seed();
  const id = actions.createSection(['a']);
  assert.equal(get().prefs.sidebarSections.at(-1)!.name, 'New section');
  assert.equal((get() as any).renamingSection, id);
  assert.deepEqual(get().chatSection, { a: id });
  actions.renameSection(id, 'Later');
  const order = () => get().prefs.sidebarSections.map((s) => s.id);
  actions.placeSection(id, 's1', false);
  assert.deepEqual(order(), [id, 's1', 's2']);
  actions.placeSection(id, 's2', true);
  assert.deepEqual(order(), ['s1', 's2', id]);
  for (const [from, target] of [
    ['gone', 's1'],
    ['s1', 's1'],
    ['s1', 'gone'],
  ])
    actions.placeSection(from, target, false);
  assert.deepEqual(order(), ['s1', 's2', id]);

  actions.removeSection('gone');
  assert.equal(get().toasts.length, 0);
  actions.removeSection('s1');
  assert.deepEqual(order(), ['s2', id]);
  assert.deepEqual(get().prefs.projectSection, { p2: 's2' });
  const [notice] = get().toasts;
  assert.equal(notice.text, 'Section removed. Its chats and projects stay.');
  assert.equal(notice.action!.label, 'Undo');
  // a project filed elsewhere meanwhile stays where it is
  set((s) => ({ prefs: { ...s.prefs, projectSection: { ...s.prefs.projectSection, p3: 's2' } } }));
  notice.action!.run();
  assert.deepEqual(order(), ['s1', 's2', id]);
  assert.deepEqual(get().prefs.projectSection, { p1: 's1', p2: 's2', p3: 's2' });
  notice.action!.run();
  assert.deepEqual(order(), ['s1', 's2', id]);
  dismissToast(notice.id);

  actions.removeSection('s2');
  set((s) => ({ prefs: { ...s.prefs, projectSection: { p2: 's1' } } }));
  get().toasts.at(-1)!.action!.run();
  assert.deepEqual(get().prefs.projectSection, { p2: 's1', p3: 's2' });
});

test('a section removed elsewhere, or preferences without sections, leave a chat in its project', () => {
  seed();
  set((s) => ({ chatSection: { a: 's9' }, prefs: { ...s.prefs, sidebarSections: undefined as any, projectSection: undefined as any } }));
  assert.equal(actions.chatSectionNow('a'), null);
  actions.removeSection('s9');
  const id = actions.createSection();
  assert.deepEqual(get().prefs.sidebarSections, [{ id, name: 'New section' }]);
  actions.removeSection(id);
  get().toasts.at(-1)!.action!.run();
  assert.equal(get().prefs.sidebarSections.length, 1);
});

test('Shift-click selects a range from the open or last shift-clicked row; a selected one is dropped; Escape clears', () => {
  clearChatSelection();
  const order = ['a', 'b', 'c', 'd', 'e'];
  const ids = () => useChatSelection.getState().ids;
  shiftSelect('c', order, 'a');
  assert.deepEqual(ids(), ['a', 'b', 'c']);
  shiftSelect('e', order, 'a');
  assert.deepEqual(ids(), ['a', 'b', 'c', 'd', 'e']);
  shiftSelect('b', order, 'a');
  assert.deepEqual(ids(), ['a', 'c', 'd', 'e']);
  const press = (key: string, init: object = {}) => window.dispatchEvent(new (window as any).KeyboardEvent('keydown', { key, ...init }));
  press('a');
  press('Escape', { isComposing: true });
  assert.equal(ids().length, 4);
  press('Escape');
  assert.deepEqual(ids(), []);
  // no open chat, or one that is not on screen: the row alone
  shiftSelect('d', order, null);
  assert.deepEqual(ids(), ['d']);
  clearChatSelection();
  shiftSelect('d', order, 'hidden');
  assert.deepEqual(ids(), ['d']);
  clearChatSelection();
});

test('a fork keeps its source’s section, unless it already has one', async () => {
  seed();
  set({ chatSection: { a: 's1', kept: 's2' }, worktreeOf: {} });
  await forkWithWorkspace('a', () => 'copy');
  await forkWithWorkspace('a', () => 'kept');
  await forkWithWorkspace('b', () => 'plain');
  await forkWithWorkspace('a', () => undefined);
  assert.deepEqual(get().chatSection, { a: 's1', kept: 's2', copy: 's1' });
});

test('before the lists and preferences load, filing and removing are harmless', () => {
  seed();
  set((s) => ({ threads: undefined as any, threadOrder: undefined as any, chatSection: undefined as any, prefs: { ...s.prefs } }));
  assert.deepEqual(actions.fileable(['a']), []);
  assert.equal(actions.chatSectionNow('a'), null);
  set((s) => ({ prefs: { ...s.prefs, projectSection: undefined as any } }));
  actions.removeSection('s1');
  set((s) => ({ prefs: { ...s.prefs, projectSection: undefined as any } }));
  get().toasts.at(-1)!.action!.run();
  assert.deepEqual(get().prefs.projectSection, {});
});

test('a range runs between rows: a pinned chat has two, and the nearest or the very one clicked counts', () => {
  clearChatSelection();
  const ids = () => useChatSelection.getState().ids;
  // on screen: c pinned, then a b c d in their list
  const rows = (open?: string) => ['pc', 'a', 'b', 'c', 'd'].map((key) => ({ id: key.at(-1)!, key, open: open === key.at(-1) }));
  shiftRows(rows(), 2);
  shiftRows(rows(), 4);
  assert.deepEqual(ids(), ['b', 'c', 'd']);
  clearChatSelection();
  // the open chat: its row nearest the clicked one
  shiftRows(rows('c'), 4);
  assert.deepEqual(ids(), ['c', 'd']);
  clearChatSelection();
  // the pinned row clicked itself starts there
  shiftRows(rows(), 0);
  shiftRows(rows(), 2);
  assert.deepEqual(ids(), ['c', 'a', 'b']);
  clearChatSelection();
  // that row drawn anew since: the nearest row of the chat
  shiftRows(rows(), 0);
  shiftRows(
    rows().map((r) => ({ ...r, key: `new-${r.key}` })),
    4,
  );
  assert.deepEqual(ids(), ['c', 'd']);
  clearChatSelection();
});
