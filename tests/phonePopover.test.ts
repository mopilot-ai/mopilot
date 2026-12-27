// The popover: drawn over an undimmed page, growing from its corner, a tap outside closes it and does nothing else, VoiceOver starts on the first row and escape closes it, Reduce Motion only fades.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';

const popoverPath = '../mobile/src/ui/ds/Popover';
const themePath = '../mobile/src/theme';
const motionPath = '../mobile/src/motion';
const { Popover, PopoverRow, PopoverDivider } = await import(popoverPath);
const { light } = await import(themePath);
const { popover, ease } = await import(motionPath);

const g = globalThis as any;
async function render(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let last = node;
  await act(async () => root.render(node));
  return {
    host,
    // draws the same tree again (a new element), as a state change would
    redraw: () => act(async () => root.render(createElement(last.type, { ...last.props }))),
    rerender: (next: any) => act(async () => root.render((last = next))),
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const style = (el: Element) => JSON.parse((el as HTMLElement).dataset.style!);
const timings = () => (g.__phoneTimings ?? []) as { to: number; config: any }[];
/** The glass of the popover (real glass in the test DOM, else the solid view): the one node whose own style may carry the fade. */
const glassOf = (host: HTMLElement) => menuOf(host).querySelector('[data-glass]') as HTMLElement;
const menuOf = (host: HTMLElement) => host.querySelector('[role="menu"]') as HTMLElement;
/** Delivers the rows' measured height, as the native layout would. */
const measure = async (r: { host: HTMLElement; redraw: () => Promise<void> }, height: number) => {
  await act(async () => {
    const view = [...menuOf(r.host).querySelectorAll('*')].find((el: any) => el.__onLayout) as any;
    view.__onLayout({ nativeEvent: { layout: { height } } });
  });
  // the test renderer does not redraw a view when a shared value moves, as the UI thread would: the next draw reads where it went
  await r.redraw();
};
/** What React handed a DOM node as props: how a test reaches a handler the DOM has no event for (VoiceOver's escape). */
const propsOf = (el: Element) => (el as any)[Object.keys(el).find((k) => k.startsWith('__reactProps'))!];
const anchor = { x: 16, y: 700, width: 396, height: 56 };
const rows = (props: Record<string, unknown> = {}) => [
  createElement(PopoverRow, { key: 'a', label: 'Camera', onPress: props.onA }),
  createElement(PopoverRow, { key: 'b', label: 'Model', value: 'Opus 5.6', onPress: props.onB }),
  createElement(PopoverDivider, { key: 'd' }),
  createElement(PopoverRow, { key: 'c', label: 'Delete', tone: 'bad', onPress: props.onC }),
  createElement(PopoverRow, { key: 'e', label: 'Computer', disabled: 'Needs a computer', onPress: props.onE }),
];
const pop = (open: boolean, props: Record<string, unknown> = {}) =>
  createElement(Popover, { open, onClose: (props.onClose as any) ?? (() => {}), anchor, grow: 'up-right', ...props }, ...rows(props));

test('a closed popover draws nothing; an open one is drawn invisible until its rows are measured, then grows in over 0.25 s from 0.9', async () => {
  const closed = await render(pop(false));
  assert.equal(closed.host.textContent, '');
  await closed.done();
  g.__phoneTimings = [];
  const r = await render(pop(true));
  assert.match(r.host.textContent!, /Camera/);
  let menu = style(menuOf(r.host));
  assert.equal(style(glassOf(r.host)).opacity, 0, 'invisible before it is measured');
  assert.deepEqual(timings(), []);
  await measure(r, 296);
  assert.deepEqual(timings(), [{ to: 1, config: { duration: popover.inMs, easing: { bezier: [...ease.enter] } } }]);
  assert.deepEqual([popover.inMs, popover.outMs, popover.from], [250, 150, 0.9]);
  menu = style(menuOf(r.host));
  assert.equal(style(glassOf(r.host)).opacity, 1);
  assert.deepEqual(menu.transform, [{ scale: 1 }]);
  // up-right from the composer: shares its left and bottom edge, so the origin is the popover's bottom left
  assert.equal(menu.left, 16);
  assert.equal(menu.width, 250, 'the narrow popover');
  assert.deepEqual(menu.transformOrigin[0], 0);
  await r.done();
});

test('no ancestor of the glass has an opacity: the fade sits on the glass itself, so the real effect is installed when it first lays out', async () => {
  const r = await render(pop(true));
  const glass = glassOf(r.host);
  assert.ok(glass, 'real glass is drawn');
  assert.equal(style(glass).opacity, 0, 'the glass starts transparent by its own style');
  for (let el = glass.parentElement; el && el !== r.host; el = el.parentElement) {
    const own = (el as HTMLElement).dataset.style ? style(el) : {};
    assert.equal(own.opacity, undefined, `an ancestor (${el.tagName}) must not fade`);
  }
  await r.done();
});

test('the page is not dimmed: nothing behind the rows carries the scrim colour', async () => {
  const r = await render(pop(true));
  await measure(r, 296);
  const scrimmed = [...r.host.querySelectorAll('[data-style]')].filter((el) => style(el).backgroundColor === light.scrim);
  assert.equal(scrimmed.length, 0);
  await r.done();
});

test('a tap outside closes it and nothing else happens; a row does its action, then closes; a disabled row does neither', async () => {
  const calls: string[] = [];
  const props = { onClose: () => calls.push('close'), onA: () => calls.push('camera'), onE: () => calls.push('computer') };
  const r = await render(pop(true, props));
  await measure(r, 296);
  await act(async () => (r.host.querySelector('button[aria-label="Dismiss"]') as HTMLElement).click());
  assert.deepEqual(calls, ['close']);
  await act(async () => (r.host.querySelector('button[aria-label="Camera"]') as HTMLElement).click());
  assert.deepEqual(calls, ['close', 'camera', 'close']);
  const off = r.host.querySelector('button[aria-label="Computer, Needs a computer"]') as HTMLElement;
  assert.equal(off.getAttribute('aria-disabled'), 'true');
  await act(async () => off.click());
  assert.deepEqual(calls, ['close', 'camera', 'close'], 'a disabled row is not a button that acts');
  await r.done();
});

test('rows show a value at the right in ink2, a reason line under a disabled one, and bad for what discards', async () => {
  const r = await render(pop(true));
  await measure(r, 296);
  const text = (needle: string) => [...r.host.querySelectorAll('span')].find((el) => el.textContent === needle)!;
  assert.equal(style(text('Opus 5.6')).color, light.ink2);
  assert.equal(style(text('Needs a computer')).color, light.ink2);
  assert.equal(style(text('Delete')).color, light.bad);
  assert.equal(style(text('Camera')).color, light.ink);
  const row = r.host.querySelector('button[aria-label="Camera"]') as HTMLElement;
  assert.equal(style(row).minHeight, 52);
  assert.equal(style(row).paddingHorizontal, 24);
  await r.done();
});

test('VoiceOver is sent to the first row once the popover shows, and escape closes it', async () => {
  g.__a11yEvents = [];
  let closes = 0;
  const r = await render(pop(true, { onClose: () => closes++ }));
  assert.deepEqual(g.__a11yEvents, [], 'not before it is drawn');
  await measure(r, 296);
  assert.equal(g.__a11yEvents.length, 1);
  assert.equal(g.__a11yEvents[0].event, 'focus');
  assert.equal(
    g.__a11yEvents[0].node,
    r.host.querySelector('button[aria-label="Camera"]'),
    'the first row, not the divider or a later row',
  );
  const overlay = menuOf(r.host).parentElement!;
  propsOf(overlay).onAccessibilityEscape();
  assert.equal(closes, 1);
  await r.done();
});

test('the hardware back closes it while it is open', async () => {
  g.__phonePlatform = 'android';
  try {
    let closes = 0;
    const before = (g.__phoneBackListeners ??= []).length;
    const r = await render(pop(true, { onClose: () => closes++ }));
    assert.equal(g.__phoneBackListeners.length, before + 1);
    g.__phoneBackListeners.at(-1)();
    assert.equal(closes, 1);
    await r.done();
  } finally {
    delete g.__phonePlatform;
  }
});

test('closing fades it out over 0.15 s and removes it when that move has finished', async () => {
  const r = await render(pop(true));
  await measure(r, 296);
  g.__phoneTimings = [];
  g.__phoneHoldTimings = true;
  try {
    await r.rerender(pop(false));
    assert.deepEqual(timings(), [{ to: 0, config: { duration: popover.outMs, easing: { bezier: [...ease.exit] } } }]);
    assert.match(r.host.textContent!, /Camera/, 'still drawn while it leaves');
    await act(async () => g.__phoneFinishTiming(true));
    assert.equal(r.host.textContent, '');
  } finally {
    delete g.__phoneHoldTimings;
  }
  await r.done();
});

test('under Reduce Motion it only fades: no scale', async () => {
  g.__phoneReduceMotion = true;
  try {
    const r = await render(pop(true));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
    await measure(r, 296);
    const menu = style(menuOf(r.host));
    assert.equal(style(glassOf(r.host)).opacity, 1);
    assert.deepEqual(menu.transform, []);
    await r.done();
  } finally {
    delete g.__phoneReduceMotion;
  }
});

test('values stand at the right while each has room beside its label; else all of them go under their labels, on one line', async () => {
  const menu = (computer: string) =>
    createElement(
      Popover,
      { open: true, onClose() {}, anchor, grow: 'up-right' },
      createElement(PopoverRow, { label: 'Model', value: 'Opus 5.6' }),
      createElement(PopoverRow, { label: 'Computer', value: computer }),
    );
  const place = (host: HTMLElement, value: string) => {
    const text = [...host.querySelectorAll('span')].find((el) => el.textContent === value)!;
    return style(text).fontSize === 13 && text.previousElementSibling ? `under ${text.previousElementSibling.textContent}` : 'beside';
  };
  const short = await render(menu('Mini'));
  await measure(short, 120);
  assert.equal(place(short.host, 'Opus 5.6'), 'beside');
  await short.done();
  const long = await render(menu('Studio MacBook Pro'));
  await measure(long, 130);
  assert.equal(place(long.host, 'Studio MacBook Pro'), 'under Computer');
  assert.equal(place(long.host, 'Opus 5.6'), 'under Model');
  assert.equal(style(menuOf(long.host)).width, 250);
  await long.done();
});

test('rows grow out of the corner they share with the control: down-left from a capsule at the right keeps its right edge', async () => {
  g.__phoneWidth = 428;
  const capsule = { x: 309, y: 59, width: 99, height: 44 };
  const r = await render(createElement(Popover, { open: true, onClose() {}, anchor: capsule, grow: 'down-left' }, ...rows()));
  await measure(r, 296);
  const menu = style(menuOf(r.host));
  assert.equal(menu.left + menu.width, 408);
  assert.equal(menu.top, 59);
  assert.deepEqual(menu.transformOrigin, [menu.width, 0, 0]);
  delete g.__phoneWidth;
  await r.done();
});

test('larger text widens the popover (a third at most)', async () => {
  g.__phoneFontScale = 2;
  try {
    const big = await render(pop(true));
    await measure(big, 296);
    assert.equal(style(menuOf(big.host)).width, Math.round(250 * 1.35 * 100) / 100, 'a third wider at most');
    await big.done();
  } finally {
    delete g.__phoneFontScale;
  }
});
