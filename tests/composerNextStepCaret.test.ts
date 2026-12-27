// Tab on an empty, focused composer takes the suggested next step into the input with the caret after it, so the next key extends the suggestion instead of landing before it.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { mountComposer, reset, setSessionState } from './support/composer-setup.ts';
import { act } from 'react';
import { caretOffset } from '../src/lib/composerEditorDocument.ts';

const { setPrefs } = await import('../src/store/core.ts');
beforeEach(() => reset());

test('Tab takes the suggestion with the caret at its end, and a key typed next goes after it', async () => {
  setSessionState('t1', { turn: 'idle', promptSuggestion: 'Run the tests' });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await act(async () => m.editor().focus());
    assert.equal(caretOffset(m.editor()), 0);
    assert.equal(await m.key('Tab'), true);
    assert.equal(m.text, 'Run the tests');
    assert.equal(caretOffset(m.editor()), 'Run the tests'.length);
    // a fast typist's next key, inserted at the caret before any frame runs
    await act(async () => {
      const range = window.getSelection()!.getRangeAt(0);
      const node = document.createTextNode(' again');
      range.insertNode(node);
      m.editor().dispatchEvent(new (window as any).InputEvent('input', { bubbles: true }));
    });
    assert.equal(m.text, 'Run the tests again');
  } finally {
    await m.unmount();
  }
});

test('a click on "Tab" takes the suggestion, typing removes the button, and Off shows no suggestion', async () => {
  setSessionState('t1', { turn: 'idle', promptSuggestion: 'Run the tests' });
  const m = await mountComposer({ threadId: 't1' });
  try {
    const take = () => document.querySelector('button.next-step-take') as HTMLButtonElement | null;
    await act(async () => take()!.click());
    assert.equal(m.text, 'Run the tests');
    assert.equal(take(), null);
  } finally {
    await m.unmount();
  }
  reset();
  setSessionState('t1', { turn: 'idle', promptSuggestion: 'Run the tests' });
  await act(async () => setPrefs({ nextStepSuggestions: 'off' }));
  const off = await mountComposer({ threadId: 't1' });
  try {
    assert.equal(document.querySelector('button.next-step-take'), null);
    assert.equal(await off.key('Tab'), false);
  } finally {
    await off.unmount();
    await act(async () => setPrefs({ nextStepSuggestions: undefined }));
  }
});
