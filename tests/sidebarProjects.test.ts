// The sidebar's projects and chats: a project's mark (src/lib/projectMarks.ts), files dropped on a chat's row (src/components/sidebar/useRowFileDrop.ts, src/lib/handedFiles.ts) and what the machine filter leaves out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement as h } from 'react';
import { calls, click, fire, flush, getState, mountSidebar, project, render, reset, thread, update } from './support/shell-sidebar-kit.ts';
import { rig } from './support/by-machine-rig.ts';
import { window } from './support/dom.ts';

const marks = await import('../src/lib/projectMarks.ts');
const { handFiles, useHandedFiles } = await import('../src/lib/handedFiles.ts');
const { withoutMachines } = await import('../src/lib/machineFilter.ts');
const { native } = await import('../src/lib/native.ts');

/** What React's onChange hears from a controlled input. */
async function type(input: Element, value: string) {
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }) as any);
  });
}
const press = (el: Element, key: string) => fire(el, new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }) as any);
const item = (root: ParentNode, name: string) =>
  [...root.querySelectorAll('[data-item]')].find((b) => b.textContent === name) as HTMLButtonElement;

test('a mark is one emoji, one of the eight colours or both, kept by id and read with care', () => {
  assert.equal(marks.firstGrapheme('  e\u0301cole'), 'e\u0301');
  assert.equal(marks.firstGrapheme(''), '');
  assert.equal(marks.emojiOf('\u{1F680} go'), '\u{1F680}');
  assert.equal(marks.emojiOf('\u{1F1EB}\u{1F1F7}'), '\u{1F1EB}\u{1F1F7}');
  assert.equal(marks.emojiOf('go'), '');
  const kept = { a: { emoji: 'no', color: 'mauve' }, b: { color: 'red' }, c: { emoji: '\u{1F680}' }, d: {} };
  assert.equal(marks.projectMarkOf(undefined, ['a']), null);
  assert.equal(marks.projectMarkOf(kept, [null, undefined, 'gone', 'a', 'd']), null);
  assert.deepEqual(marks.projectMarkOf(kept, ['a', 'b']), { color: 'red' });
  assert.deepEqual(marks.projectMarkOf(kept, ['c']), { emoji: '\u{1F680}' });
  assert.equal(marks.withoutProjectMarks(kept, ['gone', null]), kept);
  assert.deepEqual(marks.withoutProjectMarks(undefined, ['a']), {});
  const both = { new: { color: 'blue' }, old: { color: 'blue' } };
  assert.deepEqual(marks.withProjectMark({ old: { color: 'red' } }, 'new', ['old'], { color: 'blue' }), both);
  const saved = [
    { id: 'a', roots: [{ path: '/w' }] },
    { id: 'b', roots: [{ path: '/w' }] },
    { id: 'c', roots: [{ path: '/other' }] },
    { id: 'd', roots: [] },
    { id: 'e' },
  ];
  assert.deepEqual(marks.sharedFolderIds(saved, ['b', null]), ['b', null, 'a', 'b']);
  assert.deepEqual(marks.sharedFolderIds(saved, ['d', 'e', 'gone']), ['d', 'e', 'gone']);
  assert.deepEqual(marks.withProjectMark({ new: { color: 'red' } }, 'new', [], {}), {});
  assert.deepEqual(marks.withProjectMark({}, 'new', [], { emoji: '\u{1F680}' }), { new: { emoji: '\u{1F680}' } });
  assert.deepEqual(withoutMachines(['this-mac', 'box'], ['box']), ['this-mac']);
});

test("a saved project's menu gives it an emoji or a colour, and its heading draws the mark as decoration", async () => {
  reset({ savedProjects: [project('p', '/work/p', '\u9879\u76ee')] });
  const view = await mountSidebar();
  const mark = () => view.host.querySelector('.project-row .project-mark');
  const panel = () => view.host.querySelector('.project-mark-panel');
  const open = async () => {
    await click(view.$('.project-row .row-actions button'));
    await click(item(view.host, 'Icon and color'));
  };
  const emoji = () => panel()!.querySelector('input')!;
  try {
    await flush();
    assert.equal(mark(), null);
    await transfer(view.$('.project-row'), 'drop');
    assert.deepEqual(
      calls.filter((c) => c[0] === 'moveProject'),
      [],
    );
    await open();
    await click(panel()!.querySelector('[aria-label="Red"]')!);
    assert.equal(mark()!.textContent, '\u9879');
    assert.match(mark()!.className, /conn-color-red/);
    assert.equal(mark()!.getAttribute('aria-hidden'), 'true');
    await type(emoji(), '\u{1F680}');
    assert.equal(mark()!.textContent, '\u{1F680}');
    // words are not taken; a second emoji replaces the first
    await type(emoji(), '\u{1F680}x');
    assert.equal(emoji().value, '\u{1F680}');
    await type(emoji(), 'words');
    assert.equal(emoji().value, '\u{1F680}');
    await type(emoji(), '\u{1F680}\u{1F41D}');
    assert.equal(mark()!.textContent, '\u{1F41D}');
    await click(panel()!.querySelector('[aria-label="No color"]')!);
    assert.equal(mark()!.className.includes('tinted'), false);
    await type(emoji(), '');
    assert.equal(mark(), null);
    assert.deepEqual(getState().prefs.projectMarks, {});
    await press(emoji(), 'a');
    await press(emoji(), 'Enter');
    assert.equal(panel(), null);
    await open();
    await press(emoji(), 'Escape');
    assert.equal(panel(), null);
    await open();
    await click(view.$('[data-popover] [data-close]'));
    assert.equal(panel(), null);
  } finally {
    await view.unmount();
  }
});

const transfer = async (el: Element, type: string, { types = ['Files'], files = [] as unknown[], to = null as Node | null } = {}) => {
  const dataTransfer = { types, files, dropEffect: '', getData: () => '', setData: () => {} };
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  Object.defineProperty(event, 'relatedTarget', { value: to });
  await fire(el, event as any);
  return { effect: dataTransfer.dropEffect, taken: event.defaultPrevented };
};

test('files dragged onto a chat row open it and wait for its message box; a terminal chat refuses them', async (t) => {
  const before = native.fs.pathForFile;
  native.fs.pathForFile = (f: any) => f.path;
  t.after(() => void (native.fs.pathForFile = before));
  reset({
    threadOrder: ['a', 'b'],
    threads: { a: thread('a', { cwd: '/home' }), b: thread('b', { cwd: '/home' }) },
    segments: { b: [{ harness: 'terminal', nativeId: 'terminal:claude:b' }] },
    prefs: { sidebarFolders: [] },
  });
  const view = await mountSidebar();
  const row = (id: string) => view.$(`[data-sidebar-chat="${id}"]`);
  const got: string[][] = [];
  function Box({ ready }: { ready: boolean }) {
    useHandedFiles('a', ready, async (paths) => void got.push(paths));
    return null;
  }
  try {
    await flush();
    // a dragged chat or text is not this drop's
    assert.equal((await transfer(row('a'), 'dragover', { types: ['text/plain'] })).taken, false);
    await transfer(row('a'), 'drop', { types: ['text/plain'] });
    // dropped on a project's heading or between rows, files reorder nothing
    await transfer(view.$('.sidebar-chat-drag'), 'drop', { files: [{ path: '/x' }] });
    assert.deepEqual(
      calls.filter((c) => c[0] === 'moveProject'),
      [],
    );
    assert.deepEqual(await transfer(row('a'), 'dragover'), { effect: 'copy', taken: true });
    assert.ok(row('a').className.includes('drag-files'));
    await transfer(row('a'), 'dragleave', { to: row('a').firstChild });
    assert.ok(row('a').className.includes('drag-files'));
    await transfer(row('a'), 'dragleave');
    assert.equal(row('a').className.includes('drag-files'), false);
    assert.equal((await transfer(row('b'), 'dragover')).effect, 'none');
    assert.ok(row('b').className.includes('drag-refused'));
    // a Codex that is down takes nothing; another harness's chat, or a picked switch away, still does
    const down = async (more: object) => {
      await update({ ...getState(), conn: 'error', ...more });
      return (await transfer(row('a'), 'dragover')).effect;
    };
    assert.equal(await down({}), 'none');
    assert.equal(await down({ sessions: { a: { pendingSwitch: { harness: 'claude' }, approvals: [] } } }), 'copy');
    assert.equal(await down({ sessions: {}, segments: { ...getState().segments, a: [{ harness: 'claude', nativeId: 'a' }] } }), 'copy');
    // a chat with no segments is known by its id: an ACP agent's takes files, and so does an agent picked by name
    assert.equal(
      await down({ segments: { b: getState().segments.b }, sessions: { a: { pendingSwitch: { harness: 'acp:kimi' }, approvals: [] } } }),
      'copy',
    );
    const { takesFiles } = await import('../src/session/takesFiles.ts');
    assert.equal(takesFiles('acp:kimi:1', { pendingSwitch: null, approvals: [] }), true);
    await update({ ...getState(), conn: 'ready', sessions: {} });
    await transfer(row('a'), 'dragleave');
    calls.length = 0;
    await transfer(row('b'), 'drop', { files: [{ path: '/x' }] });
    assert.deepEqual(
      calls.filter((c) => c[0] === 'navigate'),
      [],
    );
    await transfer(row('a'), 'drop', { files: [{ path: '/tmp/a.txt' }, { path: '' }] });
    assert.equal(calls.filter((c) => c[0] === 'navigate').length, 1);
    await transfer(row('a'), 'drop', { files: [{ path: '/tmp/folder' }] });
    await transfer(row('a'), 'drop', { files: [] });
    // the box takes them once it knows where the chat runs, and only once
    const box = await render(h(Box, { ready: false }));
    await flush();
    assert.deepEqual(got, []);
    await act(async () => box.root.render(h(Box, { ready: true })));
    await flush();
    assert.deepEqual(got, [['/tmp/a.txt', '/tmp/folder']]);
    // a box already open takes a later drop
    await act(async () => handFiles('a', ['/tmp/c']));
    await flush();
    assert.deepEqual(got[1], ['/tmp/c']);
    // two boxes of one chat: the files go into one
    const other = await render(h(Box, { ready: true }));
    await act(async () => handFiles('a', ['/tmp/d']));
    await flush();
    assert.equal(got.length, 3);
    await other.unmount();
    await box.unmount();
  } finally {
    await view.unmount();
  }
});

test("an unticked machine's chats leave the lists, the open one stays, and an empty list offers Show all", async (t) => {
  const host = rig(t);
  const remote = 'acp:host-claude:own';
  reset({
    threadOrder: [remote, 'mac1'],
    threads: { [remote]: thread(remote, { cwd: '/home' }), mac1: thread('mac1', { cwd: '/home' }) },
    pinned: { mac1: true },
    savedProjects: [project('p', '/work/p')],
    prefs: { sidebarFolders: [] },
  });
  const view = await mountSidebar();
  const rows = () => [...new Set([...view.host.querySelectorAll('.thread-row')].map((r) => r.getAttribute('data-sidebar-chat')))];
  const options = () => view.$('[aria-label="Project sidebar options"]');
  const tick = (name: string) => item(view.host.querySelector('[data-submenu="Show machines"]')!, name);
  const set = (prefs: object, more: object = {}) => update({ ...getState(), ...more, prefs: { ...getState().prefs, ...prefs } });
  try {
    await flush();
    assert.equal(options().getAttribute('aria-description'), null);
    await click(options());
    await click(tick('This Mac'));
    await flush();
    assert.deepEqual(rows(), [remote], 'the pinned chat of this Mac leaves too');
    assert.equal(options().getAttribute('aria-description'), 'Some machines are hidden');
    await click(options());
    assert.equal(tick('Build box').disabled, true, 'the last ticked place stays ticked');
    assert.equal(tick('This Mac').disabled, false);
    // the chat on screen never vanishes
    await set({}, { route: { name: 'thread', id: 'mac1' } });
    await flush();
    assert.ok(rows().includes('mac1'));
    await set({ sidebarOrganize: 'machine' });
    await flush();
    assert.ok(view.host.querySelector('[data-machine-group="this-mac"] [data-sidebar-chat="mac1"]'));
    await set({}, { route: { name: 'home' } });
    await flush();
    assert.equal(view.host.querySelector('[data-machine-group="this-mac"]'), null);
    // every chat of it gone: Recents says why, and the project does not, as a machine's chat is never listed there
    await set(
      { sidebarOrganize: 'project', hiddenMachines: ['ssh:box'] },
      { threads: { [remote]: thread(remote, { projectId: 'p', cwd: '/work/p' }) }, threadOrder: [remote], pinned: {} },
    );
    await flush();
    assert.equal(view.host.querySelectorAll('.hidden-machines-note').length, 1);
    // ticking everything out is as if nothing were hidden
    await set({ hiddenMachines: ['ssh:box', 'this-mac'] });
    await flush();
    assert.deepEqual(rows(), [remote]);
    await set({ hiddenMachines: ['ssh:box'] });
    await flush();
    await click(view.$('.hidden-machines-note button'));
    await flush();
    assert.deepEqual(getState().prefs.hiddenMachines, []);
    assert.deepEqual(rows(), [remote]);
    await act(async () => host.pushMachines({ machines: [], resolved: true }));
  } finally {
    await view.unmount();
  }
});

test('a chat only a machine lists takes no files until it is opened', async (t) => {
  rig(t);
  reset({ prefs: { sidebarOrganize: 'machine' } });
  const view = await mountSidebar();
  try {
    await flush();
    const row = view.$('.machine-chat-row');
    assert.equal((await transfer(row, 'dragover')).effect, 'none');
    assert.ok(row.className.includes('drag-refused'));
    await transfer(row, 'drop', { files: [{ path: '/x' }] });
  } finally {
    await view.unmount();
  }
});

test('a row of a machine that is offline refuses files too', async (t) => {
  rig(t, { status: 'offline' });
  reset({ prefs: { sidebarOrganize: 'machine' } });
  const view = await mountSidebar();
  try {
    await flush();
    const row = view.$('.machine-chat-row.not-live');
    assert.equal((await transfer(row, 'dragover')).effect, 'none');
  } finally {
    await view.unmount();
  }
});

test('the icon panel takes the keyboard, lets an input method compose, and gives the focus back', async (t) => {
  rig(t);
  reset({ savedProjects: [project('p', '/work/p', 'One'), project('q', '/work/p', 'Two')] });
  const view = await mountSidebar();
  const frame = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));
  const emoji = () => view.host.querySelector('.project-mark-panel input') as HTMLInputElement;
  const compose = (text: string, composing: boolean) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(emoji(), text);
      emoji().dispatchEvent(new window.InputEvent('input', { bubbles: true, isComposing: composing }) as any);
      if (!composing) emoji().dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true }) as any);
    });
  try {
    await flush();
    const more = view.$('.project-row .row-actions button') as HTMLButtonElement;
    await act(async () => more.focus());
    await click(more);
    await click(item(view.host, 'Icon and color'));
    await frame();
    assert.equal(document.activeElement, emoji());
    // the letters on the way to a candidate stay in the field
    await compose('x', true);
    await compose('xiao', true);
    assert.equal(emoji().value, 'xiao');
    assert.deepEqual(getState().prefs.projectMarks ?? {}, {});
    await compose('\u{1F604}', false);
    assert.equal(emoji().value, '\u{1F604}');
    // both saved entries of the folder find it, so a chat or the picker on either shows it
    assert.deepEqual(Object.keys(getState().prefs.projectMarks!).sort(), ['p', 'q']);
    await compose('\u{1F604}\u5c0f', false);
    assert.equal(emoji().value, '\u{1F604}');
    await press(emoji(), 'Escape');
    await frame();
    assert.equal(document.activeElement, more);
  } finally {
    await view.unmount();
  }
});

test('a row whose message box gave way to a card takes no files', async (t) => {
  rig(t);
  reset({ threadOrder: ['a'], threads: { a: thread('a', { cwd: '/home' }) }, prefs: { sidebarFolders: [] } });
  const view = await mountSidebar();
  try {
    await flush();
    const row = () => view.$('[data-sidebar-chat="a"]');
    await update({ ...getState(), pending: [{ id: 1, threadId: 'a', method: 'item/commandExecution/requestApproval', params: {} }] });
    assert.equal((await transfer(row(), 'dragover')).effect, 'none');
    await update({ ...getState(), pending: [], sessions: { a: { approvals: [{ id: 'x', method: 'sage/browser' }] } } });
    assert.equal((await transfer(row(), 'dragover')).effect, 'none');
    await update({ ...getState(), sessions: { a: { approvals: [] } } });
    assert.equal((await transfer(row(), 'dragover')).effect, 'copy');
  } finally {
    await view.unmount();
  }
});
