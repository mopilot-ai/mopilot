// The side pane's tabs arranged by hand, over the real store: pinned ones first and left alone, an order made by dragging, both
// kept per chat for a reload, and a pinned tab closed only once the person agrees.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { tick } from './support/async-scenarios.ts';
import { window as dom } from './support/dom.ts';
import { loadStore } from './support/store-harness.ts';

const { store: S, resetState } = await loadStore();
const { placeTab, withPin, pinnedFirst } = await import('../src/lib/paneTabOrder.ts');
const { pinPaneTab, reorderPaneTab, askClosePaneTab } = await import('../src/store/paneTabPins.ts');
const { keepPaneTabs, keptTab, forgetPaneTabs, KEPT_CHATS } = await import('../src/store/keptPaneTabs.ts');
const { askedFor, followPaneChanges } = await import('../src/store/unaskedPanes.ts');
const { chatPaneForView } = await import('../src/store/chatPanes.ts');
const { startTabDrag } = await import('../src/components/titleBar/tabDrag.ts');

const st = () => S.useStore.getState();
const set = S.useStore.setState;
const ids = () => st().paneTabs.map((t: any) => t.id);
const kept = () => JSON.parse(localStorage.getItem('mopilot:paneTabs') ?? '{}');
const TABS = [
  { id: 'changes', kind: 'changes' },
  { id: 'b1', kind: 'browser', ownerChat: 'c1', url: 'https://a.test/', duplicating: true },
  { id: 't1', kind: 'terminal', ownerChat: 'c1', cwd: '/repo' },
  { id: 'ssh', kind: 'terminal', ownerChat: 'c1', command: ['ssh'] },
];
beforeEach(() => {
  resetState();
  localStorage.clear();
  set({ route: { name: 'thread', id: 'c1' }, paneTabs: TABS as any, paneActive: 't1', diffPanel: { open: true } });
});

test('a pinned tab stands where the pinned ones end, and a drag puts a tab beside another', async () => {
  const tabs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }] as any[];
  assert.deepEqual(
    withPin(tabs, 'c', true).map((t) => t.id),
    ['c', 'a', 'b'],
  );
  assert.deepEqual(
    withPin(withPin(tabs, 'c', true), 'b', true).map((t) => t.id),
    ['c', 'b', 'a'],
  );
  assert.deepEqual(withPin([{ id: 'a', pinned: true }], 'a', true), [{ id: 'a', pinned: true }]);
  assert.deepEqual(withPin(tabs, 'none', true), tabs);
  assert.deepEqual(
    placeTab(tabs, 'c', 'a', false).map((t) => [t.id, t.arranged]),
    [
      ['c', true],
      ['a', undefined],
      ['b', undefined],
    ],
  );
  assert.deepEqual(
    placeTab(tabs, 'a', 'c', true).map((t) => t.id),
    ['b', 'c', 'a'],
  );
  assert.equal(placeTab(tabs, 'a', 'b', false), tabs);
  assert.equal(placeTab(tabs, 'none', 'b', false), tabs);
  assert.equal(placeTab(tabs, 'a', 'none', false), tabs);
  assert.deepEqual(
    pinnedFirst([1, 2, 3], (n) => n === 3),
    [3, 1, 2],
  );
});

test('Close others and Close to the right leave pinned tabs; a pinned tab is closed only once agreed', async () => {
  pinPaneTab('t1', true);
  S.closeOtherPaneTabs('changes', 'others');
  await tick();
  assert.deepEqual(ids(), ['t1', 'changes']);
  S.closeOtherPaneTabs('t1', 'right');
  await tick();
  assert.deepEqual(ids(), ['t1']);
  const asked: string[] = [];
  window.confirm = (m?: string) => (asked.push(m!), false);
  askClosePaneTab('t1');
  await tick();
  assert.deepEqual(ids(), ['t1']);
  window.confirm = () => true;
  askClosePaneTab('t1');
  await tick();
  assert.deepEqual(ids(), []);
  // a tab that went meanwhile has nothing to ask about
  askClosePaneTab('t1');
  await tick();
  assert.deepEqual(asked, ['Close pinned tab?']);
});

test('a chat keeps its tabs once one is pinned or dragged, and brings them back after a reload', async () => {
  const stop = keepPaneTabs();
  assert.deepEqual(kept(), {});
  pinPaneTab('t1', true);
  reorderPaneTab('b1', 'changes', false);
  assert.deepEqual(
    kept().c1.map((t: any) => t.id),
    ['t1', 'b1', 'changes'],
  );
  assert.equal(kept().c1[1].duplicating, undefined);
  stop();
  // the reload: the window starts with no tabs, on home, then shows the chat
  resetState();
  set({ paneTabs: [], paneActive: '', diffPanel: { open: true } });
  const unfollow = followPaneChanges();
  const again = keepPaneTabs();
  set({ route: { name: 'thread', id: 'c1' } });
  assert.deepEqual(ids(), ['t1', 'b1', 'changes']);
  assert.equal(askedFor(st().paneActive), false, 'a terminal in front leaves the keyboard in the message box');
  unfollow();
  assert.equal(st().paneTabs[0].pinned, true);
  assert.equal(st().paneActive, 'changes');
  // unpinned and never dragged again: nothing is kept
  set({ paneTabs: st().paneTabs.map((t: any) => ({ ...t, pinned: false, arranged: false })) });
  assert.deepEqual(kept(), {});
  again();
});

test('a tab already open takes its kept place; records are bounded, unreadable ones are none, and a gone chat keeps none', async () => {
  localStorage.setItem('mopilot:paneTabs', JSON.stringify({ c1: [{ id: 't1', kind: 'terminal', pinned: true }, { id: 5 }] }));
  const stop = keepPaneTabs();
  assert.deepEqual(ids(), ['t1', 'changes', 'b1', 'ssh']);
  assert.equal(st().paneTabs[0].cwd, '/repo');
  S.closeOwnedPaneTabs('c1');
  stop();
  forgetPaneTabs('c1');
  assert.deepEqual(kept(), {});
  for (const bad of ['{', 'null', '{"c1":5}']) {
    localStorage.setItem('mopilot:paneTabs', bad);
    keepPaneTabs()();
  }
  const many = Object.fromEntries(Array.from({ length: KEPT_CHATS }, (_, i) => [`x${i}`, []]));
  localStorage.setItem('mopilot:paneTabs', JSON.stringify(many));
  set({ paneTabs: [{ id: 'f', kind: 'files', pinned: true }] as any });
  keepPaneTabs()();
  assert.equal(Object.keys(kept()).length, KEPT_CHATS);
  const full = localStorage.setItem.bind(localStorage);
  Object.defineProperty(localStorage, 'setItem', {
    configurable: true,
    value: () => {
      throw new Error('full');
    },
  });
  keepPaneTabs()();
  Object.defineProperty(localStorage, 'setItem', { configurable: true, value: full });
  assert.equal(keptTab({ id: 's', kind: 'chat' } as any), null);
  assert.equal(keptTab({ id: 'a', kind: 'browser', agentChat: 'c' } as any), null);
});

test("a person's order comes back when the chat does, the panels that travel with it included", async () => {
  const arranged = [
    { id: 'changes', kind: 'changes', arranged: true },
    { id: 'files', kind: 'files' },
  ] as any;
  const s: any = { route: { name: 'thread', id: 'c1' }, paneTabs: arranged, paneActive: 'files', chatPanes: {}, diffPanel: { open: true } };
  const away = { ...s, ...chatPaneForView(s, { route: { name: 'thread', id: 'c2' }, split: null as any }) };
  const opened = { ...away, route: { name: 'thread', id: 'c2' }, paneTabs: [...away.paneTabs, { id: 'new', kind: 'files' }] };
  const back = chatPaneForView(opened, { route: s.route, split: null as any });
  assert.deepEqual(
    back.paneTabs!.map((t) => t.id),
    ['changes', 'files', 'new'],
  );
});

test('dragging a tab draws the place and moves it within its group; a press on its button, a click or Escape does not', async () => {
  (globalThis as any).window = dom;
  Object.assign((globalThis as any).HTMLElement.prototype, {
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture: () => true,
  });
  document.body.innerHTML = `<div><div data-pane-tab="changes"><span></span><button></button></div><div data-pane-tab="b1"></div>
    <div data-pane-tab="t1"></div><div data-pane-tab="ssh" data-pinned="true"></div></div>`;
  const tabs = [...document.querySelectorAll<HTMLElement>('[data-pane-tab]')];
  tabs.forEach((t, i) => {
    t.getBoundingClientRect = () => ({ left: i * 100, width: 100, right: i * 100 + 100, top: 0, height: 28 }) as DOMRect;
  });
  const press = (target: Element) => ({ button: 0, clientX: 0, clientY: 0, pointerId: 1, preventDefault() {}, target });
  const move = (type: string, x: number) =>
    document.body.dispatchEvent(new (window as any).MouseEvent(type, { clientX: x, clientY: 0, bubbles: true }));
  const line = () => document.querySelector<HTMLElement>('.tb-tab-drop-line');
  assert.equal(startTabDrag(press(document.querySelector('button')!), 'changes'), null);
  let clicks = 0;
  window.addEventListener('click', () => clicks++);
  startTabDrag(press(document.querySelector('span')!), 'changes');
  move('pointerup', 1);
  move('click', 1);
  assert.equal(clicks, 1);
  startTabDrag(press(tabs[0]), 'changes');
  move('pointermove', 260);
  assert.equal(line()!.style.left, '302px');
  move('pointermove', 120);
  assert.equal(line()!.style.left, '98px');
  move('pointermove', 260);
  move('pointerup', 260);
  move('click', 260);
  assert.equal(clicks, 1);
  assert.equal(line(), null);
  assert.deepEqual(ids(), ['b1', 't1', 'changes', 'ssh']);
  startTabDrag(press(tabs[0]), 'changes');
  move('pointermove', 260);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  assert.deepEqual(ids(), ['b1', 't1', 'changes', 'ssh']);
  // alone in its group: no place
  startTabDrag(press(tabs[3]), 'ssh');
  move('pointermove', 10);
  assert.equal(line(), null);
  move('pointerup', 10);
});

test('a browser tab brought back is marked, so its new page takes no profile chosen since; the mark is never kept', () => {
  localStorage.setItem(
    'mopilot:paneTabs',
    JSON.stringify({
      c1: [
        { id: 'page', kind: 'browser', url: 'https://a.test/', pinned: true },
        { id: 'blank', kind: 'browser', pinned: true },
      ],
    }),
  );
  const stop = keepPaneTabs();
  const tab = (id: string) => st().paneTabs.find((t: any) => t.id === id);
  assert.equal(tab('page').fromBefore, true);
  assert.equal(tab('blank').fromBefore, undefined);
  assert.equal('fromBefore' in keptTab(tab('page'))!, false);
  stop();
});
