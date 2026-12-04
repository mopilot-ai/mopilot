// Automatic effort in the effort panel (src/components/harnessPicker/EffortPanel.tsx): the bar names the level it follows,
// and its one-line switch under the bar turns it on, or off by pinning the level the bar shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render, click } from './support/shell-chrome-kit.ts';
import { measure, panel, pointer, slider } from './support/effort-panel-kit.ts';

const { EffortPanel } = await import('../src/components/harnessPicker/EffortPanel.tsx');

test('Automatic: the bar says the level it follows, or Automatic alone; its switch turns it on or pins the level shown, and a level pressed under it pins that level', async () => {
  const picked: string[] = [];
  const { props, log } = panel({ automatic: true, onAutomatic: () => picked.push('automatic') });
  const r = await render(h(EffortPanel, props));
  const sw = r.host.querySelector('.hp-effort-auto')!;
  assert.equal(sw.getAttribute('aria-pressed'), 'true');
  // one line: its name and a switch that is on, with what it means as the tooltip
  assert.equal(sw.textContent, 'Automatic effort');
  assert.equal(sw.getAttribute('title'), "Follows the model's default effort");
  assert.ok(sw.querySelector('.toggle.on'));
  // the thumb stays on the level the model resolves to, and the bar says the level is Automatic's
  assert.equal(r.host.querySelector('.effort-thumb')!.textContent, 'Medium');
  assert.equal(slider(r.host).getAttribute('aria-valuetext'), 'Automatic · Medium');
  // turned off, it pins the level the bar shows
  await click(sw);
  assert.deepEqual(picked, []);
  assert.deepEqual(log, [['effort', 'medium']]);
  log.length = 0;
  // a level pressed under Automatic is a level chosen: even the one it already resolves to
  await pointer(measure(r.host), 'pointerdown', 114);
  await pointer(measure(r.host), 'pointerdown', 214);
  assert.deepEqual(log, [
    ['effort', 'medium'],
    ['effort', 'high'],
  ]);
  await r.unmount();
  // off: the switch turns it on
  const off = await render(h(EffortPanel, { ...props, automatic: false }));
  assert.equal(off.host.querySelector('.hp-effort-auto')!.getAttribute('aria-pressed'), 'false');
  assert.equal(off.host.querySelector('.hp-effort-auto .toggle.on'), null);
  await click(off.host.querySelector('.hp-effort-auto')!);
  assert.deepEqual(picked, ['automatic']);
  await off.unmount();
  // no level known: Automatic alone, and no thumb on any level; the switch has no level to pin, so it stays on
  const none = await render(h(EffortPanel, { ...props, effort: null }));
  assert.equal(none.host.querySelector('.effort-thumb'), null);
  assert.equal(slider(none.host).getAttribute('aria-valuetext'), 'Automatic');
  log.length = 0;
  await click(none.host.querySelector('.hp-effort-auto')!);
  assert.deepEqual(log, []);
  assert.deepEqual(picked, ['automatic']);
  await none.unmount();
  // no levels: no row
  const flat = await render(h(EffortPanel, { ...props, efforts: [] }));
  assert.equal(flat.host.querySelector('.hp-effort-auto'), null);
  await flat.unmount();
  // not offered (no onAutomatic): no row, and a level in effect is just that level
  const plain = panel();
  const p = await render(h(EffortPanel, plain.props));
  assert.equal(p.host.querySelector('.hp-effort-auto'), null);
  assert.equal(slider(p.host).getAttribute('aria-valuetext'), 'Medium');
  await p.unmount();
});
