// The place the transcript keeps while a turn above the view is drawn and its long prompt folds in the same go (KeepAnchor in view/turnWindow.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, useEffect, useLayoutEffect, useState } from 'react';

const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { KeepAnchor } = await import('../src/components/thread/view/turnWindow.tsx');

const VIEW = 600;
/** The turn above as a placeholder, with its prompt drawn whole, and folded. */
const [PLACEHOLDER, WHOLE, FOLDED] = [360, 900, 200];

/** A long prompt: drawn whole, measured, and folded in a layout effect, as ui/FoldedText.tsx does. `between`: what an effect of that drawing does first. */
function Prompt({ between }: { between: () => void }) {
  const [folded, fold] = useState(false);
  useLayoutEffect(() => fold(true), []);
  useEffect(() => between(), [between]);
  return h('p', { 'data-height': folded ? FOLDED : WHOLE });
}

const scroll = document.body.appendChild(document.createElement('div'));
/** Draws the turn above a view 400px down, the turn below it `tall`; where the view is then, and how far under its top the turn starts that was on screen. */
async function drawAbove({ tall, between = () => {}, hold = () => false }: { tall: number; between?: () => void; hold?: () => boolean }) {
  const heights = () =>
    [...scroll.querySelectorAll('[data-turn-slot]')].map((s) => Number((s.firstElementChild ?? s).getAttribute('data-height')));
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  let at = 0;
  // as a browser has it: turns one under another, and a view that is held at the transcript's end
  Object.defineProperties(scroll, {
    clientHeight: { configurable: true, get: () => VIEW },
    scrollHeight: { configurable: true, get: () => sum(heights()) },
    scrollTop: { configurable: true, get: () => (at = Math.min(at, sum(heights()) - VIEW)), set: (to: number) => void (at = to) },
  });
  scroll.getBoundingClientRect = () => ({ top: 0, bottom: VIEW }) as DOMRect;
  const top = (i: number) => sum(heights().slice(0, i)) - scroll.scrollTop;
  const [one, both] = [new Set(['b']), new Set(['a', 'b'])];
  const view = (drawn: boolean) =>
    h(
      'div',
      { className: 'thread-column' },
      h(
        KeepAnchor,
        { scrollRef: { current: scroll }, mounted: drawn ? both : one, hold },
        h('div', { 'data-turn-slot': 'a', 'data-height': PLACEHOLDER }, drawn ? h(Prompt, { between }) : null),
        h('div', { 'data-turn-slot': 'b', 'data-height': 300 }),
        h('div', { 'data-turn-slot': 'c', 'data-height': tall }),
      ),
    );
  const root = createRoot(scroll);
  await act(async () => root.render(view(false)));
  scroll
    .querySelectorAll<HTMLElement>('[data-turn-slot]')
    .forEach((s, i) => (s.getBoundingClientRect = () => ({ top: top(i) }) as DOMRect));
  scroll.scrollTop = 400;
  assert.equal(top(2), 260);
  await act(async () => root.render(view(true)));
  const result = [scroll.scrollTop, top(2)];
  await act(async () => root.unmount());
  return result;
}

test('what is on screen stays when a turn above it is drawn and folds', async () => {
  assert.deepEqual(await drawAbove({ tall: 2000 }), [400 + FOLDED - PLACEHOLDER, 260]);
});

test('it stays near the end too, where the transcript that got shorter holds the view back', async () => {
  // folded, the transcript ends 400px down: the view was 940px down for the whole prompt
  assert.deepEqual(await drawAbove({ tall: 500 }), [400 + FOLDED - PLACEHOLDER, 260]);
});

test('a scroll that comes in between is left alone: a jump stands, a smooth scroll that has just started goes on', async () => {
  assert.equal((await drawAbove({ tall: 2000, between: () => void (scroll.scrollTop = 40) }))[0], 40);
  let aiming = false;
  const smooth = { tall: 2000, between: () => void (aiming = true), hold: () => aiming };
  assert.equal((await drawAbove(smooth))[0], 400 + WHOLE - PLACEHOLDER);
});
