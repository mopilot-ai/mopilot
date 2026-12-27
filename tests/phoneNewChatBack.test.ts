// Android's back button closes the waiting New chat sheet, as its Back control does, whether the computer is connecting or the phone has no media.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { scripted, fakeMedia } from './support/phone/m3';
const appPath = '../mobile/src/MobileApp';
const { MobileApp } = await import(appPath);

const online = {
  phase: 'online',
  generation: 1,
  user: { id: 'u', name: 'Dana' },
  pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }],
  selectedPair: 'p',
  error: null,
};

async function mount(props: any, snap: any) {
  const s = scripted((m) => (m === 'chats.recent' ? { chats: [{ id: 'c1', title: 'A chat', state: 'idle' }] } : undefined), snap);
  s.runtime.start = async () => {};
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(MobileApp, { runtime: s.runtime, ...props })));
  await flush();
  return { host, root };
}

test('on Android the back button closes the waiting New chat, whether the computer is connecting or the phone has no media', async () => {
  const g = globalThis as any;
  const listeners = () => (g.__phoneBackListeners ??= []) as Array<() => boolean>;
  g.__phonePlatform = 'android';
  try {
    for (const [why, props, snap] of [
      ['connecting', { media: fakeMedia().media }, { ...online, phase: 'offline', pairs: [], selectedPair: null }],
      ['no media', {}, online],
    ] as const) {
      const v = await mount(props, snap);
      await click('Start a new chat');
      assert.ok(v.host.querySelector('[data-screen="newChat"]'), `${why}: the waiting sheet is open`);
      await act(async () => void listeners().at(-1)?.());
      await flush();
      assert.equal(v.host.querySelector('[data-screen="newChat"]'), null, `${why}: back closes it`);
      assert.ok(v.host.querySelector('button[aria-label="Start a new chat"]'), `${why}: and the Chats home is under it`);
      await act(async () => v.root.unmount());
      v.host.remove();
    }
  } finally {
    delete g.__phonePlatform;
    listeners().length = 0;
  }
});
