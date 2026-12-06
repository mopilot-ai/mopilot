// Automatic effort in the effort panel (src/components/harnessPicker/EffortPanel.tsx): Auto is the bar's first stop, set off
// from the levels like an agent's own default; under it the level it resolves to is marked, and a level picked pins that level.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render } from './support/shell-chrome-kit.ts';
import { key, measure, panel, pointer, slider, zone } from './support/effort-panel-kit.ts';

const { EffortPanel } = await import('../src/components/harnessPicker/EffortPanel.tsx');

const autoStop = (host: Element) => host.querySelector('.effort-zone.lead') as HTMLElement | null;
const resolvedDots = (host: Element) => [...host.querySelectorAll('.effort-dot.resolved')];

test('Automatic on: its stop carries the thumb, the level it resolves to is marked, and a level picked pins that level', async () => {
  const picked: string[] = [];
  const { props, log } = panel({ automatic: true, onAutomatic: () => picked.push('automatic') });
  const r = await render(h(EffortPanel, props));
  const stop = autoStop(r.host)!;
  // the stop before the levels, named Auto, is the one in effect; what it means (and the level now) is its tooltip
  assert.equal(stop.textContent, 'Auto');
  assert.ok(stop.classList.contains('on'));
  assert.equal(stop.getAttribute('title'), "Follows the model's default effort · now Medium");
  // no level carries the thumb, the level Automatic lands on is marked, and the bar says so
  assert.equal(r.host.querySelector('.effort-levels .effort-thumb'), null);
  assert.equal(resolvedDots(r.host).length, 1);
  assert.equal(r.host.querySelectorAll('.effort-dot')[1], resolvedDots(r.host)[0]);
  assert.equal(slider(r.host).getAttribute('aria-valuetext'), 'Automatic · Medium');
  // no switch under the bar any more
  assert.equal(r.host.querySelector('.hp-effort-auto'), null);
  // a level pressed is a level chosen, even the one it already resolves to
  await pointer(measure(r.host), 'pointerdown', 114);
  await pointer(measure(r.host), 'pointerdown', 214);
  assert.deepEqual(log, [
    ['effort', 'medium'],
    ['effort', 'high'],
  ]);
  log.length = 0;
  // from Auto, the left arrow has nowhere to go and the right one starts on the first level; Auto again changes nothing
  const pop = r.host.querySelector('.effort-pop')!;
  await key(pop, 'ArrowLeft');
  await key(pop, 'Home');
  assert.deepEqual(log, []);
  assert.deepEqual(picked, []);
  await key(pop, 'ArrowRight');
  assert.deepEqual(log, [['effort', 'low']]);
  await r.unmount();
  // no level known: Auto alone, nothing marked
  const none = await render(h(EffortPanel, { ...props, effort: null }));
  assert.equal(resolvedDots(none.host).length, 0);
  assert.equal(autoStop(none.host)!.getAttribute('title'), "Follows the model's default effort");
  assert.equal(slider(none.host).getAttribute('aria-valuetext'), 'Automatic');
  await none.unmount();
});

test('Automatic off: Auto is a stop like the others, picked by pointer or Home; not offered, or no levels: no stop', async () => {
  const picked: string[] = [];
  const { props, log } = panel({ automatic: false, onAutomatic: () => picked.push('automatic') });
  const off = await render(h(EffortPanel, props));
  assert.ok(!autoStop(off.host)!.classList.contains('on'));
  assert.equal(resolvedDots(off.host).length, 0);
  assert.equal(off.host.querySelector('.effort-thumb')!.textContent, 'Medium');
  assert.equal(slider(off.host).getAttribute('aria-valuetext'), 'Medium');
  // pressed left of the levels, it turns Automatic on
  await pointer(measure(off.host, 60), 'pointerdown', 10);
  assert.deepEqual(picked, ['automatic']);
  await key(off.host.querySelector('.effort-pop')!, 'Home');
  assert.deepEqual(picked, ['automatic', 'automatic']);
  assert.deepEqual(log, []);
  await off.unmount();
  // no levels: no bar, so no stop
  const flat = await render(h(EffortPanel, { ...props, efforts: [] }));
  assert.equal(autoStop(flat.host), null);
  await flat.unmount();
  // not offered (no onAutomatic): no stop, and a level in effect is just that level
  const plain = panel();
  const p = await render(h(EffortPanel, plain.props));
  assert.equal(autoStop(p.host), null);
  assert.equal(slider(p.host).getAttribute('aria-valuetext'), 'Medium');
  await p.unmount();
  // the agent's own default zone wins the place before the levels: no Auto beside it
  const own = panel({ automatic: true, onAutomatic: () => picked.push('automatic'), before: zone([], 'default', { on: true }) });
  const o = await render(h(EffortPanel, own.props));
  assert.equal(autoStop(o.host)!.textContent, 'default');
  assert.equal(o.host.querySelectorAll('.effort-zone.lead').length, 1);
  assert.equal(resolvedDots(o.host).length, 0);
  assert.equal(slider(o.host).getAttribute('aria-valuetext'), 'default');
  await o.unmount();
});
