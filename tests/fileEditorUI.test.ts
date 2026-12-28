// A file edited in place in the side pane (src/components/panels/files/FileCode.tsx, FilePreview.tsx, FileFind.tsx, editor/):
// Save, ⌘S and Discard, a file changed under an edit, Tab, go to line, find in file, word wrap and blame (setup: tests/support/files-ui-kit.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { one, byText, settle, typeInto } from './support/shell-panels-kit.ts';
import {
  fx,
  act,
  createElement,
  FilePreview,
  calls,
  click,
  disk,
  getState,
  setState,
  hasDraft,
  key,
  preview,
  setFileDraft,
  type,
  editorView,
  shownCode,
  editorLoader,
} from './support/files-ui-kit.ts';

test('typing edits the file in place; Save (or ⌘S) writes it and the view reads it back', async () => {
  const r = await preview();
  const area = one(r.host, '.cm-content');
  assert.equal(area.getAttribute('aria-label'), 'Edit a.ts');
  assert.equal(area.getAttribute('contenteditable'), 'true');
  await type(area, 'one\nTWO\nthree');
  assert.equal(one(r.host, '[role="status"]').textContent, 'Unsaved changes');
  assert.equal(shownCode(r.host), 'one\nTWO\nthree');
  await key(area, { key: 's', metaKey: true, ctrlKey: true });
  await settle(act);
  assert.deepEqual(
    calls.find((c) => c[0] === 'writeText'),
    ['writeText', '/repo/a.ts', 'one\nTWO\nthree'],
  );
  assert.equal(r.host.querySelector('[role="status"]'), null);
  assert.equal(calls.filter((c) => c[0] === 'readText').length, 3, 'read at open, before writing, and again after');
  await type(one(r.host, '.cm-content'), 'again');
  await click(one(r.host, 'button', 'Save'));
  await settle(act);
  assert.equal(disk['/repo/a.ts'], 'again');
  // Ctrl-S saves too (the key off the Mac)
  await type(one(r.host, '.cm-content'), 'ctrl');
  await key(one(r.host, '.cm-content'), { key: 'S', ctrlKey: true });
  await settle(act);
  assert.equal(disk['/repo/a.ts'], 'ctrl');
  await r.unmount();
});

test('Discard drops the edit once the user agrees; a failed save says why and keeps it', async () => {
  const r = await preview();
  await type(one(r.host, '.cm-content'), 'mine');
  fx.writeResult = { ok: false, error: 'EROFS' };
  await click(one(r.host, 'button', 'Save'));
  await settle(act);
  assert.match(getState().toasts.at(-1)!.text, /Couldn't save a.ts: EROFS/);
  assert.equal(hasDraft('/repo/a.ts'), true);
  fx.confirmAnswer = false;
  await click(one(r.host, 'button', 'Discard'));
  assert.equal(hasDraft('/repo/a.ts'), true);
  fx.confirmAnswer = true;
  await click(one(r.host, 'button', 'Discard'));
  assert.equal(hasDraft('/repo/a.ts'), false);
  assert.equal(shownCode(r.host), 'one\ntwo\nthree');
  await r.unmount();
});

test('a file changed under an edit says so: Reload takes the file’s text, Keep my edits keeps editing', async () => {
  setFileDraft('/repo/a.ts', 'older text', 'my edit');
  const r = await preview();
  assert.match(one(r.host, '.file-stale').textContent!, /changed since you started editing/);
  assert.equal(shownCode(r.host), 'my edit');
  await click(one(r.host, '.file-stale button', 'Keep my edits'));
  assert.equal(r.host.querySelector('.file-stale'), null);
  assert.equal(hasDraft('/repo/a.ts'), true);
  setFileDraft('/repo/a.ts', 'older text', 'my edit');
  await settle(act);
  fx.confirmAnswer = false;
  await click(one(r.host, '.file-stale button', 'Reload'));
  assert.ok(r.host.querySelector('.file-stale'), 'saying no keeps the edit');
  fx.confirmAnswer = true;
  await click(one(r.host, '.file-stale button', 'Reload'));
  await settle(act);
  assert.equal(shownCode(r.host), 'one\ntwo\nthree');
  await r.unmount();
});

test('Tab indents as the file does; ⇧Tab and other keys are the browser’s', async () => {
  const r = await preview();
  const area = one(r.host, '.cm-content');
  await key(area, { key: 'Tab' });
  assert.equal(shownCode(r.host), '  one\ntwo\nthree', 'two spaces at the caret');
  await key(area, { key: 'Tab', shiftKey: true });
  await key(area, { key: 'a' });
  await key(area, { key: 's', altKey: true, metaKey: true, ctrlKey: true });
  await key(area, { key: 's', ctrlKey: true, isComposing: true });
  assert.equal(shownCode(r.host), '  one\ntwo\nthree');
  assert.equal(calls.filter((c) => c[0] === 'writeText').length, 0);
  // with lines selected, Tab indents each of them
  const view = editorView(r.host)!;
  await act(async () => view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } }));
  await key(area, { key: 'Tab' });
  assert.equal(shownCode(r.host), '    one\n  two\n  three');
  await r.unmount();
  // a file indented with tabs indents with a tab
  disk['/repo/t.ts'] = 'a\n\tb';
  const tabbed = await preview('/repo/t.ts');
  await key(one(tabbed.host, '.cm-content'), { key: 'Tab' });
  assert.equal(shownCode(tabbed.host), '\ta\n\tb');
  await tabbed.unmount();
});

test('⌃G (or the menu) opens go to line: a line in range goes there, one out of range says which lines there are', async () => {
  const r = await preview();
  await key(one(r.host, '.file-editor'), { key: 'g', ctrlKey: true });
  const input = one(r.host, '[aria-label="Go to line"]') as HTMLInputElement;
  assert.equal(input.placeholder, 'Go to line (1–3)');
  await act(async () => typeInto(input, '99'));
  await key(input, { key: 'Enter' });
  assert.equal(one(r.host, '.file-find .chat-find-count').textContent, 'Lines 1–3');
  await act(async () => typeInto(input, '2'));
  assert.equal(one(r.host, '.file-find .chat-find-count').textContent, '');
  await key(input, { key: 'Enter', isComposing: true });
  await key(input, { key: 'x' });
  await key(input, { key: 'Enter' });
  assert.equal(r.host.querySelector('[aria-label="Go to line"]'), null);
  assert.equal(one(r.host, '.file-preview-target').textContent, 'two');
  assert.equal(editorView(r.host)!.state.selection.main.head, 4, 'the caret at the line’s start');
  const menu = () => click(one(r.host, '.file-preview-head [aria-label="File actions"]'));
  await menu();
  await click(one(r.host, '[role="menuitem"]', 'Go to line…'));
  await key(one(r.host, '[aria-label="Go to line"]'), { key: 'Escape' });
  assert.equal(r.host.querySelector('[aria-label="Go to line"]'), null);
  assert.equal(document.activeElement, one(r.host, '.cm-content'), 'a closed bar gives the code the keyboard back');
  await menu();
  await click(one(r.host, '[role="menuitem"]', 'Go to line…'));
  await click(one(r.host, '[aria-label="Close go to line bar"]'));
  assert.equal(r.host.querySelector('[aria-label="Go to line"]'), null);
  assert.equal(document.activeElement, one(r.host, '.cm-content'));
  await key(one(r.host, '.file-editor'), { key: 'g', ctrlKey: true, metaKey: true });
  assert.equal(r.host.querySelector('[aria-label="Go to line"]'), null, '⌃⌘G is not go to line');
  await r.unmount();
});

test('find in file counts the matches, steps between them either way and closes with Escape', async () => {
  disk['/repo/a.ts'] = 'apple\nbanana apple\ncherry';
  {
    const r = await preview();
    // ⌘F with focus in the file comes as this event (src/session/appShortcuts.ts)
    await act(async () => void one(r.host, '.file-view').dispatchEvent(new (window as any).CustomEvent('find-in-file')));
    const input = one(r.host, 'input[aria-label="Find in file"]') as HTMLInputElement;
    const count = () => one(r.host, '.file-find .chat-find-count').textContent;
    assert.equal(count(), '');
    await act(async () => typeInto(input, 'APPLE'));
    await settle(act);
    assert.equal(count(), '1 of 2');
    const current = () => one(r.host, '.cm-find-current');
    assert.equal(current().textContent, 'apple');
    assert.equal(current().closest('.cm-line')!.textContent, 'apple', 'the first match is the current one');
    assert.equal(r.host.querySelectorAll('.cm-find-match').length, 1, 'the other match is marked too');
    await key(input, { key: 'Enter' });
    assert.equal(count(), '2 of 2');
    assert.equal(current().closest('.cm-line')!.textContent, 'banana apple');
    await key(input, { key: 'Enter', shiftKey: true });
    assert.equal(count(), '1 of 2');
    await click(one(r.host, '[aria-label="Previous match"]'));
    assert.equal(count(), '2 of 2');
    await click(one(r.host, '[aria-label="Next match"]'));
    assert.equal(count(), '1 of 2');
    await key(input, { key: 'Enter', isComposing: true });
    await key(input, { key: 'x' });
    assert.equal(count(), '1 of 2');
    await act(async () => typeInto(input, 'kiwi'));
    await settle(act);
    assert.equal(count(), 'No results');
    // an edit drawn plain before it is colored again is found in as typed
    await type(one(r.host, '.cm-content'), 'kiwi kiwi kiwi');
    await settle(act);
    assert.equal(count(), '1 of 3');
    await key(input, { key: 'Escape' });
    assert.equal(r.host.querySelector('input[aria-label="Find in file"]'), null);
    assert.equal(r.host.querySelector('.cm-find-match, .cm-find-current'), null, 'closing find clears its marks');
    assert.equal(document.activeElement, one(r.host, '.cm-content'), 'and gives the code the keyboard back');
    await click(one(r.host, 'button[aria-label="Find in file"]'));
    await click(one(r.host, '[aria-label="Close find"]'));
    assert.equal(r.host.querySelector('input[aria-label="Find in file"]'), null);
    assert.equal(document.activeElement, one(r.host, '.cm-content'));
    await r.unmount();
  }
});

test('Word wrap is remembered for every file view', async () => {
  const r = await preview();
  assert.equal(r.host.querySelector('.file-editor.wrap'), null);
  await click(one(r.host, '[aria-label="Word wrap"]'));
  assert.equal(getState().prefs.filesWrap, true);
  assert.ok(r.host.querySelector('.file-editor.wrap'));
  assert.ok(r.host.querySelector('.cm-content.cm-lineWrapping'));
  await click(one(r.host, '[aria-label="Word wrap"]'));
  assert.equal(getState().prefs.filesWrap, false);
  assert.equal(r.host.querySelector('.cm-lineWrapping'), null);
  await r.unmount();
});

const A = 'a'.repeat(40);
const blamed = [
  `${A} 1 1 2`,
  'author Ada',
  'author-time 1700000000',
  'summary First commit',
  '\tone',
  `${A} 2 2`,
  '\ttwo',
  `${'0'.repeat(40)} 3 3 1`,
  'author Not Committed Yet',
  'summary Uncommitted',
  '\tthree',
].join('\n');

test('Blame shows who last changed each line for the saved file, and takes turns with word wrap', async () => {
  fx.blame = async () => ({ ok: true, code: 0, stdout: blamed, stderr: '' });
  const r = await preview();
  assert.equal(r.host.querySelector('.file-blame'), null, 'off until asked for');
  await click(one(r.host, '[aria-label="Blame"]'));
  await settle(act);
  assert.equal(getState().prefs.filesBlame, true);
  assert.deepEqual(calls.at(-1), ['git', '/repo', 'blame', '--porcelain', '--', 'a.ts']);
  assert.equal(one(r.host, '[aria-label="Blame"]').getAttribute('title'), 'Blame: who last changed each line');
  const rows = [...r.host.querySelectorAll('.file-blame-row')];
  assert.equal(rows.length, 3, 'one row per line');
  assert.match(rows[0].textContent!, /^aaaaaaa Ada/);
  assert.equal(rows[0].getAttribute('title'), 'First commit');
  assert.equal(rows[1].textContent, '\u200b', 'a run of one commit names it once');
  assert.equal(rows[2].textContent, 'Not committed yet');
  // an unsaved edit moves lines: the column stays, blank, until the save
  await type(one(r.host, '.cm-content'), 'one\nnew\ntwo\nthree');
  assert.equal(r.host.querySelectorAll('.file-blame-row').length, 4);
  assert.equal(one(r.host, '.file-blame').textContent, '\u200b'.repeat(4));
  assert.equal(one(r.host, '[aria-label="Blame"]').getAttribute('title'), 'Blame shows after you save');
  setFileDraft('/repo/a.ts', 'one\ntwo\nthree', 'one\ntwo\nthree');
  // word wrap turns blame off, and blame turns word wrap off
  await click(one(r.host, '[aria-label="Word wrap"]'));
  assert.deepEqual([getState().prefs.filesWrap, getState().prefs.filesBlame], [true, false]);
  assert.equal(r.host.querySelector('.file-blame'), null);
  await click(one(r.host, '[aria-label="Blame"]'));
  assert.deepEqual([getState().prefs.filesWrap, getState().prefs.filesBlame], [false, true]);
  await click(one(r.host, '[aria-label="Blame"]'));
  assert.equal(getState().prefs.filesBlame, false);
  await r.unmount();
});

test('Blame outside a repository, for an untracked file, or when git fails says why on its button', async () => {
  setState((s: any) => ({ prefs: { ...s.prefs, filesBlame: true } }));
  const r = await preview();
  await settle(act);
  assert.equal(one(r.host, '[aria-label="Blame"]').getAttribute('title'), 'Blame: Not in a git repository');
  assert.equal(r.host.querySelector('.file-blame'), null);
  await r.unmount();
  fx.blame = async () => ({ ok: false, code: 128, stdout: '', stderr: "fatal: no such path 'a.ts' in HEAD" });
  const untracked = await preview();
  await settle(act);
  assert.equal(one(untracked.host, '[aria-label="Blame"]').getAttribute('title'), 'Blame: No history for this file yet');
  await untracked.unmount();
  fx.blame = async () => ({ ok: false, code: 128, stdout: '', stderr: 'fatal: something else' });
  const other = await preview();
  await settle(act);
  assert.equal(one(other.host, '[aria-label="Blame"]').getAttribute('title'), 'Blame: Could not read the file’s history');
  await other.unmount();
  fx.blame = async () => {
    throw new Error('spawn failed');
  };
  const failed = await preview();
  await settle(act);
  assert.equal(one(failed.host, '[aria-label="Blame"]').getAttribute('title'), 'Blame: Could not read the file’s history');
  await failed.unmount();
  // an answer that arrives after the view closed is dropped, whether git answered or failed
  for (const outcome of ['answer', 'fail'] as const) {
    let release!: () => void;
    fx.blame = () =>
      new Promise((resolve, reject) => {
        release = () => (outcome === 'answer' ? resolve({ ok: true, code: 0, stdout: blamed, stderr: '' }) : reject(new Error('late')));
      });
    const closed = await preview();
    await closed.unmount();
    release();
    await settle(act);
  }
});

test('a rendered Markdown file shows the edit typed in its source', async () => {
  disk['/repo/n.md'] = '# Title';
  setFileDraft('/repo/n.md', '# Title', '# Edited');
  const r = await preview('/repo/n.md');
  assert.equal(one(r.host, '[data-markdown]').textContent, '# Edited');
  await click(one(r.host, '.file-preview-head [aria-label="File actions"]'));
  assert.equal(byText(r.host, '[role="menuitem"]', 'Go to line').length, 0, 'no lines to go to in a rendered view');
  await r.unmount();
});

test('typing while the file-changed notice shows keeps the edit’s own base, so Save still asks before replacing', async () => {
  setFileDraft('/repo/a.ts', 'older text', 'my edit');
  const r = await preview();
  await type(one(r.host, '.cm-content'), 'my edit!');
  assert.ok(r.host.querySelector('.file-stale'), 'still says the file changed');
  fx.confirmAnswer = false;
  await click(one(r.host, 'button', 'Save'));
  await settle(act);
  assert.equal(disk['/repo/a.ts'], 'one\ntwo\nthree', 'the agent’s text stays');
  assert.equal(hasDraft('/repo/a.ts'), true);
  await r.unmount();
});

test('saving keeps the same editor (focus, caret and undo) and the view where it was', async () => {
  const r = await preview();
  const area = one(r.host, '.cm-content');
  area.focus();
  await type(area, 'one\ntwo\nthree!');
  await key(area, { key: 's', metaKey: true });
  await settle(act);
  assert.equal(one(r.host, '.cm-content'), area, 'not drawn again');
  assert.equal(editorView(r.host)!.state.doc.toString(), 'one\ntwo\nthree!');
  assert.equal(document.activeElement, area);
  assert.equal(r.host.querySelector('.center-pad'), null, 'no spinner in between');
  await r.unmount();
});

test('a shown file follows changes on disk; with an edit open, the notice says it changed', async () => {
  const r = await preview();
  disk['/repo/a.ts'] = 'agent wrote';
  await act(async () => void window.dispatchEvent(new (window as any).Event('focus')));
  await settle(act);
  assert.equal(shownCode(r.host), 'agent wrote');
  // ⌘Z does not take the agent's write back (that would be a draft reverting it)
  await key(one(r.host, '.cm-content'), { key: 'z', metaKey: true, ctrlKey: true });
  await key(one(r.host, '.cm-content'), { key: 'z', ctrlKey: true });
  assert.equal(shownCode(r.host), 'agent wrote');
  assert.equal(hasDraft('/repo/a.ts'), false);
  await type(one(r.host, '.cm-content'), 'mine');
  disk['/repo/a.ts'] = 'agent again';
  await act(async () => void window.dispatchEvent(new (window as any).Event('blur')));
  await act(async () => void window.dispatchEvent(new (window as any).Event('focus')));
  await settle(act);
  assert.ok(r.host.querySelector('.file-stale'));
  assert.equal(shownCode(r.host), 'mine');
  await r.unmount();
});

test('a Windows file shows, edits and saves with its own line endings', async () => {
  disk['/repo/a.ts'] = 'one\r\ntwo';
  const r = await preview();
  assert.equal(shownCode(r.host), 'one\ntwo');
  await type(one(r.host, '.cm-content'), 'one\nTWO');
  await click(one(r.host, 'button', 'Save'));
  await settle(act);
  assert.equal(disk['/repo/a.ts'], 'one\r\nTWO');
  await r.unmount();
});

test('a newly cited line takes the place of an earlier go-to-line jump', async () => {
  const r = await preview('/repo/a.ts', { line: 1 });
  await key(one(r.host, '.file-editor'), { key: 'g', ctrlKey: true });
  await act(async () => typeInto(one(r.host, '[aria-label="Go to line"]') as HTMLInputElement, '2'));
  await key(one(r.host, '[aria-label="Go to line"]'), { key: 'Enter' });
  assert.equal(one(r.host, '.file-preview-target').textContent, 'two');
  await r.rerender(createElement(FilePreview, { path: '/repo/a.ts', cwd: '/repo', line: 3 }));
  await settle(act);
  assert.equal(one(r.host, '.file-preview-target').textContent, 'three');
  await r.unmount();
});

test('a re-read that finds the file gone, binary, too large or unreadable keeps what the view shows', async () => {
  const r = await preview();
  const focus = async () => {
    await act(async () => void window.dispatchEvent(new (window as any).Event('blur')));
    await act(async () => void window.dispatchEvent(new (window as any).Event('focus')));
    await settle(act);
  };
  await focus();
  for (const text of [undefined, 'a\0b', 'x'.repeat(400_001), 'throw']) {
    if (text === undefined) delete disk['/repo/a.ts'];
    else disk['/repo/a.ts'] = text;
    await focus();
    assert.equal(shownCode(r.host), 'one\ntwo\nthree');
  }
  // a read still under way when the view goes changes nothing
  disk['/repo/a.ts'] = 'after the view went';
  let release!: () => void;
  fx.readGate = new Promise((resolve) => (release = resolve));
  await focus();
  await r.unmount();
  release();
  await settle(act);
});

test('the editor’s code fails to load: the view says so, and Retry fetches it again', async () => {
  const { module, import: fetch } = editorLoader;
  editorLoader.module = null;
  editorLoader.pending = null;
  let fail = true;
  editorLoader.import = () => (fail ? Promise.reject(new Error('chunk gone')) : fetch());
  try {
    const r = await preview();
    assert.match(one(r.host, '[role="alert"]').textContent!, /Could not load the editor: chunk gone/);
    fail = false;
    await click(one(r.host, 'button', 'Retry'));
    await settle(act);
    assert.equal(shownCode(r.host), 'one\ntwo\nthree');
    await r.unmount();
    // a later view draws at once, with no spinner, from the loaded code
    const again = await preview();
    assert.equal(again.host.querySelector('.center-pad'), null);
    await again.unmount();
  } finally {
    editorLoader.import = fetch;
    editorLoader.module = module;
    editorLoader.pending = Promise.resolve(module!);
  }
});

test('an empty failure to load the editor still says what failed', async () => {
  const { module, import: fetch } = editorLoader;
  editorLoader.module = null;
  editorLoader.pending = null;
  editorLoader.import = () => Promise.reject('');
  try {
    const r = await preview();
    assert.match(one(r.host, '[role="alert"]').textContent!, /^Could not load the editor$/);
    await r.unmount();
  } finally {
    editorLoader.import = fetch;
    editorLoader.module = module;
    editorLoader.pending = Promise.resolve(module!);
  }
});
