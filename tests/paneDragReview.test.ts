// A pane drag's edges: a finished drag is not ended again, a press keeps its default, and no pane goes to another computer's tab.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore } from './support/shell-panels-kit.ts';
import { stubStore } from './support/stubs.ts';

const store = fakeStore({ paneTabs: [], paneActive: null });
Object.assign(store.exports, { chatOf: (id: string) => id });
stubStore(store.exports);
mock.module('@xterm/xterm', { namedExports: { Terminal: class {} } });
mock.module('@xterm/addon-fit', { namedExports: { FitAddon: class {} } });
mock.module('@xterm/xterm/css/xterm.css', { namedExports: {} });
const { startPressDrag } = await import('../src/lib/pressDrag.ts');
const { paneTarget } = await import('../src/components/panels/paneDrag.ts');
const { sidePaneMoves } = await import('../src/store/terminalMoves.ts');

Object.assign((window as any).HTMLElement.prototype, {
  setPointerCapture() {},
  releasePointerCapture() {},
  hasPointerCapture: () => true,
});
const fire = (on: EventTarget, type: string, x = 0) => {
  const event = new (window as any).MouseEvent(type, { clientX: x, clientY: 0, bubbles: true, cancelable: true });
  on.dispatchEvent(event);
  return event as MouseEvent;
};
const press = { button: 0, clientX: 0, clientY: 0, pointerId: 1 };

test('a drag ends once, however often its cancel is called after', () => {
  const ends: boolean[] = [];
  const cancel = startPressDrag(
    press,
    () => {},
    (dropped) => ends.push(dropped),
  )!;
  fire(document.body, 'pointermove', 40);
  fire(document.body, 'pointerup', 40);
  cancel();
  cancel();
  assert.deepEqual(ends, [true]);
});

test("a press keeps its default, and only the browser's own selection and drag are refused while it is held", () => {
  let refused = 0;
  const cancel = startPressDrag(
    { ...press, preventDefault: () => refused++ } as never,
    () => {},
    () => {},
  )!;
  assert.equal(refused, 0);
  assert.equal(fire(document.body, 'selectstart').defaultPrevented, true);
  assert.equal(fire(document.body, 'dragstart').defaultPrevented, true);
  cancel();
  assert.equal(fire(document.body, 'selectstart').defaultPrevented, false);
  assert.equal(fire(document.body, 'dragstart').defaultPrevented, false);
});

test('a pane is offered no place in a tab of another computer, and a gone tab is not shown', () => {
  document.body.innerHTML = `
    <div data-term-strip="side"><div data-term-tab="ssh"></div><i></i></div>
    <div class="term-split" data-surface="side" data-tab="ssh"><div data-pane="s"></div></div>`;
  const $ = (s: string) => document.querySelector(s)!;
  store.set({
    paneTabs: [
      {
        id: 'here',
        kind: 'terminal',
        command: ['/bin/sh', '-c', 'make'],
        termLayout: { dir: 'row', ratio: 0.5, a: { pane: 'here' }, b: { pane: 'x' } },
      },
      { id: 'ssh', kind: 'terminal', command: ['/usr/bin/ssh', 'box'] },
    ],
    paneActive: 'here',
  });
  assert.equal(sidePaneMoves.machineOf('here'), '');
  assert.equal(sidePaneMoves.machineOf('ssh'), '/usr/bin/ssh box');
  let under: Element = $('[data-pane="s"]');
  document.elementFromPoint = () => under;
  assert.equal(paneTarget(sidePaneMoves, 'here', 'x', 1, 1), null);
  under = $('[data-term-tab="ssh"]');
  assert.equal(paneTarget(sidePaneMoves, 'here', 'x', 1, 1), null);
  sidePaneMoves.open('gone');
  assert.equal((store.get() as { paneActive: string }).paneActive, 'here');
  sidePaneMoves.open('ssh');
  assert.equal((store.get() as { paneActive: string }).paneActive, 'ssh');
});
