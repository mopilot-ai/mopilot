// The pill while a Stop is on its way (R6 meets main's "Stopping…"): a spinner, the words in both languages, and no second press.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { mockPhoneUi } from './support/phone/phoneUiMock';

mockPhoneUi();
// variable paths keep React Native's own types out of the root typecheck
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
const stopButton = (host: HTMLElement, label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;

test('a Stop on its way shows a spinner and "Stopping…" and cannot be pressed again; the words are translated', async () => {
  let stops = 0;
  const idle = await mount(createElement(Composer, props({ stop: () => stops++ })));
  await act(async () => stopButton(idle, 'Stop this chat’s turn')!.click());
  assert.equal(stops, 1, 'an ordinary Stop presses');
  assert.equal(idle.querySelector('[role="progressbar"]'), null);

  const asked = await mount(createElement(Composer, props({ stopping: true, stop: () => stops++ })));
  const button = stopButton(asked, 'Stopping…')!;
  assert.ok(button, 'the label says it is stopping');
  assert.ok(asked.querySelector('[role="progressbar"]'), 'with a spinner in place of the square');
  assert.equal(button.getAttribute('aria-disabled'), 'true');
  await act(async () => button.click());
  assert.equal(stops, 1, 'a second press does nothing');

  await showLocale('zh-Hans');
  const zh = await mount(createElement(Composer, props({ stopping: true })));
  assert.ok(stopButton(zh, '正在停止…'));
});
