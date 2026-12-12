// macOS's Dictation switch cases on the composer's dictation recorder fixture: the fix offered in the toast and the row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defined } from './defined.ts';
import { SPEECH_DISABLED } from '../../shared/speech.mjs';

export function registerDictationSettingsCases(f: any) {
  const { act, press, flush, calls, render } = f;
  test("macOS's Dictation switch off: the toast and the retained row both offer its settings; other failures don't", async () => {
    const m = await render();
    const settingsButton = () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Open Settings');
    const toasts = () => calls.filter((c: any[]) => c[0] === 'toast');
    const opened = () => calls.filter((c: any[]) => c[0] === 'dictationSettings').length;
    try {
      f.engine = async () => 'local';
      f.transcribe = async () => ({ error: SPEECH_DISABLED });
      await press();
      await press();
      await flush();
      const said = defined(toasts()[0]);
      assert.deepEqual(said.slice(0, 3), ['toast', SPEECH_DISABLED, 'error']);
      assert.equal(said[3].label, 'Open Settings');
      said[3].run();
      await flush();
      assert.equal(opened(), 1);
      await act(async () => defined(settingsButton()).click());
      assert.equal(opened(), 2);
      await press(); // Discard the retained recording.
      calls.length = 0;
      // nothing could dictate: the reason names the switch, and the toast offers it before anything is recorded
      f.engine = () => Promise.reject(new Error(`${SPEECH_DISABLED}. Turn it on, or sign in to a ChatGPT account or to MoPilot`));
      await press();
      await flush();
      assert.equal(calls.at(-1)?.[3]?.label, 'Open Settings');
      calls.length = 0;
      f.engine = async () => 'local';
      f.transcribe = async () => ({ error: 'Recognition request was canceled' });
      await press();
      await press();
      await flush();
      assert.deepEqual(toasts(), [['toast', 'Recognition request was canceled', 'error']]);
      assert.equal(settingsButton(), undefined);
      await press(); // Discard the retained recording.
      calls.length = 0;
      // the same failure already on screen (another composer said it) is not stacked again
      f.onScreen = [{ text: 'Recognition request was canceled', kind: 'error' }];
      await press();
      await press();
      await flush();
      assert.deepEqual(toasts(), []);
    } finally {
      f.onScreen = [];
      await m.unmount();
    }
  });
}
