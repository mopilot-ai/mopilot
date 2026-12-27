// The composer's Dictate button (src/components/momo/ComposerDictation.tsx): MoMo's own in MoMo's chats, the app's in any other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render } from './support/shell-chrome-kit.ts';
import { mockSource, stubStore } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

let voiceHotkey: string | undefined;
stubStore({ useStore: (sel: any) => sel({ momoChats: { mc: 'main' }, prefs: { voiceHotkey } }) });
mockSource('src/session/shortcutHints.ts', { useShortcutHint: () => (id: string) => (id === 'start-voice' ? '⌃⇧V' : undefined) });
installNativeStub({ speech: { available: async () => true } });
mockSource('src/components/ui/Dictation.tsx', {
  Dictation: (p: any) => h('button', { 'data-dictate': 'app', 'data-shortcut': p.shortcut ?? '' }),
});
mockSource('src/components/momo/MomoDictation.tsx', { MomoDictation: () => h('button', { 'data-dictate': 'momo' }) });
const { ComposerDictation } = await import('../src/components/momo/ComposerDictation.tsx');

test('MoMo’s chats dictate on this Mac only; every other chat, and a new one, with the app’s own', async () => {
  for (const [threadId, which] of [
    ['mc', 'momo'],
    ['c1', 'app'],
    [null, 'app'],
  ] as const) {
    const r = await render(h(ComposerDictation, { threadId, onText: () => undefined }));
    assert.equal(r.host.querySelector('[data-dictate]')!.getAttribute('data-dictate'), which, String(threadId));
    await r.unmount();
  }
});

test('the Dictate button tells the key that starts it: the global hotkey from Settings, else the in-app key', async () => {
  const shown = async () => {
    const r = await render(h(ComposerDictation, { threadId: 'c1', onText: () => undefined }));
    const shortcut = r.host.querySelector('[data-dictate]')!.getAttribute('data-shortcut');
    await r.unmount();
    return shortcut;
  };
  assert.equal(await shown(), '⌃⇧V');
  voiceHotkey = 'Alt+Command+D';
  assert.equal(await shown(), '⌥⌘D');
  voiceHotkey = undefined;
});
