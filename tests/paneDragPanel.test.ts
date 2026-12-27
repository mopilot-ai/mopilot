// Panes dragged in the bottom panel: to a tab of their own and back, a machine's pane kept off this Mac, a closed tab not shown.
import {
  store,
  ptyListener,
  saved,
  row,
  p,
  spawns,
  kills,
  box,
  hit,
  pointer,
  fakeElement,
  createElement,
  act,
  TerminalPanel,
  OPEN_AFTER_MS,
  settle,
  render,
} from './support/pane-moves-kit.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('the bottom panel moves a pane to a tab of its own and back, its shells running', async () => {
  store.set({ bottomPanelOpen: true });
  saved.take = {
    active: 'one',
    tabs: [{ id: 'one', cwd: '/repo', title: 'repo', layout: row(p('one'), p('two')), focused: 'one', scrollback: {} }],
  };
  const r = await render(createElement('div', null, createElement(TerminalPanel, { cwd: '/repo' })));
  await settle(act);
  fakeElement();
  const tabs = () => [...r.host.querySelectorAll('[data-term-tab]')].map((n) => n.getAttribute('data-term-tab')!);
  const drag = async (pane: string, target: () => Element, x: number) => {
    const grip = r.host.querySelector(`[data-pane="${pane}"] .term-grip`)!;
    await act(async () => void grip.dispatchEvent(new (window as any).MouseEvent('pointerdown', { bubbles: true, button: 0 })));
    hit.under = target();
    await act(async () => void pointer('pointermove', x, 10));
    await act(async () => void pointer('pointerup', x, 10));
    await settle(act);
  };
  await drag('two', () => r.host.querySelector('[data-term-strip="bottom"]')!, 900);
  assert.equal(tabs().length, 2);
  assert.deepEqual(kills(), []);
  const made = tabs()[1];
  // a drop on itself changes nothing, and neither does resting on a tab that is gone
  await drag('two', () => r.host.querySelector('[data-pane="two"]')!, 5);
  assert.equal(tabs().length, 2);
  // onto its own name once open: beside its pane, and the tab it leaves goes
  await drag('two', () => r.host.querySelector('[data-term-tab="one"]')!, 50);
  assert.equal(tabs().length, 2);
  // a new tab's only pane dragged to the strip is its tab already
  await act(async () => (r.host.querySelector('[title="New terminal"]') as HTMLElement).click());
  await settle(act);
  const fresh = tabs().at(-1)!;
  await drag(fresh, () => r.host.querySelector('[data-term-strip="bottom"]')!, 900);
  assert.equal(tabs().length, 3);
  await act(async () => (r.host.querySelector('[data-term-tab="one"]') as HTMLElement).click());
  const pane = r.host.querySelector('[data-pane="one"]') as HTMLElement;
  box(pane, 0, 0, 100, 100);
  await drag('two', () => pane, 99);
  assert.deepEqual(tabs(), ['one', fresh]);
  assert.ok(made);
  assert.deepEqual(spawns(), ['one', 'two', fresh]);
  assert.deepEqual(kills(), []);
  // the shell ends between the last move and the release: nothing moves
  const grip = r.host.querySelector('[data-pane="two"] .term-grip')!;
  await act(async () => void grip.dispatchEvent(new (window as any).MouseEvent('pointerdown', { bubbles: true, button: 0 })));
  hit.under = r.host.querySelector('[data-term-strip="bottom"]');
  await act(async () => void pointer('pointermove', 900, 10));
  await act(async () => ptyListener({ id: 'two', type: 'exit', exitCode: 0 }));
  await act(async () => void pointer('pointerup', 900, 10));
  // a release takes the click that comes with it: a later one is a click of its own
  await settle(act);
  assert.deepEqual(tabs(), ['one', fresh]);
  // a tab closed under the pointer takes its drag with it
  await act(async () => (r.host.querySelector(`[data-term-tab="${fresh}"]`) as HTMLElement).click());
  const last = r.host.querySelector(`[data-pane="${fresh}"] .term-grip`)!;
  await act(async () => void last.dispatchEvent(new (window as any).MouseEvent('pointerdown', { bubbles: true, button: 0 })));
  await act(async () => void pointer('pointermove', 900, 10));
  await act(async () => (r.host.querySelector(`[data-term-tab="${fresh}"] button`) as HTMLElement).click());
  await act(async () => void pointer('pointermove', 900, 10));
  await act(async () => void pointer('pointerup', 900, 10));
  assert.deepEqual(tabs(), ['one']);
  await act(async () => r.root.unmount());
});

test("the bottom panel keeps a machine's pane out of a this-Mac tab, and a drag from a closed tab shows no gone one", async () => {
  store.set({ bottomPanelOpen: true });
  saved.take = {
    active: 'here',
    tabs: [
      { id: 'here', cwd: '/repo', title: 'repo', layout: row(p('here'), p('beside')), focused: 'here', scrollback: {} },
      { id: 'other', cwd: '/repo', title: 'other', scrollback: {} },
    ],
  };
  const machine = { id: 'ssh:box', name: 'box', folder: '/w' };
  const r = await render(createElement('div', null, createElement(TerminalPanel, { cwd: '/repo', machine })));
  await settle(act);
  fakeElement();
  const tabs = () => [...r.host.querySelectorAll('[data-term-tab]')].map((n) => n.getAttribute('data-term-tab')!);
  const shown = () => r.host.querySelector('[data-term-tab][aria-pressed="true"]')?.getAttribute('data-term-tab');
  const [first, other, far] = tabs();
  await act(async () => (r.host.querySelector(`[data-term-tab="${first}"]`) as HTMLElement).click());
  const grab = async (over: string) => {
    const grip = r.host.querySelector('[data-pane="here"] .term-grip')!;
    await act(async () => void grip.dispatchEvent(new (window as any).MouseEvent('pointerdown', { bubbles: true, button: 0 })));
    hit.under = r.host.querySelector(`[data-term-tab="${over}"]`);
    await act(async () => void pointer('pointermove', 50, 10));
    await act(async () => new Promise((done) => setTimeout(done, OPEN_AFTER_MS + 30)));
  };
  // the machine's tab does not open for it, and a drop on its name changes nothing
  await grab(far);
  assert.equal(shown(), first);
  await act(async () => void pointer('pointerup', 50, 10));
  await settle(act);
  assert.deepEqual(tabs(), [first, other, far]);
  // the tab the drag began on closes while another is rested open: the gone one is not shown again
  await grab(other);
  assert.equal(shown(), other);
  await act(async () => (r.host.querySelector(`[data-term-tab="${first}"] button`) as HTMLElement).click());
  await settle(act);
  assert.deepEqual(tabs(), [other, far]);
  assert.equal(shown(), other);
  await act(async () => r.root.unmount());
});
