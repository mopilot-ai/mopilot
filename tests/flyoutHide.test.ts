// A flyout beside a harness list closes once the pointer rests on a row that opens none (useFlyoutHide in
// src/components/ui/MenuList.tsx): the model picker kept Codex's flyout, and Codex highlighted, beside Auto (all harnesses).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stubSlice } from './support/stubs.ts';

let storeRef: any;
stubSlice('src/store/projects.ts', {
  setChatConfig: (id: string, patch: any) =>
    storeRef.set((s: any) => ({ chatConfig: { ...s.chatConfig, [id]: { ...s.chatConfig?.[id], ...patch } } })),
});
const f = await import('./support/harness-picker-ui/fixture.ts');
const { $, $$, click, mount, mouse, store, createElement, ModelPicker, openHarnesses, row } = f;
storeRef = store;
const { act, useState } = await import('react');
const { createPortal } = await import('react-dom');
const UI = await import('../src/components/ui/MenuList.tsx');
const { SUBMENU_HIDE_MS, useFlyoutHide } = UI;
const MenuList = UI.MenuList as any;
const MenuRow = UI.MenuRow as any;

const flyout = (label: string) => $(`.popover-layer [role=menu][aria-label="${label}"]`);
const plainRow = (title: string) => $$('.hp-harnesses .menu-item').find((r) => r.querySelector('.menu-title')?.textContent === title)!;
/** Lets the hide delay run out (real timers: React's act flushes the update the timer makes). */
const waitHide = (ms = SUBMENU_HIDE_MS + 40) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

test('model picker: the pointer resting on Auto (all harnesses) closes the Codex flyout, so only the row under it looks highlighted', async () => {
  const m = await mount(createElement(ModelPicker, { threadId: null }));
  await openHarnesses();
  await mouse(row('Codex'), 'mousemove');
  assert.ok(flyout('Codex'));
  assert.match(row('Codex').className, /\bopen\b/);
  await mouse(plainRow('Auto (all harnesses)'), 'mousemove');
  // crossing the row on the way into the flyout keeps it for a moment
  assert.ok(flyout('Codex'), 'the flyout stays while the pointer may be on its way into it');
  await waitHide();
  assert.ok(!flyout('Codex'), 'the flyout no longer stands beside a row the pointer left');
  assert.doesNotMatch(row('Codex').className, /\bopen\b/);
  assert.equal(row('Codex').getAttribute('aria-expanded'), 'false');
  // back on a harness row, its flyout opens again
  await mouse(row('Codex'), 'mousemove');
  assert.ok(flyout('Codex'));
  // Manage harnesses… closes it the same way
  await mouse(plainRow('Manage harnesses…'), 'mousemove');
  await waitHide();
  assert.ok(!flyout('Codex'));
  await m.unmount();
});

test('model picker: reaching a harness row or the flyout in time keeps it; a keyboard-opened flyout ignores the pointer', async () => {
  const m = await mount(createElement(ModelPicker, { threadId: null }));
  await openHarnesses();
  await mouse(row('Codex'), 'mousemove');
  // over Auto, then back onto Codex before the delay ends: Codex keeps its flyout
  await mouse(plainRow('Auto (all harnesses)'), 'mousemove');
  await mouse(row('Codex'), 'mousemove');
  await waitHide();
  assert.ok(flyout('Codex'));
  // over Auto, then out of the list (into the flyout beside it): kept
  await mouse(plainRow('Auto (all harnesses)'), 'mousemove');
  await mouse($('.hp-harnesses')!, 'mouseout', { relatedTarget: flyout('Codex') });
  await waitHide();
  assert.ok(flyout('Codex'), 'the pointer went into the flyout');
  // opened from the keyboard (a click without detail), it stays until the keyboard closes it
  await click(row('Claude Code'));
  assert.ok(flyout('Claude Code'));
  await mouse(plainRow('Auto (all harnesses)'), 'mousemove');
  await waitHide();
  assert.ok(flyout('Claude Code'));
  await m.unmount();
});

/** A list with one row that opens a flyout and one that doesn't, the flyout's state kept by the caller. */
function List({ log }: { log: string[] }) {
  const [open, setOpen] = useState(true);
  const hide = useFlyoutHide(
    open
      ? () => {
          log.push('hide');
          setOpen(false);
        }
      : null,
  );
  return createElement(
    MenuList,
    { label: 'List', autoFocus: false, ...hide },
    createElement(
      MenuRow,
      { id: 'sub', 'aria-haspopup': 'menu', onMouseMove: () => setOpen(true) },
      createElement('span', { id: 'inner' }, 'Sub'),
      // a badge's tooltip, portalled to the page's body
      createPortal(createElement('span', { id: 'tip' }, 'Tip'), document.body),
    ),
    createElement(MenuRow, { id: 'plain' }, 'Plain'),
    // the flyout closed some other way (a pick, the keyboard)
    createElement('button', { id: 'shut', onClick: () => setOpen(false) }, 'Shut'),
    createElement('div', { id: 'state' }, open ? 'open' : 'shut'),
  );
}

test('useFlyoutHide: one close per rest, none with nothing open, and none after the list unmounts', async () => {
  const log: string[] = [];
  const m = await mount(createElement(List, { log }));
  // a move inside a row that opens a flyout (on its child element) keeps it
  await mouse($('#inner')!, 'mousemove');
  await waitHide();
  assert.equal($('#state')!.textContent, 'open');
  // moves in a portal the row renders (outside the list in the page, inside it for React) keep it too
  await mouse($('#plain')!, 'mousemove');
  await mouse($('#tip')!, 'mousemove');
  await mouse($('#tip')!, 'mousemove');
  await waitHide();
  assert.equal($('#state')!.textContent, 'open');
  // several moves over plain rows and the list's own padding start one close
  await mouse($('#plain')!, 'mousemove');
  await mouse($('#plain')!, 'mousemove');
  await mouse($('[role=menu]')!, 'mousemove');
  await waitHide();
  assert.deepEqual(log, ['hide']);
  assert.equal($('#state')!.textContent, 'shut');
  // nothing open: moving starts nothing
  await mouse($('#plain')!, 'mousemove');
  await waitHide();
  assert.deepEqual(log, ['hide']);
  // closed some other way while a close waits: the wait ends without closing again
  await mouse($('#sub')!, 'mousemove');
  await mouse($('#plain')!, 'mousemove');
  await click($('#shut'));
  await waitHide();
  assert.deepEqual(log, ['hide']);
  // a close still waiting when the list goes away never runs
  await mouse($('#sub')!, 'mousemove');
  await mouse($('#plain')!, 'mousemove');
  await m.unmount();
  await waitHide();
  assert.deepEqual(log, ['hide']);
});
