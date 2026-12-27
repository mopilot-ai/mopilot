// Hidden characters are removed where text enters a prompt: composer paste and drop, quoted selections, agent-question answers.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { iconStubs, mockSource } from './support/stubs.ts';
import type { Attachment } from '../src/store/types.ts';
import { installNativeStub } from './support/ports/native.ts';

let clip = '';
const pasteMatchStyle: number[] = [];
installNativeStub({
  clipboard: { readText: async () => clip, pasteMatchStyle: async () => void pasteMatchStyle.push(1) },
  fs: { exists: async (p: string) => !p.includes('gone') },
});

mock.module('../src/components/markdown/SkillLink.tsx', {
  namedExports: { openSkill: () => {} },
});
const opened: string[] = [];
mock.module('../src/session/open.ts', {
  namedExports: {
    openFile: () => {},
    openMessagePath: () => {},
    openPath: () => {},
    openMessageLink: (p: string) => opened.push(p),
  },
});
mockSource('src/components/ui/icons.tsx', iconStubs());
const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { ComposerInput } = await import('../src/components/composer/ComposerInput.tsx');
const { ComposerAttachments } = await import('../src/components/composer/ComposerAttachments.tsx');
const { QuestionCard } = await import('../src/components/thread/QuestionCard.tsx');
const { receiveComposerSelection } = await import('../src/lib/composerEvents.ts');
const { get, set } = await import('../src/store/core.ts');

const notices = () => get().toasts.map((t) => t.text);
const reset = () => set({ toasts: [] });
const ZW = '\u200B';

async function mountInput(extra: Record<string, unknown> = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let el: any = null;
  const keys: string[] = [];
  await act(() =>
    root.render(
      createElement(ComposerInput, {
        ref: (n: any) => (el = n),
        value: '',
        attachments: [],
        placeholder: 'x',
        disabled: false,
        hidden: false,
        onKeyDown: (e: any) => keys.push(e.key),
        onPaste() {},
        onSelect() {},
        onChange() {},
        ...extra,
      } as any),
    ),
  );
  return {
    keys,
    get el() {
      return el;
    },
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
function recordInserts() {
  const calls: any[][] = [];
  const original = document.execCommand;
  (document as any).execCommand = (...a: any[]) => (calls.push(a), true);
  return { calls, restore: () => (document.execCommand = original) };
}
const clipboard = (text: string) => {
  const data = new window.DataTransfer();
  data.setData('text/plain', text);
  return new window.ClipboardEvent('paste', {
    bubbles: true,
    cancelable: true,
    clipboardData: data,
  });
};

test('pasted text loses its hidden characters and one notice says how many', async () => {
  reset();
  const rec = recordInserts();
  const m = await mountInput();
  try {
    await act(async () => void m.el.dispatchEvent(clipboard(`hi${ZW}${ZW} there`)));
    assert.deepEqual(rec.calls, [['insertText', false, 'hi there']]);
    assert.deepEqual(notices(), ['Removed 2 hidden characters (zero-width).']);
    reset();
    await act(async () => void m.el.dispatchEvent(clipboard('clean')));
    assert.deepEqual(notices(), []);
  } finally {
    rec.restore();
    await m.close();
  }
});

test('Command-Shift-V pastes the clipboard inline at once, cleaned and whatever its size; other keys paste nothing', async () => {
  reset();
  const rec = recordInserts();
  const m = await mountInput();
  try {
    const press = async (init: object) => {
      const ev = new window.KeyboardEvent('keydown', { key: 'v', bubbles: true, cancelable: true, ...init });
      await act(async () => void m.el.dispatchEvent(ev));
      await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
      return ev.defaultPrevented;
    };
    clip = `${'a'.repeat(40 * 1024)}${ZW}`;
    assert.equal(await press({ metaKey: true }), false);
    // Option with it is the Edit menu's key, not this one
    assert.equal(await press({ metaKey: true, shiftKey: true, altKey: true }), false);
    assert.deepEqual(rec.calls, []);
    // the chord is the composer's alone: Chromium's own paste is cancelled, so nothing pastes twice
    assert.equal(await press({ metaKey: true, shiftKey: true }), true);
    assert.deepEqual(rec.calls, [['insertText', false, 'a'.repeat(40 * 1024)]]);
    assert.deepEqual(notices(), ['Removed 1 hidden character (zero-width).']);
    // a mention in it becomes its chip, as in a small paste
    rec.calls.length = 0;
    clip = 'see @notes.md';
    await press({ metaKey: true, shiftKey: true });
    assert.equal(rec.calls[0][0], 'insertHTML');
    // an empty clipboard pastes nothing
    rec.calls.length = 0;
    clip = '';
    assert.equal(await press({ metaKey: true, shiftKey: true }), true);
    assert.deepEqual(rec.calls, []);
    // keys the page handles itself still reach it
    assert.deepEqual(m.keys, ['v', 'v']);
  } finally {
    rec.restore();
    await m.close();
  }
});

test('the plain chord does nothing in a busy composer, and the Edit menu paste goes to the composer holding focus only', async () => {
  reset();
  const rec = recordInserts();
  const busy = await mountInput({ disabled: true });
  clip = 'text';
  try {
    const chord = new window.KeyboardEvent('keydown', { key: 'v', metaKey: true, shiftKey: true, bubbles: true, cancelable: true });
    await act(async () => void busy.el.dispatchEvent(chord));
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    assert.equal(chord.defaultPrevented, true);
    assert.deepEqual(rec.calls, []);
    await busy.close();
    const m = await mountInput();
    // the composer's own wrapper is the nearest ancestor that names a chat
    const wrap = m.el.parentElement as HTMLElement;
    wrap.setAttribute('data-composer-chat', '');
    wrap.setAttribute('data-composer-main', 'true');
    try {
      await act(async () => void m.el.dispatchEvent(new window.CustomEvent('paste-plain', { bubbles: true })));
      await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
      assert.deepEqual(rec.calls, [['insertText', false, 'text']]);
      // an event aimed at another composer is not this one's
      rec.calls.length = 0;
      const other = document.createElement('div');
      other.setAttribute('data-composer-chat', 'x');
      document.body.append(other);
      await act(async () => void other.dispatchEvent(new window.CustomEvent('paste-plain', { bubbles: true }) as any));
      await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
      assert.deepEqual(rec.calls, []);
      other.remove();
    } finally {
      await m.close();
    }
  } finally {
    rec.restore();
  }
});

test('text dropped from another app lands at the drop point, cleaned; files, empty drops and a busy composer do nothing', async () => {
  reset();
  const rec = recordInserts();
  const range = document.createRange();
  (document as any).caretRangeFromPoint = () => range;
  const m = await mountInput();
  const drop = async (data: any, target: any = m) => {
    const ev = new window.Event('drop', {
      bubbles: true,
      cancelable: true,
    }) as any;
    ev.dataTransfer = data;
    ev.clientX = 3;
    ev.clientY = 4;
    await act(async () => void target.el.dispatchEvent(ev));
    return ev.defaultPrevented;
  };
  const text = (t: string, files: any[] = []) => ({ files, getData: () => t });
  try {
    assert.equal(await drop(text(`a${ZW}b`)), true);
    assert.deepEqual(rec.calls, [['insertText', false, 'ab']]);
    assert.equal(window.getSelection()!.rangeCount, 1);
    assert.deepEqual(notices(), ['Removed 1 hidden character (zero-width).']);
    rec.calls.length = 0;
    // no caret under the pointer: it goes where the caret is
    (document as any).caretRangeFromPoint = undefined;
    await drop(text('plain'));
    assert.deepEqual(rec.calls, [['insertText', false, 'plain']]);
    rec.calls.length = 0;
    assert.equal(await drop(text('x', [{}])), false);
    assert.equal(await drop(text('')), false);
    // a drag that began inside the editor is not inserted twice
    await act(async () => void m.el.dispatchEvent(new window.Event('dragstart', { bubbles: true })));
    assert.equal(await drop(text('mine')), false);
    await act(async () => void m.el.dispatchEvent(new window.Event('dragstart', { bubbles: true })));
    await act(async () => void m.el.dispatchEvent(new window.Event('dragend', { bubbles: true })));
    assert.equal(await drop(text('after')), true);
    assert.deepEqual(rec.calls, [['insertText', false, 'after']]);
    rec.calls.length = 0;
    await m.close();
    const busy = await mountInput({ disabled: true });
    assert.equal(await drop(text('x'), busy), false);
    assert.deepEqual(rec.calls, []);
    await busy.close();
  } finally {
    rec.restore();
  }
});

function selectionEvent(detail: any) {
  return new CustomEvent('composer-add-selection', {
    detail: { threadId: 't', handled: false, ...detail },
  });
}
const receive = (event: Event) => {
  const got: Attachment[] = [];
  receiveComposerSelection(event, 't', {
    appendSelection: (a) => (got.push(a), { committed: true }),
    focus() {},
    current: () => true,
    retainSelection() {},
  });
  return got;
};

test('a quoted selection loses hidden characters whether it arrives as text, as a comment or as a ready attachment', () => {
  reset();
  assert.equal(receive(selectionEvent({ text: `q${ZW}uote` }))[0].text, 'quote');
  assert.deepEqual(notices(), ['Removed 1 hidden character (zero-width).']);
  assert.equal(receive(selectionEvent({ text: `c${ZW}x`, comment: 'why' }))[0].text, 'cx');
  const ready = {
    kind: 'selection',
    path: '',
    name: 'A',
    text: `r${ZW}${ZW}d`,
    annotation: 'n',
  } as Attachment;
  const got = receive(selectionEvent({ text: 'ignored', attachment: ready }));
  assert.equal(got[0].text, 'rd');
  assert.equal(got[0].annotation, 'n');
  assert.equal(ready.text, `r${ZW}${ZW}d`);
  reset();
  const textless = { kind: 'selection', path: '', name: 'A' } as Attachment;
  assert.strictEqual(receive(selectionEvent({ text: 'ignored', attachment: textless }))[0], textless);
  assert.deepEqual(notices(), []);
});

test('a pasted answer to an agent question loses hidden characters in place; a clean paste is left to the browser', async () => {
  reset();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host as any);
  const replies: any[] = [];
  await act(() =>
    root.render(
      createElement(QuestionCard, {
        req: {
          id: 'r',
          params: { questions: [{ id: 'q', header: 'H', question: 'Why?' }] },
        },
        agent: 'Codex',
        onAnswer: (...a: any[]) => replies.push(a),
      } as any),
    ),
  );
  try {
    const field = host.querySelector('.question-other-input') as HTMLTextAreaElement;
    // the browser's insertText: at the caret, replacing the selection, an input event (the caret then follows the text, as the browser's own)
    const original = document.execCommand;
    (document as any).execCommand = (_c: string, _u: boolean, text: string) => {
      field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
      field.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
      return true;
    };
    const paste = async (text: string, from = 0, to = from) => {
      field.setSelectionRange(from, to);
      const ev = clipboard(text);
      await act(async () => void field.dispatchEvent(ev as unknown as Event));
      return ev.defaultPrevented;
    };
    assert.equal(await paste(`a${ZW}b`), true);
    assert.equal(field.value, 'ab');
    assert.deepEqual(notices(), ['Removed 1 hidden character (zero-width).']);
    // the paste replaces a selection in the middle
    assert.equal(await paste(`X${ZW}`, 1, 2), true);
    assert.equal(field.value, 'aX');
    // and goes in at the caret, not the end
    assert.equal(await paste(`Y${ZW}`, 1), true);
    assert.equal(field.value, 'aYX');
    document.execCommand = original;
    reset();
    assert.equal(await paste('plain'), false);
    assert.deepEqual(notices(), []);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test('a pasted-text chip shows its name and size and previews on click; other files keep their plain name', async () => {
  opened.length = 0;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host as any);
  const items: Attachment[] = [
    {
      kind: 'file',
      name: 'pasted-text-2.txt',
      path: '/tmp/pasted-text-1.txt',
      bytes: 48 * 1024,
    },
    { kind: 'file', name: 'notes.txt', path: '/tmp/notes.txt' },
  ];
  await act(() =>
    root.render(
      createElement(ComposerAttachments, {
        attachments: items,
        onChange() {},
        onFocus() {},
      } as any),
    ),
  );
  try {
    const names = [...host.querySelectorAll('.attachment-name')];
    assert.deepEqual(
      names.map((n) => n.textContent),
      ['Pasted text 2 · 48 KB', 'notes.txt'],
    );
    assert.equal(names[0].tagName, 'BUTTON');
    assert.equal(names[1].tagName, 'SPAN');
    await act(async () => (names[0] as HTMLElement).click());
    assert.deepEqual(opened, ['/tmp/pasted-text-1.txt']);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test('a pasted-text chip whose file is gone says so on the chip, and a chip with its file does not', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host as any);
  const chip = (name: string, path: string): Attachment => ({ kind: 'file', name, path, bytes: 40 * 1024 });
  const render = (items: Attachment[]) =>
    act(() => root.render(createElement(ComposerAttachments, { attachments: items, onChange() {}, onFocus() {} } as any)));
  try {
    await render([chip('pasted-text.txt', '/data/pasted-text-here.txt'), chip('pasted-text-2.txt', '/data/pasted-text-gone.txt')]);
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    const labels = () => [...host.querySelectorAll('.attachment-name')].map((n) => n.textContent);
    assert.deepEqual(labels(), ['Pasted text · 40 KB', 'Pasted text 2 · file missing']);
    const rows = [...host.querySelectorAll('.attachment')];
    assert.equal(rows[0].classList.contains('missing'), false);
    assert.equal(rows[0].getAttribute('title'), '/data/pasted-text-here.txt');
    assert.equal(rows[1].classList.contains('missing'), true);
    assert.equal(rows[1].getAttribute('title'), 'The pasted text is gone. Remove this and paste it again.');
    // removing it leaves the other as it was
    await render([chip('pasted-text.txt', '/data/pasted-text-here.txt')]);
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    assert.deepEqual(labels(), ['Pasted text · 40 KB']);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
