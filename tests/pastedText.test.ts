// Large pastes become a file chip: the byte threshold, names, labels, the plain-paste chord and the chips whose file is gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PASTE_FILE_BYTES, PASTE_MAX_BYTES, pasteDisposition, pastedTextLabel, pastedTextName, utf8Bytes } from '../shared/pastedText.mjs';
import { window as dom } from './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';

let clipboardText = '';
const matchStyle: number[] = [];
installNativeStub({
  clipboard: { readText: async () => clipboardText, pasteMatchStyle: async () => void matchStyle.push(1) },
  fs: {
    exists: async (p: string) => {
      if (p.includes('broken')) throw new Error('unreadable');
      return !p.includes('gone');
    },
  },
});
const { isPlainPasteChord, pastePlain, pasteMatchStyle } = await import('../src/lib/plainPaste.ts');
const { missingPaths, pastedTextChips, pastedTextGone } = await import('../src/lib/pastedTextFiles.ts');

test('the threshold counts UTF-8 bytes, not characters', () => {
  assert.equal(pasteDisposition('a'.repeat(PASTE_FILE_BYTES - 1)), 'inline');
  assert.equal(pasteDisposition('a'.repeat(PASTE_FILE_BYTES)), 'attach');
  // 10923 three-byte characters: 10923 chars but 32769 bytes
  assert.equal(pasteDisposition('あ'.repeat(10_923)), 'attach');
  assert.equal(pasteDisposition('あ'.repeat(10_922)), 'inline');
  // short by length, so never encoded
  assert.equal(pasteDisposition('あ'.repeat(100)), 'inline');
  assert.equal(utf8Bytes('あ😀'), 7);
});

test('a paste over the attach limit is too big, one at the limit is not', () => {
  assert.equal(pasteDisposition('a'.repeat(PASTE_MAX_BYTES)), 'attach');
  assert.equal(pasteDisposition('a'.repeat(PASTE_MAX_BYTES + 1)), 'too-big');
});

test('each paste gets the first free name', () => {
  assert.equal(pastedTextName([]), 'pasted-text.txt');
  assert.equal(pastedTextName(['pasted-text.txt']), 'pasted-text-2.txt');
  assert.equal(pastedTextName(['pasted-text.txt', 'pasted-text-3.txt', 'x.txt']), 'pasted-text-2.txt');
  assert.equal(pastedTextName(['pasted-text-2.txt']), 'pasted-text.txt');
});

test('the chip label shows the name without its extension and the size; other attachments have none', () => {
  assert.equal(
    pastedTextLabel({
      kind: 'file',
      name: 'pasted-text.txt',
      bytes: 48 * 1024,
    }),
    'Pasted text · 48 KB',
  );
  assert.equal(
    pastedTextLabel({
      kind: 'file',
      name: 'pasted-text-2.txt',
      bytes: 1.5 * 1024 * 1024,
    }),
    'Pasted text 2 · 1.5 MB',
  );
  assert.equal(pastedTextLabel({ kind: 'file', name: 'pasted-text.txt', bytes: 3 }), 'Pasted text · 1 KB');
  // a draft from before the size was kept still reads
  assert.equal(pastedTextLabel({ kind: 'file', name: 'pasted-text.txt' }), 'Pasted text');
  assert.equal(pastedTextLabel({ kind: 'image', name: 'pasted-text.txt' }), null);
  assert.equal(pastedTextLabel({ kind: 'file', name: 'notes.txt' }), null);
});

test('the plain chord is Command-Shift-V on a Mac and Control-Shift-V elsewhere, never with Alt', () => {
  const e = {
    key: 'v',
    shiftKey: true,
    altKey: false,
    metaKey: true,
    ctrlKey: false,
  };
  assert.equal(isPlainPasteChord(e, true), true);
  assert.equal(isPlainPasteChord({ ...e, key: 'V' }, true), true);
  assert.equal(isPlainPasteChord({ ...e, metaKey: false, ctrlKey: true }, true), false);
  assert.equal(isPlainPasteChord({ ...e, metaKey: false, ctrlKey: true }, false), true);
  assert.equal(isPlainPasteChord({ ...e, metaKey: true, ctrlKey: false }, false), false);
  assert.equal(isPlainPasteChord({ ...e, shiftKey: false }, true), false);
  assert.equal(isPlainPasteChord({ ...e, altKey: true }, true), false);
  assert.equal(isPlainPasteChord({ ...e, key: 'c' }, true), false);
});

test('the plain paste hands the clipboard text over cleaned, and nothing when the clipboard has no text', async () => {
  const got: string[] = [];
  clipboardText = 'a\u200Bb';
  await pastePlain((t) => got.push(t));
  clipboardText = '';
  await pastePlain((t) => got.push(t));
  assert.deepEqual(got, ['ab']);
});

test('a chip whose file is gone is labelled so; a size is not shown for it', () => {
  assert.equal(pastedTextLabel({ kind: 'file', name: 'pasted-text-3.txt', bytes: 5000 }, true), 'Pasted text 3 · file missing');
  assert.equal(pastedTextLabel({ kind: 'file', name: 'pasted-text.txt' }, true), 'Pasted text · file missing');
  assert.equal(pastedTextLabel({ kind: 'file', name: 'notes.txt' }, true), null);
});

test('the chips among the attachments are the pasted ones; those whose file is not there are named, and a lookup that fails counts as there', async () => {
  const chips = [
    { kind: 'file', name: 'pasted-text.txt', path: '/d/a.txt' },
    { kind: 'file', name: 'pasted-text-2.txt', path: '/d/b.txt' },
  ] as any[];
  const all = [
    ...chips,
    { kind: 'file', name: 'x.txt', path: '/d/x.txt' },
    { kind: 'image', name: 'pasted-text.txt', path: '/d/i.png' },
  ] as any[];
  assert.deepEqual(pastedTextChips(all), chips);
  assert.deepEqual(await missingPaths([]), new Set());
  assert.deepEqual(
    await missingPaths(['/d/a.txt', '/d/gone-1.txt', '/d/broken.txt', '/d/gone-2.txt']),
    new Set(['/d/gone-1.txt', '/d/gone-2.txt']),
  );
});

test('a message without a pasted text waits for no lookup: the answer is there at once', async () => {
  assert.equal(pastedTextGone([]), false);
  assert.equal(pastedTextGone([{ kind: 'file', name: 'x.txt', path: '/d/gone-1.txt' }] as any[]), false);
  assert.equal(await pastedTextGone([{ kind: 'file', name: 'pasted-text.txt', path: '/d/a.txt' }] as any[]), false);
  assert.equal(await pastedTextGone([{ kind: 'file', name: 'pasted-text.txt', path: '/d/gone-1.txt' }] as any[]), true);
});

test('Edit → Paste and Match Style goes to the composer holding focus as a plain paste, and to any other field as its own match-style paste', () => {
  const heard: string[] = [];
  const hear = (e: any) => heard.push(e.target.dataset.composerChat);
  dom.addEventListener('paste-plain', hear);
  const wrap = document.createElement('div');
  wrap.dataset.composerChat = 'a';
  const box = document.createElement('div');
  // the DOM stub has no layout: its isContentEditable reads the attribute
  Object.defineProperty(box, 'isContentEditable', { value: true });
  box.tabIndex = 0;
  const field = document.createElement('input');
  wrap.append(box, field);
  document.body.append(wrap);
  try {
    box.focus();
    pasteMatchStyle();
    assert.deepEqual(heard, ['a']);
    assert.equal(matchStyle.length, 0);
    // a plain field beside it, and a field outside any composer, paste as themselves
    field.focus();
    pasteMatchStyle();
    document.body.focus();
    pasteMatchStyle();
    assert.deepEqual(heard, ['a']);
    assert.equal(matchStyle.length, 2);
  } finally {
    dom.removeEventListener('paste-plain', hear);
    wrap.remove();
  }
});

test('a plain paste over 1 MB says so and changes nothing; the message points only to what can work', async () => {
  const { tooLongToPasteMessage, plainPasteTooLong, PLAIN_PASTE_MAX_BYTES } = await import('../shared/pastedText.mjs');
  assert.equal(plainPasteTooLong('a'.repeat(PLAIN_PASTE_MAX_BYTES)), false);
  assert.equal(plainPasteTooLong('a'.repeat(PLAIN_PASTE_MAX_BYTES + 1)), true);
  assert.equal(plainPasteTooLong('あ'.repeat(PLAIN_PASTE_MAX_BYTES / 3)), false);
  assert.equal(plainPasteTooLong('あ'.repeat(PLAIN_PASTE_MAX_BYTES / 3 + 1)), true);
  const mid = 'a'.repeat(PLAIN_PASTE_MAX_BYTES + 1);
  const huge = 'a'.repeat(PASTE_MAX_BYTES + 1);
  assert.equal(tooLongToPasteMessage(mid, true, '⌘V'), 'Too long to paste as text. Press ⌘V to attach it.');
  assert.equal(tooLongToPasteMessage(huge, true, '⌘V'), 'Too long to paste as text. Save it as a file and attach that.');
  assert.equal(tooLongToPasteMessage(mid, false, '⌘V'), 'Too long to paste as text.');
  const got: string[] = [];
  clipboardText = mid;
  await pastePlain((t) => got.push(t));
  await pastePlain(
    (t) => got.push(t),
    () => true,
  );
  assert.deepEqual(got, [], 'nothing inserted');
});
