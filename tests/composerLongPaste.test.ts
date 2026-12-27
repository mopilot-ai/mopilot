// A paste of many lines goes into the composer as the blocks the editor makes, in one edit, and reads back as the text pasted; a few lines still go in as text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { mount } from './support/composer-list-editor.ts';
import { insertHTML } from './support/composer-dom.ts';
import { insertComposerText } from '../src/components/composer/composerReferenceChips.ts';
import { composerLinesHtml } from '../src/lib/composerBlockEdit.ts';
import { hasManyLines, MANY_LINES } from '../shared/pastedText.mjs';

/** Paste into the box at its end, counting the native edits made. */
async function pasteInto(start: string, text: string) {
  const m = await mount(start);
  const original = document.execCommand;
  const commands: string[] = [];
  try {
    m.el.focus();
    const range = window.document.createRange();
    range.selectNodeContents(m.el);
    range.collapse(false);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.execCommand = (command: string, ui?: boolean, value?: string) => {
      commands.push(command);
      return command === 'insertText' ? false : insertHTML(command, ui ?? false, value ?? '');
    };
    insertComposerText(m.el, text);
    return { value: m.el.value as string, commands, divs: m.el.querySelectorAll('div').length };
  } finally {
    document.execCommand = original;
    await m.close();
  }
}

test('lines are counted from the threshold on', () => {
  assert.equal(hasManyLines('a\n'.repeat(MANY_LINES - 2)), false);
  assert.equal(hasManyLines('a\n'.repeat(MANY_LINES - 1)), true);
  assert.equal(hasManyLines('no breaks'), false);
});

test('many lines go in as one insertHTML and read back equal: empty lines, leading spaces, tabs, markup characters, a final newline', async () => {
  const lines = Array.from({ length: 300 }, (_, i) => (i % 7 === 0 ? '' : i % 5 === 0 ? `  \tindent <&> ${i}` : `line ${i}`));
  for (const text of [lines.join('\n'), `${lines.join('\n')}\n`, `\n\n${lines.join('\n')}`]) {
    const done = await pasteInto('', text);
    assert.deepEqual(done.commands, ['insertHTML'], 'one edit, not one per line');
    assert.equal(done.value, text);
  }
});

test('a few lines are inserted as text, as before', async () => {
  const done = await pasteInto('', 'one\ntwo\nthree');
  assert.deepEqual(done.commands, ['insertText']);
});

test('the markup built for lines never carries the text as markup', () => {
  const html = composerLinesHtml('<img src=x onerror=alert(1)>\n\n a');
  assert.equal(html, '<div>&lt;img src=x onerror=alert(1)&gt;</div><div><br></div><div> a</div>');
});
