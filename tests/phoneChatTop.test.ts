// The top of an open chat: its header stands on the system's blurred edge at the usual sizes, and on the page's own colour where the blur is missing or the large text sizes make it tall.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const topPath = '../mobile/src/chat/ChatTop';
const fadePath = '../mobile/src/ui/ds/Fade';
const rowPath = '../mobile/src/components/QuietRow';
const themePath = '../mobile/src/theme';
const { ChatTop, useTopInset } = await import(topPath);
const { setNativeEdge } = await import(fadePath);
const { QuietRow } = await import(rowPath);
const { light } = await import(themePath);

let root: any;
let host: HTMLElement;
afterEach(async () => {
  for (const name of ['__phoneFontScale', '__phoneOsVersion']) delete (globalThis as any)[name];
  setNativeEdge(null);
  await act(async () => root.unmount());
  host.remove();
});
async function draw(node: any) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const again = async () => act(async () => root.render(createElement(node)));
  await again();
  return again;
}
const style = (el: Element | null | undefined) => JSON.parse((el as HTMLElement).dataset.style ?? '{}');

function Top() {
  const size = useTopInset();
  return createElement(ChatTop, { size, scroller: { current: null }, header: createElement('b', null, 'A title') });
}
const behind = () => style(host.querySelector('b')!.parentElement).backgroundColor;
const edge = () => style(host.querySelector('b')!.parentElement!.parentElement).height;

test('the title has the page behind it at the large sizes and without the system’s blur, and only the blur otherwise', async () => {
  (globalThis as any).__phoneOsVersion = '27.3';
  setNativeEdge(() => null);
  const again = await draw(Top);
  assert.equal(behind(), undefined, 'the system blurs what passes under it');
  const blurred = edge();
  // the size is changed while the chat is open
  (globalThis as any).__phoneFontScale = 2.4;
  await again();
  assert.equal(behind(), light.bg);
  delete (globalThis as any).__phoneFontScale;
  setNativeEdge(null);
  await again();
  assert.equal(behind(), light.bg, 'an older system has no blur');
  assert.equal(
    edge() - blurred,
    14,
    'the system’s edge reaches on by itself: it is asked to end higher, so that a sent message at the top is sharp',
  );
});

test('a quiet line is one line at the usual sizes and up to three at the large ones', async () => {
  const again = await draw(() => createElement(QuietRow, { line: 'Received message from main-chat', onPress: () => {} }));
  const lines = () => [...host.querySelectorAll('span')].find((s) => /Received/.test(s.textContent ?? ''))!.getAttribute('numberoflines');
  assert.equal(lines(), '1');
  (globalThis as any).__phoneFontScale = 2.4;
  await again();
  assert.equal(lines(), '3');
});

test('the list starts where the header and what the page says under it end, as they were laid out', async () => {
  let inset = 0;
  const Measured = () => {
    const size = useTopInset();
    inset = size.inset;
    return createElement(
      ChatTop,
      { size, scroller: { current: null }, header: createElement('b', null, 'A title') },
      createElement('i', null, 'Could not reach the computer'),
    );
  };
  await draw(Measured);
  const laidOut = (el: any, height: number) => act(async () => el.__onLayout({ nativeEvent: { layout: { height } } }));
  await laidOut(host.querySelector('b')!.parentElement, 96);
  assert.equal(inset, 96);
  await laidOut(host.querySelector('i')!.parentElement, 40);
  assert.equal(inset, 136);
});
