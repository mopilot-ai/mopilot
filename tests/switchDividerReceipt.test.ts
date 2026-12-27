// The switch divider's receipt: it opens to what a switch sent and left out, and from there to the exact handoff text.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mockStore, render, settle, resetStore } from './support/thread-kit.ts';
import { createElement as h } from 'react';

mockStore();
const { BlockItem } = await import('../src/components/thread/Items.tsx');
beforeEach(() => resetStore());
const text = (el: Element | null | undefined) => el?.textContent ?? '';

test('a switch divider with a receipt opens to what was sent and left out, and from there to the exact handoff', async () => {
  const v = await render(h('div'));
  const receipt = { mode: 'auto', turns: 14, first: 1, full: 5, shortened: 7, omitted: 2, readBack: 'tool', images: { sent: 1, total: 2 } };
  await v.rerender(
    h(BlockItem, {
      item: { id: 'sw', type: 'statusNote', kind: 'switch', text: 'Codex → Claude Code', handoff: 'EXACT', receipt } as any,
      cwd: '/r',
    }),
  );
  const toggle = () => v.$('.switch-divider-row .switch-divider-toggle')!;
  assert.equal(text(toggle()), 'Details');
  assert.equal(toggle().getAttribute('aria-expanded'), 'false');
  assert.ok(!v.$('.switch-receipt'));
  await settle(() => toggle().click());
  assert.equal(toggle().getAttribute('aria-expanded'), 'true');
  const lines = text(v.$('.switch-receipt'));
  assert.match(lines, /Sent: 12 turns \(7 shortened, 1 earlier picture sent again\)/);
  assert.match(lines, /Left out: tool results, 2 older turns \(t1-t2\), 1 picture/);
  assert.match(lines, /It can read the rest with a MoPilot tool\./);
  await settle(() => v.$('.switch-receipt .switch-divider-toggle')!.click());
  assert.equal(text(v.$('.switch-handoff')), 'EXACT');
  await settle(() => toggle().click());
  assert.ok(!v.$('.switch-receipt'));
  // a receipt that is none leaves the older divider
  await v.rerender(
    h(BlockItem, {
      item: { id: 'sw3', type: 'statusNote', kind: 'switch', text: 'S', handoff: 'H', receipt: { mode: 'x' } } as any,
      cwd: '/r',
    }),
  );
  assert.equal(text(toggle()), 'Hide handoff');
  await settle(() => toggle().click());
  assert.equal(text(toggle()), 'View handoff');
  await v.unmount();
});
