// The pill's field at a larger system text size (R19, #4642): its resting height follows the scaled line, so the first line is not cut.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { mockPhoneUi } from './support/phone/phoneUiMock';

mockPhoneUi();
// variable paths keep React Native's own types out of the root typecheck
const stylesPath = '../mobile/vendor/orca/composer/input/composer-input-styles';
const composerPath = '../mobile/src/ui/composer/Composer';
const i18nPath = '../mobile/src/ui/i18n';
const { Composer } = await import(composerPath);
const { showLocale } = await import(i18nPath);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  await showLocale('en');
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});
async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  return host;
}
const props = (over: object = {}) => ({
  draft: '',
  setDraft: () => {},
  placeholder: 'Message this chat',
  focusKey: 'message',
  autoFocus: false,
  running: true,
  disabled: false,
  stopDisabled: false,
  send: () => {},
  stop: () => {},
  ...over,
});

test("at a larger text size the field's resting height follows its scaled line, never past the maximum, and the first line is not cut", async () => {
  const { messageMinHeight, MESSAGE_MIN_HEIGHT, MESSAGE_MAX_HEIGHT } = await import(stylesPath);
  assert.equal(messageMinHeight(1), MESSAGE_MIN_HEIGHT, 'at the normal size it is the minimum it always was');
  assert.equal(messageMinHeight(2), (22 + 4) * 2, 'one scaled line and its padding');
  assert.equal(messageMinHeight(10), MESSAGE_MAX_HEIGHT, 'never past the maximum: the pill grows by a line, not by the screen');
  const input = (host: HTMLElement) => JSON.parse((host.querySelector('textarea, input') as HTMLElement).dataset.style!).minHeight;
  assert.equal(input(await mount(createElement(Composer, props({ running: false })))), MESSAGE_MIN_HEIGHT);
  (globalThis as any).__phoneFontScale = 2;
  try {
    assert.equal(input(await mount(createElement(Composer, props({ running: false })))), 52);
  } finally {
    delete (globalThis as any).__phoneFontScale;
  }
});
