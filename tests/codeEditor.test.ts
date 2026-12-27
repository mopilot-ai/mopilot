// The Files pane's CodeMirror editor on its own (src/components/panels/files/editor/): find's ranges in the text, the language a file gets, a language that fails or arrives late, a file's own changes against the user's, and blame rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { LanguageDescription, language } from '@codemirror/language';
import { undo } from '@codemirror/commands';
import { createCodeEditor } from '../src/components/panels/files/editor/codeEditor.ts';
import { findRanges } from '../src/components/panels/files/editor/editorMarks.ts';
import { languageFor, loadLanguage } from '../src/components/panels/files/editor/editorLanguage.ts';
import { foldTerm } from '../src/lib/textFind.ts';

const host = () => document.body.appendChild(document.createElement('div'));
const make = (doc: string, extra: Partial<Parameters<typeof createCodeEditor>[1]> = {}) => {
  const edits: string[] = [];
  const saves: number[] = [];
  const editor = createCodeEditor(host(), {
    doc,
    name: 'a.txt',
    lang: 'text',
    wrap: false,
    onChange: (t) => edits.push(t),
    onSave: () => saves.push(1),
    ...extra,
  });
  return { editor, edits, saves };
};

test('find’s ranges fold case and runs of space, and end after a character outside the basic plane', () => {
  assert.deepEqual(findRanges('Apple  pie\napple', foldTerm('apple pie')), [{ from: 0, to: 10 }]);
  assert.deepEqual(findRanges('aaaa', 'aa'), [
    { from: 0, to: 2 },
    { from: 2, to: 4 },
  ]);
  assert.deepEqual(findRanges('x😀y', foldTerm('x😀')), [{ from: 0, to: 3 }], 'the emoji’s two code units are in the match');
  assert.deepEqual(findRanges('abc', 'z'), []);
});

test('a file’s language comes from its name, else the highlighter’s id; one CodeMirror lacks is drawn plain', async () => {
  assert.equal(languageFor('main.py', 'python')?.name, 'Python');
  assert.equal(languageFor('Dockerfile.unknown-ext', 'go')?.name, 'Go', 'the highlighter’s id when the name says nothing');
  assert.equal(languageFor('notes.zzz', 'text'), null);
  assert.equal(await loadLanguage('notes.zzz', 'text'), null);
  assert.ok(await loadLanguage('a.json', 'json'));
});

test('a language that fails to load leaves the file plain and editable; one arriving after the editor closed is dropped', async () => {
  const broken = LanguageDescription.of({ name: 'Broken', extensions: ['brk'], load: () => Promise.reject(new Error('chunk failed')) });
  const failed = make('x', { name: 'a.brk', languages: [broken] });
  await failed.editor.language;
  assert.equal(failed.editor.view.state.facet(language), null);
  failed.editor.destroy();
  let release!: () => void;
  const slow = LanguageDescription.of({
    name: 'Slow',
    extensions: ['slw'],
    load: async () => {
      await new Promise<void>((r) => (release = r));
      return (await LanguageDescription.matchFilename((await import('@codemirror/language-data')).languages, 'a.json')!.load())!;
    },
  });
  const late = make('x', { name: 'a.slw', languages: [slow] });
  await new Promise((r) => setTimeout(r, 0));
  late.editor.destroy();
  release();
  await late.editor.language;
});

test('the file’s own new text makes no edit; the user’s typing does; ⌘S saves and a composing key does not', () => {
  const { editor, edits, saves } = make('one\ntwo');
  editor.setText('one\ntwo');
  editor.setText('one\nTWO');
  assert.equal(editor.view.state.doc.toString(), 'one\nTWO');
  assert.deepEqual(edits, [], 'a reload or discard is not an edit');
  editor.view.dispatch({ changes: { from: 0, insert: '!' }, userEvent: 'input.type' });
  assert.deepEqual(edits, ['!one\nTWO']);
  const press = (init: KeyboardEventInit) =>
    editor.view.contentDOM.dispatchEvent(new (window as any).KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  press({ key: 's', metaKey: true });
  press({ key: 's', ctrlKey: true, isComposing: true });
  press({ key: 's', ctrlKey: true, shiftKey: true });
  assert.deepEqual(saves, [1]);
  editor.destroy();
});

test('undo takes back only the user’s own typing, never the file’s changes between it', () => {
  const { editor, edits } = make('abc');
  editor.view.dispatch({ changes: { from: 3, insert: 'd' }, userEvent: 'input.type' });
  editor.setText('abcdEXT');
  assert.equal(undo(editor.view), true);
  assert.equal(editor.view.state.doc.toString(), 'abcEXT', 'the typing, not the write that followed it at once');
  assert.equal(undo(editor.view), false, 'nothing of the file’s to take back');
  assert.deepEqual(edits, ['abcd', 'abcEXT']);
  // with no typing at all, undo after the file changed does nothing (no edit reverting an agent's write)
  const fresh = make('one\ntwo');
  fresh.editor.setText('one\nAGENT');
  assert.equal(undo(fresh.editor.view), false);
  assert.deepEqual(fresh.edits, []);
  editor.destroy();
  fresh.editor.destroy();
});

test('marked lines keep their numbers through a reload, and a mark past the end scrolls to the top', () => {
  const { editor } = make('a\nb\nc');
  const marked = () => [...editor.view.dom.querySelectorAll('.file-preview-target')].map((el) => el.textContent);
  editor.markLines(2, 3, true);
  assert.deepEqual(marked(), ['b', 'c']);
  editor.setText('A\nB');
  assert.deepEqual(marked(), ['B'], 'the lines the text still has');
  editor.view.scrollDOM.scrollTop = 40;
  editor.markLines(9, 9, true);
  assert.deepEqual(marked(), []);
  assert.equal(editor.view.scrollDOM.scrollTop, 0);
  editor.destroy();
});

test('blame rows name a commit once per run, say when a line is not committed, and stay blank past the lines given', () => {
  const now = 1_700_000_000_000;
  const line = (sha: string, uncommitted = false) => ({ sha, author: 'Ada', time: now / 1000, summary: `about ${sha}`, uncommitted });
  const { editor } = make('a\nb\nc\nd');
  editor.setBlame([line('1'.repeat(40)), line('1'.repeat(40)), line('0'.repeat(40), true)]);
  const rows = [...editor.view.dom.querySelectorAll('.file-blame-row')];
  assert.equal(rows.length, 4);
  assert.match(rows[0].textContent!, /^1111111 Ada/);
  assert.ok(rows[0].querySelector('.file-blame-age'), 'with its age');
  assert.equal(rows[0].getAttribute('title'), `about ${'1'.repeat(40)}`);
  assert.equal(rows[1].textContent, '​');
  assert.equal(rows[2].textContent, 'Not committed yet');
  assert.equal(rows[2].getAttribute('title'), null);
  assert.equal(rows[3].textContent, '​', 'a line blame has no answer for');
  // the same rows again after an edit are kept, not drawn again
  editor.view.dispatch({ changes: { from: 7, insert: 'x' } });
  assert.equal(editor.view.dom.querySelectorAll('.file-blame-row')[0], rows[0]);
  editor.setBlame(null);
  assert.equal(editor.view.dom.querySelector('.file-blame'), null);
  editor.destroy();
});

test('an editor disconnected or closed before its server client loads connects nothing', async () => {
  const statuses: unknown[] = [];
  const target = { root: '/r', path: '/r/a.ts' };
  const early = make('x', { name: 'a.ts', lang: 'typescript' });
  early.editor.connectLanguageServer(target, (s) => statuses.push(s))();
  const closed = make('x', { name: 'a.ts', lang: 'typescript' });
  closed.editor.connectLanguageServer(target, (s) => statuses.push(s));
  closed.editor.destroy();
  await import('../src/components/panels/files/editor/editorLsp.ts');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(statuses, []);
  early.editor.destroy();
});

test('code navigation’s editor calls: the caret, a jump to the nearest line holding the word, and no server to ask', async () => {
  const { editor } = make('one\ntwo\nthree\n');
  assert.equal(editor.goToPlace(1, 99, 'two'), 2);
  assert.deepEqual(editor.caret(), { offset: 7, line: 2, column: 3 });
  assert.equal(await editor.ask('definition', 0), null);
  editor.destroy();
});
