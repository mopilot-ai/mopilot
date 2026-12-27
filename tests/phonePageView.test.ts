// A page far from the reader is replaced by an empty View, and comes back when the reader is near: the line has a gap so that a page at it does not flip with every scroll report (list-pages 3.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';
const viewPath = '../mobile/src/remote/pageView';
const { createPageView, farFrom, gapTo, useFar, NEAR_SCREENS, FAR_SCREENS } = await import(viewPath);

const view = (y: number, height = 800) => ({ y, height });
const page = { top: 10000, size: 600 };

test('the gap is the distance between the view and the page, and 0 while they overlap', () => {
  assert.equal(gapTo(view(0), 1000, 500), 200, 'the page is below the view');
  assert.equal(gapTo(view(3000), 1000, 500), 1500, 'the page is above the view');
  assert.equal(gapTo(view(900), 1000, 500), 0, 'overlapping');
});

test('a page is far beyond four screens, near again within three, and keeps its state between', () => {
  const far = (y: number, was: boolean) => farFrom(view(y), page, was);
  const y = (screens: number) => page.top - 800 - screens * 800;
  assert.equal(far(y(FAR_SCREENS + 0.1), false), true);
  assert.equal(far(y(FAR_SCREENS - 0.5), false), false, 'between: a near page stays near');
  assert.equal(far(y(FAR_SCREENS - 0.5), true), true, 'between: a far page stays far');
  assert.equal(far(y(NEAR_SCREENS - 0.1), true), false, 'within three screens: mounted again');
  assert.equal(farFrom(view(0), null, false), false, 'a page not yet laid out is not far');
  assert.equal(farFrom(view(0, 0), page, true), false, 'a view not yet laid out says nothing');
});

test('the view tells its listeners only when it moved', () => {
  const shared = createPageView();
  let told = 0;
  const stop = shared.subscribe(() => told++);
  shared.set(5, 800);
  shared.set(5, 800);
  assert.equal(told, 1);
  assert.deepEqual(shared.get(), { y: 5, height: 800 });
  stop();
  shared.set(9, 800);
  assert.equal(told, 1, 'a listener that left is not told');
});

test('useFar follows the view with hysteresis, re-rendering only when the page crosses a line, and is never far without a view', async () => {
  const shared = createPageView();
  let renders = 0;
  const seen: boolean[] = [];
  const Probe = ({ of }: { of: any }) => {
    renders++;
    seen.push(useFar(of, () => page));
    return null;
  };
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Probe, { of: shared })));
  await act(async () => shared.set(0, 800));
  assert.equal(seen.at(-1), true, 'ten thousand points away');
  const settled = renders;
  await act(async () => shared.set(100, 800));
  assert.equal(renders, settled, 'still far: no render');
  await act(async () => shared.set(page.top - 800, 800));
  assert.equal(seen.at(-1), false, 'the reader came to it');
  await act(async () => root.render(createElement(Probe, { of: undefined })));
  assert.equal(seen.at(-1), false, 'no view: never far');
  await act(async () => root.unmount());
});

test('a pinned page is near wherever it is until the view moves', async () => {
  const shared = createPageView();
  const seen: boolean[] = [];
  const Probe = () => (seen.push(useFar(shared, () => page, 'p')), null);
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Probe)));
  await act(async () => shared.set(0, 800));
  assert.equal(seen.at(-1), true);
  await act(async () => shared.pin('p'));
  assert.equal(seen.at(-1), false, 'asked for: drawn');
  await act(async () => shared.set(0, 800));
  assert.equal(seen.at(-1), false, 'a report that changes nothing leaves the pin');
  await act(async () => shared.set(10, 800));
  assert.equal(seen.at(-1), true, 'the reader moved: the pin is let go');
  await act(async () => root.unmount());
});
