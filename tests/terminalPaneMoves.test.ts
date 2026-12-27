// Terminal panes moved by hand: the pure moves lose and double no pane, a drag shows where a pane goes, and a pane moved to
// another tab keeps its terminal, shell and find bar.
import {
  store,
  ptyListener,
  L,
  H,
  row,
  col,
  p,
  spawns,
  kills,
  box,
  hit,
  pointer,
  press,
  fakeElement,
  createElement,
  act,
  TerminalSplit,
  applyPaneAction,
  paneTarget,
  startPaneDrag,
  OPEN_AFTER_MS,
  sidePaneMoves,
  settle,
  render,
  terms,
  calls,
} from './support/pane-moves-kit.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('a pane goes beside another on the side asked, and no order of moves and closes loses or doubles one', () => {
  assert.deepEqual(L.putBeside(p('a'), 'a', 'b', 'left'), row(p('b'), p('a')));
  assert.deepEqual(L.putBeside(p('a'), 'a', 'b', 'down'), col(p('a'), p('b')));
  const two = row(p('a'), p('c'));
  assert.deepEqual(L.putBeside(two, 'c', 'b', 'up'), row(p('a'), col(p('b'), p('c'))));
  assert.equal(L.putBeside(two, 'none', 'b', 'up'), two);
  // a long run of drops, keys and closes over a fixed set
  const sides = ['left', 'right', 'up', 'down'] as const;
  let seed = 7;
  const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  let layout: any = row(p('a'), col(p('b'), row(p('c'), p('d'))));
  let have = ['a', 'b', 'c', 'd'];
  for (let i = 0; i < 400; i++) {
    const pane = have[rand(have.length)];
    const side = sides[rand(4)];
    if (i % 97 === 96 && have.length > 2) {
      layout = L.closePane(layout, pane);
      have = have.filter((x) => x !== pane);
    } else if (i % 2) layout = L.movePane(layout, pane, side);
    else layout = L.dropPane(layout, layout, 't', pane, { tab: 't', pane: have[rand(have.length)], side })?.to ?? layout;
    assert.deepEqual([...L.panesOf(layout)].sort(), have);
    assert.ok(L.fits(layout));
  }
});

test('a drop that changes nothing, or would make a pane too small, is none', () => {
  const two = row(p('a'), p('b'));
  assert.equal(L.dropPane(two, two, 't', 'none', { tab: null }), null);
  assert.equal(L.dropPane(p('a'), null, 't', 'a', { tab: null }), null);
  assert.deepEqual(L.dropPane(two, null, 't', 'a', { tab: null }), { from: p('b'), to: p('a') });
  assert.equal(L.dropPane(two, two, 't', 'a', { tab: 't', pane: 'a', side: 'left' }), null);
  assert.equal(L.dropPane(two, two, 't', 'a', { tab: 't', pane: 'b', side: 'left' }), null);
  assert.equal(L.dropPane(two, null, 't', 'a', { tab: 'u', pane: 'x', side: 'left' }), null);
  assert.equal(L.dropPane(two, p('x'), 't', 'a', { tab: 'u', pane: 'y', side: 'left' }), null);
  assert.deepEqual(L.dropPane(p('a'), p('x'), 't', 'a', { tab: 'u', pane: 'x', side: 'left' }), { from: null, to: row(p('a'), p('x')) });
  let narrow: any = p('x');
  for (const id of ['1', '2', '3']) narrow = L.putBeside(narrow, 'x', id, 'right');
  assert.equal(L.dropPane(two, narrow, 't', 'a', { tab: 'u', pane: 'x', side: 'right' }), null);
});

test('a pane moves by key beyond its neighbour, or along the whole side of the tab', () => {
  const two = row(p('a'), p('b'));
  assert.deepEqual(L.movePane(two, 'b', 'left'), row(p('b'), p('a')));
  assert.deepEqual(L.movePane(two, 'a', 'right'), row(p('b'), p('a')));
  assert.deepEqual(L.movePane(col(p('a'), p('b')), 'b', 'up'), col(p('b'), p('a')));
  assert.deepEqual(L.movePane(two, 'a', 'down'), col(p('b'), p('a')));
  assert.deepEqual(L.movePane(two, 'a', 'up'), col(p('a'), p('b')));
  assert.equal(L.movePane(two, 'a', 'left'), two);
  assert.equal(L.movePane(two, 'none', 'left'), two);
  assert.equal(L.movePane(p('a'), 'a', 'left').constructor, Object);
  // too small beside its neighbour, or along the side: left as it was
  let narrow: any = p('x');
  for (const id of ['1', '2', '3']) narrow = L.putBeside(narrow, 'x', id, 'right');
  assert.equal(L.movePane(row(p('y'), narrow, 0.1), 'y', 'right').constructor, Object);
  const thin = row(row(p('a'), p('b'), 0.9), p('c'));
  assert.equal(L.movePane(thin, 'c', 'left'), thin);
  assert.equal(L.movePane(row(p('a'), col(p('b'), p('c')), 0.1), 'b', 'down').constructor, Object);
  // along the whole side it would be too small
  const small = row(col(p('a'), p('b')), p('c'), 0.9);
  const low = { ...small, a: { ...small.a, ratio: 0.15 } };
  assert.equal(L.movePane(low, 'c', 'up'), low);
  assert.equal(L.nearestSide(0.1, 0.5), 'left');
  assert.equal(L.nearestSide(0.9, 0.5), 'right');
  assert.equal(L.nearestSide(0.5, 0.1), 'up');
  assert.equal(L.nearestSide(0.5, 0.9), 'down');
  assert.deepEqual(applyPaneAction(two, 'b', 'move-terminal-pane-left'), { layout: row(p('b'), p('a')), focused: 'b' });
});

test('the tabs after a drop: a new one beside the old, an emptied one gone, focus on what is left', () => {
  type T = { id: string; l?: any; f?: string };
  const of = {
    layout: (t: T) => t.l,
    focused: (t: T) => t.f,
    set: (t: T, l: any, f: string) => ({ ...t, l, f }),
    fresh: (): T => ({ id: 'new' }),
  };
  const tabs: T[] = [{ id: 'a', l: row(p('a'), p('a2')), f: 'a' }, { id: 'b' }, { id: 'c' }];
  const own = H.movedTabs(tabs, 'a', 'a', { tab: null }, of)!;
  assert.deepEqual(
    own.tabs.map((t) => [t.id, t.f]),
    [
      ['a', 'a2'],
      ['new', 'a'],
      ['b', undefined],
      ['c', undefined],
    ],
  );
  assert.equal(own.front, 'new');
  assert.equal(H.isMoving('a'), true);
  H.park('a', { x: 1 });
  assert.deepEqual(H.adopt('a'), { x: 1 });
  assert.equal(H.adopt('a'), undefined);
  const into = H.movedTabs(tabs, 'b', 'b', { tab: 'c', pane: 'c', side: 'right' }, of)!;
  assert.deepEqual(
    into.tabs.map((t) => t.id),
    ['a', 'c'],
  );
  const kept = H.movedTabs(
    [{ id: 'a', l: row(p('a'), p('a2')), f: 'a2' }, { id: 'b' }],
    'a',
    'a',
    { tab: 'b', pane: 'b', side: 'up' },
    of,
  )!;
  assert.equal(kept.tabs[0].f, 'a2');
  const within = H.movedTabs(tabs, 'a', 'a2', { tab: 'a', pane: 'a', side: 'left' }, of)!;
  assert.deepEqual(within.tabs[0].l, row(p('a2'), p('a')));
  assert.equal(H.isMoving('a2'), false);
  assert.equal(H.movedTabs(tabs, 'none', 'a', { tab: null }, of), null);
  assert.equal(H.movedTabs(tabs, 'a', 'a', { tab: 'none', pane: 'x', side: 'up' }, of), null);
  assert.equal(H.movedTabs(tabs, 'b', 'b', { tab: null }, of), null);
});

/** Two tabs of one surface, drawn by hand: tab t split in two, tab u in one, their names and the strip's free end. */
function drawn() {
  document.body.innerHTML = `
    <div data-term-strip="side"><div class="tb-tab" data-term-tab="t"></div><div class="tb-tab" data-term-tab="u"></div><button></button><i></i></div>
    <div class="term-split" data-surface="side" data-tab="t"><div data-pane="a"></div><div data-pane="b"></div></div>`;
  const $ = (s: string) => document.querySelector(s) as HTMLElement;
  box($('[data-term-strip]'), 0, 0, 500, 30);
  box($('[data-term-tab="u"]'), 100, 0, 100, 30);
  box($('[data-pane="b"]'), 100, 100, 100, 100);
  const layouts: Record<string, any> = { t: row(p('a'), p('b')), u: p('u') };
  const log: unknown[] = [];
  let front = 't';
  const moves = {
    surface: 'side' as const,
    front: () => front,
    open: (id: string) => {
      log.push(['open', id]);
      front = id;
    },
    layoutOf: (id: string) => layouts[id] ?? null,
    machineOf: (_tab: string) => '',
    move: (...a: unknown[]) => log.push(['move', ...a]),
  };
  return { $, moves, log, layouts };
}

test('where a drop would go: a half of a pane, a tab to open, an open tab, a tab of its own, or nowhere', () => {
  const { $, moves } = drawn();
  const at = (el: Element | null, x = 110, y = 150) => {
    hit.under = el;
    return paneTarget(moves, 't', 'a', x, y) as any;
  };
  assert.equal(at(null), null);
  assert.equal(at(document.body), null);
  assert.deepEqual(at($('[data-pane="b"]'), 195, 150), {
    drop: { tab: 't', pane: 'b', side: 'right' },
    box: { left: 150, top: 100, width: 50, height: 100 },
  });
  assert.equal(at($('[data-pane="b"]'), 150, 198).box.top, 150);
  assert.equal(at($('[data-pane="a"]')), null);
  assert.equal(at($('[data-term-tab="t"]')), null);
  assert.deepEqual(at($('[data-term-tab="u"]')), { open: 'u' });
  assert.equal(at($('button')), null);
  assert.equal(at($('i'), 20), null);
  assert.equal(at($('i'), 20), null);
  box(document.querySelectorAll('.tb-tab')[1], 100, 0, 100, 30);
  assert.deepEqual(at($('i'), 300), { drop: { tab: null }, box: { left: 204, top: 4, width: 72, height: 22 } });
  moves.open('u');
  // an open tab with no room, or with no panes to read
  const u = moves.layoutOf('u');
  const layouts2 = moves.layoutOf;
  moves.layoutOf = (id: string) => (id === 'u' ? null : layouts2(id));
  assert.equal(at($('[data-term-tab="u"]')), null);
  let narrow: any = p('x');
  for (const [at, id] of [
    ['x', '1'],
    ['1', '2'],
    ['2', '3'],
  ])
    narrow = L.putBeside(narrow, at, id, 'right');
  moves.layoutOf = (id: string) => (id === 'u' ? narrow : layouts2(id));
  assert.equal(at($('[data-term-tab="u"]')), null);
  moves.layoutOf = layouts2;
  assert.ok(u);
  assert.deepEqual(at($('[data-term-tab="u"]')).drop, { tab: 'u', pane: 'u', side: 'right' });
  // a strip with no tab drawn starts at its left
  for (const n of document.querySelectorAll('.tb-tab')) n.remove();
  assert.equal(at($('i'), 300).box.left, 0);
});

test('a drag shows the drop, opens a tab rested on, and moves once; a click, Escape and a drop elsewhere change nothing', async () => {
  const { $, moves, log } = drawn();
  assert.equal(startPaneDrag(press(0, 0, 2), moves, 't', 'a'), null);
  const hint = () => document.querySelector('.term-drop-hint') as HTMLElement | null;
  const start = () => startPaneDrag(press(10, 10), moves, 't', 'a');
  start();
  hit.under = $('[data-pane="b"]');
  pointer('pointermove', 11, 11);
  assert.equal(hint(), null);
  pointer('pointerup', 11, 11);
  assert.equal(hint(), null);
  assert.deepEqual(log, []);
  start();
  pointer('pointermove', 195, 150);
  assert.equal(hint()!.hidden, false);
  assert.equal(hint()!.style.left, '150px');
  assert.ok(document.body.classList.contains('dragging-by-hand'));
  pointer('pointerup', 195, 150);
  assert.deepEqual(log.splice(0), [['move', 't', 'a', { tab: 't', pane: 'b', side: 'right' }]]);
  // rest on a name: it opens; Escape goes back, and neither it nor Return reaches the shell
  start();
  hit.under = $('[data-term-tab="u"]');
  pointer('pointermove', 150, 10);
  pointer('pointermove', 151, 10);
  await new Promise((r) => setTimeout(r, OPEN_AFTER_MS + 30));
  assert.deepEqual(log, [['open', 'u']]);
  const reached: string[] = [];
  const shell = (e: KeyboardEvent) => reached.push(e.key);
  window.addEventListener('keydown', shell, true);
  const press2 = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
  press2('Enter');
  press2('x');
  press2('Escape');
  window.removeEventListener('keydown', shell, true);
  assert.deepEqual(log.splice(0), [
    ['open', 'u'],
    ['open', 't'],
  ]);
  assert.equal(hint(), null);
  // a name left before it opens stays shut; a blur ends the drag
  start();
  pointer('pointermove', 150, 10);
  hit.under = null;
  pointer('pointermove', 300, 300);
  window.dispatchEvent(new (window as any).Event('blur'));
  await new Promise((r) => setTimeout(r, OPEN_AFTER_MS + 30));
  assert.deepEqual(log, []);
});

test('a pane moved to another tab keeps its shell, terminal and find bar; only a tab left empty goes', async () => {
  store.set({
    paneTabs: [
      { id: 't', kind: 'terminal', cwd: '/repo', title: 'repo', termLayout: row(p('t'), p('t2')), termFocus: 't' },
      { id: 'u', kind: 'terminal', cwd: '/other', title: 'other', ownerChat: 'c' },
    ],
    paneActive: 't',
    threads: {},
    segments: {},
    route: { name: 'thread', id: 'c' },
    split: null,
  });
  const exits: string[] = [];
  function Surface() {
    const tabs = store.exports.useStore((s: any) => s.paneTabs);
    return createElement(
      'div',
      null,
      tabs.map((t: any) =>
        createElement(TerminalSplit, {
          key: t.id,
          tab: t,
          layout: t.termLayout,
          focused: t.termFocus,
          visible: true,
          moves: sidePaneMoves,
          onLayout: () => {},
          onExit: () => exits.push(t.id),
          onClose: () => {},
        }),
      ),
    );
  }
  const r = await render(createElement(Surface));
  await settle(act);
  fakeElement();
  assert.deepEqual(spawns(), ['t', 't2', 'u']);
  const first = terms[0];
  await act(async () => void first.keyHandler!(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', metaKey: true, cancelable: true })));
  assert.ok(r.host.querySelector('[data-pane="t"] .term-find'));
  await act(async () => sidePaneMoves.move('t', 't', { tab: 'u', pane: 'u', side: 'left' }));
  await settle(act);
  assert.deepEqual(spawns(), ['t', 't2', 'u']);
  assert.deepEqual(kills(), []);
  assert.equal(first.disposed, false);
  const moved = r.host.querySelector('[data-tab="u"] [data-pane="t"]')!;
  assert.ok(moved.querySelector('.term-view')!.contains((first as any).element));
  assert.ok(moved.querySelector('.term-find'));
  assert.equal(sidePaneMoves.front(), 'u');
  assert.deepEqual(sidePaneMoves.layoutOf('u'), row(p('t'), p('u')));
  assert.equal(sidePaneMoves.layoutOf('gone'), null);
  store.set({ paneTabs: [...store.get().paneTabs, { id: 'plain', kind: 'terminal' }] });
  assert.deepEqual(sidePaneMoves.layoutOf('plain'), p('plain'));
  await settle(act);
  store.set({ paneTabs: store.get().paneTabs.filter((t: any) => t.id !== 'plain') });
  await settle(act);
  calls.splice(0, calls.length, ...calls.filter((c) => c[1] !== 'plain'));
  // nothing for a drop that changes nothing
  const before = store.get().paneTabs;
  await act(async () => sidePaneMoves.move('u', 'u', { tab: 'u', pane: 'u', side: 'left' }));
  assert.equal(store.get().paneTabs, before);
  // the grip starts a drag; a tab of its own takes the source's title, folder and chat
  const grip = moved.querySelector('.term-grip')!;
  await act(async () => void grip.dispatchEvent(new (window as any).MouseEvent('pointerdown', { bubbles: true, button: 0 })));
  hit.under = null;
  pointer('pointermove', 50, 50);
  assert.ok(document.querySelector('.term-drop-hint'));
  await act(async () => sidePaneMoves.move('u', 't', { tab: null }));
  await settle(act);
  const made = store.get().paneTabs.at(-1);
  assert.deepEqual([made.title, made.cwd, made.ownerChat, made.termFocus], ['other', '/other', 'c', 't']);
  // the shell's exit reaches the tab that now holds the pane
  ptyListener({ id: 't', type: 'exit', exitCode: 0 });
  await settle(act);
  assert.deepEqual(exits, [made.id]);
  // the last pane of a tab moved: that tab is gone, and nothing was restarted or ended
  await act(async () => sidePaneMoves.move(made.id, 't', { tab: 't', pane: 't2', side: 'down' }));
  await settle(act);
  assert.deepEqual(
    store.get().paneTabs.map((t: any) => t.id),
    ['t', 'u'],
  );
  assert.deepEqual(spawns(), ['t', 't2', 'u']);
  assert.deepEqual(kills(), []);
  await act(async () => r.root.unmount());
  assert.deepEqual(kills().sort(), ['t', 't2', 'u']);
  assert.equal(document.querySelector('.term-drop-hint'), null);
});
