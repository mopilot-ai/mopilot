// The composer tells the app's frame how much taller than at rest it is (#5686): lines typed, files, a quote or a skill all leave it on a send, so the room under the sent message is made for the view the chat will have without them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const composerPath = '../mobile/src/components/Composer';
const framePath = '../mobile/src/remote/frameLift';
const { Composer } = await import(composerPath);
const { ComposerGrowthContext } = await import(framePath);

const base = {
  draft: '',
  setDraft: () => {},
  placeholder: 'Message this chat',
  focusKey: 'k',
  autoFocus: false,
  running: false,
  disabled: false,
  stopDisabled: false,
  send: () => {},
  stop: () => {},
};

async function mount(growth: { extra: number } | null) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const show = (props: object) =>
    act(async () =>
      root.render(createElement(ComposerGrowthContext.Provider, { value: growth }, createElement(Composer, { ...base, ...props }))),
    );
  await show({});
  // the composer's own frame: the first view that hears its layout
  const layout = (height: number) =>
    act(async () =>
      ([...host.querySelectorAll('*')].find((n) => (n as any).__onLayout) as any).__onLayout({ nativeEvent: { layout: { height } } }),
    );
  return {
    show,
    layout,
    focus: () => act(async () => (host.querySelector('input') as HTMLInputElement).focus()),
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('how much taller than an empty one the composer is, whatever makes it so, and nothing once it goes away', async () => {
  const growth = { extra: -1 };
  const c = await mount(growth);
  await c.layout(56 + 8);
  assert.equal(growth.extra, 0, 'the capsule, and the 8 under it');
  await c.show({ draft: 'one\ntwo\nthree' });
  await c.layout(200);
  assert.equal(growth.extra, 136, 'a draft sent with the keyboard down leaves the capsule');
  await c.show({ draft: '', tray: createElement('i') });
  await c.layout(192);
  assert.equal(growth.extra, 128, 'two photos leave on the send too');
  await c.focus();
  await c.layout(102 + 8);
  assert.equal(growth.extra, 0, 'with the keyboard up an empty card is what a send leaves');
  await c.show({ draft: 'one\ntwo' });
  await c.layout(126 + 8);
  assert.equal(growth.extra, 24, 'so a second line is all it gives back');
  await c.layout(90);
  assert.equal(growth.extra, 0, 'on its way from the capsule to the card it is lower than either: never less than nothing');
  await c.done();
  assert.equal(growth.extra, 0, 'gone: nothing to give back');
});

test('a composer with no frame around it works as before', async () => {
  const plain = await mount(null);
  await plain.layout(120);
  await plain.done();
});
