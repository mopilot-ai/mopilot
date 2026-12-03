// src/components/harnessPicker/EffortPanel.tsx: the model picker's effort panel, shared by the composer's model picker and
// MoMo's brain chip: its More row, the one-line head (the model line back to the list), the one effort bar by pointer and
// arrow keys (the thumb names the stop in effect, a hovered one is named beside it), the agent's default as a named zone
// before the levels, several agents as the last stop after them, the harness's own level names, and what it says without
// levels. Automatic effort's switch is in effortPanelAutomatic.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render, click, flush } from './support/shell-chrome-kit.ts';
import { key, measure, panel, pointer, slider, zone } from './support/effort-panel-kit.ts';

const { EffortPanel, MoreRow } = await import('../src/components/harnessPicker/EffortPanel.tsx');

test('the head is the model line, back to the list; the thumb names the level; arrows move within the levels', async () => {
  const { props, log } = panel();
  const r = await render(h(EffortPanel, props, h('p', null, 'below')));
  await flush();
  const pop = r.host.querySelector('.effort-pop')!;
  // one line: the model, no effort name of its own
  assert.equal(r.host.querySelector('.effort-name'), null);
  assert.match(r.host.querySelector('.effort-title')!.textContent!, /Claude Code · Opus/);
  assert.equal(r.host.querySelector('.effort-thumb')!.textContent, 'Medium');
  assert.equal(slider(r.host).getAttribute('aria-valuenow'), '1');
  assert.equal(slider(r.host).getAttribute('aria-valuemax'), '2');
  assert.equal(slider(r.host).getAttribute('aria-valuetext'), 'Medium');
  // the fill ends under the thumb, and only the levels below it are inside it
  assert.ok(r.host.querySelector('.effort-fill:not(.through)'));
  assert.deepEqual(
    [...r.host.querySelectorAll('.effort-dot')].map((d) => d.classList.contains('in')),
    [true, false, false],
  );
  assert.equal(r.host.querySelector('.effort-zone'), null);
  assert.ok(r.host.textContent!.includes('below'));
  await click(r.host.querySelector('button[aria-label="Select harness and model"]')!);
  await key(pop, 'ArrowRight');
  await key(pop, 'ArrowLeft');
  await key(pop, 'Enter');
  assert.deepEqual(log, [['back'], ['effort', 'high'], ['effort', 'low']]);
  await r.unmount();
  // at either end an arrow changes nothing
  for (const [effort, arrow] of [
    ['high', 'ArrowRight'],
    ['low', 'ArrowLeft'],
  ]) {
    const end = panel({ effort });
    const t = await render(h(EffortPanel, end.props));
    await key(t.host.querySelector('.effort-pop')!, arrow);
    assert.deepEqual(end.log, []);
    await t.unmount();
  }
});

test('the bar follows the pointer while a button is held, and names the level under a pointer that is only passing', async () => {
  const { props, log } = panel();
  const r = await render(h(EffortPanel, props));
  const track = measure(r.host);
  // on the level it has: nothing to change
  await pointer(track, 'pointerdown', 114);
  await pointer(track, 'pointerdown', 214);
  await pointer(track, 'pointermove', 14);
  // past either end with no zone there: the level at that end
  await pointer(track, 'pointerdown', -40);
  await pointer(track, 'pointerdown', 400);
  assert.deepEqual(log, [
    ['effort', 'high'],
    ['effort', 'low'],
    ['effort', 'low'],
    ['effort', 'high'],
  ]);
  // no button held: the level under the pointer is named, the level in effect is not named twice
  log.length = 0;
  assert.equal(r.host.querySelector('.effort-ghost'), null);
  await pointer(track, 'pointermove', 214, 0);
  assert.equal(r.host.querySelector('.effort-ghost')!.textContent, 'High');
  await pointer(track, 'pointermove', 114, 0);
  assert.equal(r.host.querySelector('.effort-ghost'), null);
  await pointer(track, 'pointermove', 14, 0);
  assert.equal(r.host.querySelector('.effort-ghost')!.textContent, 'Low');
  // React hears a pointer leaving as its pointerout
  await pointer(track, 'pointerout', 300, 0);
  assert.equal(r.host.querySelector('.effort-ghost'), null);
  // a press ends the preview
  await pointer(track, 'pointermove', 214, 0);
  await pointer(track, 'pointerdown', 114);
  assert.equal(r.host.querySelector('.effort-ghost'), null);
  assert.deepEqual(log, []);
  await r.unmount();
});

test('no level chosen, or one the model does not list: no thumb on any level, and the bar says it is not set', async () => {
  for (const effort of [null, 'max']) {
    const { props, log } = panel({ effort });
    const r = await render(h(EffortPanel, props));
    assert.equal(slider(r.host).getAttribute('aria-valuenow'), null);
    assert.equal(slider(r.host).getAttribute('aria-valuetext'), 'Not set');
    assert.equal(r.host.querySelector('.effort-thumb'), null);
    assert.equal(r.host.querySelector('.effort-fill'), null);
    assert.equal(r.host.querySelectorAll('.effort-dot').length, 3);
    assert.equal(r.host.querySelectorAll('.effort-dot.in').length, 0);
    // the right arrow starts at the first level; the left arrow has nowhere to go
    const pop = r.host.querySelector('.effort-pop')!;
    await key(pop, 'ArrowLeft');
    await key(pop, 'ArrowRight');
    assert.deepEqual(log, [['effort', 'low']]);
    await r.unmount();
  }
});

test('the agent’s own default is a zone before the levels: its name on the bar, the thumb while it is in effect', async () => {
  // a level in effect: the zone is there, off, and the first stop for the arrows and the pointer
  const off = panel({ effort: 'low' });
  off.props.before = zone(off.log, 'Default');
  const r = await render(h(EffortPanel, off.props));
  const lead = r.host.querySelector('.effort-zone.lead')!;
  assert.equal(lead.textContent, 'Default');
  assert.equal(lead.getAttribute('data-label'), 'Default');
  assert.equal(lead.classList.contains('on'), false);
  assert.equal(slider(r.host).getAttribute('aria-valuenow'), '1');
  assert.equal(slider(r.host).getAttribute('aria-valuemax'), '3');
  await key(r.host.querySelector('.effort-pop')!, 'ArrowLeft');
  const track = measure(r.host, 70);
  await pointer(track, 'pointerdown', 30);
  // inside the levels' room the pointer still finds a level
  await pointer(track, 'pointerdown', 70 + 214);
  assert.deepEqual(off.log, [['Default'], ['Default'], ['effort', 'high']]);
  await r.unmount();

  // the default in effect: the zone is the thumb, no level has one and nothing is filled
  const on = panel({ effort: 'default' });
  on.props.before = zone(on.log, 'Default', { on: true });
  const d = await render(h(EffortPanel, on.props));
  assert.ok(d.host.querySelector('.effort-zone.lead.on'));
  assert.equal(d.host.querySelector('.effort-thumb'), null);
  assert.equal(d.host.querySelector('.effort-fill'), null);
  assert.equal(slider(d.host).getAttribute('aria-valuenow'), '0');
  assert.equal(slider(d.host).getAttribute('aria-valuetext'), 'Default');
  const pop = d.host.querySelector('.effort-pop')!;
  // already on: the pointer on it and the arrow past it change nothing; the arrow the other way is the first level
  await pointer(measure(d.host, 70), 'pointerdown', 30);
  await key(pop, 'ArrowLeft');
  await key(pop, 'ArrowRight');
  // the pointer over the zone previews no level
  await pointer(slider(d.host), 'pointermove', 30, 0);
  assert.equal(d.host.querySelector('.effort-ghost'), null);
  assert.deepEqual(on.log, [['effort', 'low']]);
  await d.unmount();

  // nothing chosen yet: the right arrow starts at the zone, the bar's first stop
  const unset = panel({ effort: null });
  unset.props.before = zone(unset.log, 'Default');
  const u = await render(h(EffortPanel, unset.props));
  await key(u.host.querySelector('.effort-pop')!, 'ArrowRight');
  assert.deepEqual(unset.log, [['Default']]);
  await u.unmount();
});

test('several agents is the last stop after the levels, named like a level: the fill runs through to it, and a level picked leaves it', async () => {
  // off: a stop with no name on the bar, the last one for the arrows and the pointer
  const off = panel({ effort: 'high' });
  off.props.after = zone(off.log, 'Ultra');
  const r = await render(h(EffortPanel, off.props));
  const end = r.host.querySelector('.effort-zone.end')!;
  assert.equal(end.textContent, '');
  assert.equal(end.querySelectorAll('.effort-dot').length, 1);
  assert.equal(end.getAttribute('data-label'), null);
  assert.equal(end.classList.contains('on'), false);
  assert.equal(end.getAttribute('title'), null);
  assert.equal(slider(r.host).getAttribute('aria-valuemax'), '3');
  // the pointer on it names it, there and nowhere among the levels; on a level again, that level is named
  const track = measure(r.host);
  await pointer(track, 'pointermove', 260, 0);
  assert.equal(end.querySelector('.effort-ghost')!.textContent, 'Ultra');
  assert.equal(r.host.querySelector('.effort-levels .effort-ghost'), null);
  await pointer(track, 'pointermove', 14, 0);
  assert.equal(end.querySelector('.effort-ghost'), null);
  assert.equal(r.host.querySelector('.effort-levels .effort-ghost')!.textContent, 'Low');
  await key(r.host.querySelector('.effort-pop')!, 'ArrowRight');
  await pointer(track, 'pointerdown', 260);
  assert.deepEqual(off.log, [['Ultra'], ['Ultra']]);
  await r.unmount();

  // on: it has the thumb with its name, every level is inside the fill, and the level it was on is a pick again
  const on = panel({ effort: 'high' });
  on.props.after = zone(on.log, 'Ultracode', { on: true });
  const u = await render(h(EffortPanel, on.props));
  const last = u.host.querySelector('.effort-zone.end.on')!;
  assert.equal(last.querySelector('.effort-thumb')!.textContent, 'Ultracode');
  assert.equal(last.querySelector('.effort-dot'), null);
  assert.equal(u.host.querySelector('.effort-levels .effort-thumb'), null);
  assert.ok(u.host.querySelector('.effort-fill.through'));
  assert.equal(u.host.querySelectorAll('.effort-dot.in').length, 3);
  assert.equal(slider(u.host).getAttribute('aria-valuenow'), '3');
  assert.equal(slider(u.host).getAttribute('aria-valuetext'), 'Ultracode');
  const pop = u.host.querySelector('.effort-pop')!;
  await key(pop, 'ArrowRight');
  await pointer(measure(u.host), 'pointerdown', 260);
  // in effect, it is named by its thumb only
  await pointer(slider(u.host), 'pointermove', 260, 0);
  assert.equal(u.host.querySelector('.effort-ghost'), null);
  await pointer(slider(u.host), 'pointerdown', 214);
  await key(pop, 'ArrowLeft');
  assert.deepEqual(on.log, [
    ['effort', 'high'],
    ['effort', 'high'],
  ]);
  await u.unmount();

  // it can't be picked now: greyed out with the reason, skipped by the arrows and deaf to the pointer, still named under it
  const blocked = panel({ effort: 'high' });
  blocked.props.after = zone(blocked.log, 'Ultracode', { disabled: 'This model can’t run ultracode' });
  const b = await render(h(EffortPanel, blocked.props));
  const greyed = b.host.querySelector('.effort-zone.end.disabled')!;
  assert.equal(greyed.getAttribute('title'), 'This model can’t run ultracode');
  assert.equal(slider(b.host).getAttribute('aria-valuemax'), '2');
  await key(b.host.querySelector('.effort-pop')!, 'ArrowRight');
  await pointer(measure(b.host), 'pointerdown', 260);
  assert.deepEqual(blocked.log, []);
  await pointer(slider(b.host), 'pointermove', 260, 0);
  assert.equal(greyed.querySelector('.effort-ghost')!.textContent, 'Ultracode');
  await b.unmount();
});

test('a harness’s own level names; the fast slot and its twin; one level; no levels', async () => {
  const named = panel({ efforts: ['quick', 'deep'], effort: 'deep', labelOf: (e: string) => `Level ${e}` });
  const r = await render(h(EffortPanel, named.props));
  assert.equal(r.host.querySelector('.effort-thumb')!.textContent, 'Level deep');
  assert.equal(slider(r.host).getAttribute('aria-valuetext'), 'Level deep');
  // no fast button: the model line has the whole head
  assert.equal(r.host.querySelectorAll('.effort-icon-btn').length, 0);
  await pointer(measure(r.host), 'pointermove', 14, 0);
  assert.equal(r.host.querySelector('.effort-ghost')!.textContent, 'Level quick');
  await r.unmount();
  // a fast button: an empty twin on the other side keeps the model line centred
  const fast = panel({ lead: h('button', { 'aria-label': 'Toggle fast mode' }) });
  const n = await render(h(EffortPanel, fast.props));
  assert.ok(n.host.querySelector('button[aria-label="Toggle fast mode"]'));
  assert.equal(n.host.querySelectorAll('.effort-icon-btn[aria-hidden]').length, 1);
  await n.unmount();
  const flat = panel({ efforts: [], effort: null });
  const f = await render(h(EffortPanel, flat.props));
  // no levels: no bar, no note; only the one-line head, and the arrows have nothing to move
  assert.equal(f.host.querySelector('[role=slider]'), null);
  assert.equal(f.host.querySelector('.hp-no-effort'), null);
  assert.ok(f.host.querySelector('.effort-title > .effort-model-text'));
  await key(f.host.querySelector('.effort-pop')!, 'ArrowRight');
  assert.deepEqual(flat.log, []);
  await f.unmount();
  // a caller's own note (Auto's) still shows; the model's full name is the line's tooltip
  const note = await render(
    h(
      EffortPanel,
      panel({
        efforts: [],
        effort: null,
        noEffort: 'Auto picks',
        modelTitle: 'Full name',
      }).props,
    ),
  );
  assert.equal(note.host.querySelector('.hp-no-effort')!.textContent, 'Auto picks');
  assert.equal(note.host.querySelector('.effort-model-text')!.getAttribute('title'), 'Full name');
  await note.unmount();
  // one level: the bar still names it, and the pointer anywhere on it finds that level
  const single = panel({ efforts: ['high'], effort: null });
  const one = await render(h(EffortPanel, single.props));
  assert.equal(one.host.querySelectorAll('.effort-dot').length, 1);
  await pointer(measure(one.host), 'pointerdown', 200);
  assert.deepEqual(single.log, [['effort', 'high']]);
  await one.unmount();
  const chosen = await render(h(EffortPanel, panel({ efforts: ['high'], effort: 'high' }).props));
  assert.equal(chosen.host.querySelector('.effort-thumb')!.textContent, 'High');
  await chosen.unmount();
});

test('the More row names what is behind it', async () => {
  let opened = 0;
  const r = await render(h(MoreRow, { desc: 'High · Fast', onClick: () => opened++ }));
  const row = r.host.querySelector('.hp-more-row')!;
  assert.match(row.textContent!, /More/);
  assert.match(row.textContent!, /High · Fast/);
  await click(row as HTMLElement);
  assert.equal(opened, 1);
  await r.unmount();
});

test('a title row that opens a list is its menu button: it says whether the list is open and hands its element over', async () => {
  // only going back (MoMo): a plain button
  const plain = await render(h(EffortPanel, panel().props));
  const back = plain.host.querySelector('.effort-title')!;
  assert.equal(back.getAttribute('aria-haspopup'), null);
  assert.equal(back.getAttribute('aria-expanded'), null);
  assert.equal(back.className, 'effort-title');
  await plain.unmount();
  // opening the harness list (the composer's picker)
  let el: HTMLButtonElement | null = null;
  const closed = panel({
    titleRef: (x: HTMLButtonElement | null) => {
      el = x;
    },
    titleExpanded: false,
  });
  const r = await render(h(EffortPanel, closed.props));
  const title = r.host.querySelector('.effort-title')!;
  assert.equal(el, title);
  assert.equal(title.getAttribute('aria-haspopup'), 'menu');
  assert.equal(title.getAttribute('aria-expanded'), 'false');
  await r.unmount();
  const open = await render(h(EffortPanel, panel({ titleExpanded: true }).props));
  const t = open.host.querySelector('.effort-title')!;
  assert.equal(t.getAttribute('aria-expanded'), 'true');
  assert.equal(t.className, 'effort-title open');
  await open.unmount();
});

test('Auto: the head names what Auto runs on and the note what it picks, never "Auto" again; no lead, bar or account', async () => {
  const log: unknown[][] = [];
  const { props } = panel({
    auto: true,
    efforts: [],
    effort: null,
    model: h('span', null, 'Claude Code'),
    modelTitle: 'Claude Code · Opus 5 (full)',
    noEffort: 'Auto picks the model and effort for each message',
    before: zone(log, 'Default'),
    after: zone(log, 'Ultra'),
    lead: h('button', { className: 'lead-btn' }, 'fast'),
  });
  const r = await render(h(EffortPanel, props, h('p', null, 'account row')));
  await flush();
  assert.equal(r.host.querySelector('.effort-name'), null);
  assert.equal(r.host.querySelector('.effort-model-text')!.textContent, 'Claude Code');
  // the model's full name is no tooltip of a head that names no model
  assert.equal(r.host.querySelector('.effort-model-text')!.getAttribute('title'), null);
  assert.equal(r.host.querySelector('.hp-no-effort')!.textContent, 'Auto picks the model and effort for each message');
  assert.doesNotMatch(r.host.querySelector('.effort-title')!.textContent!, /Auto/);
  assert.ok(r.host.querySelector('.effort-head')!.classList.contains('auto'));
  assert.equal(r.host.querySelector('.lead-btn'), null);
  assert.equal(r.host.querySelectorAll('.effort-icon-btn').length, 0);
  assert.equal(r.host.querySelector('[role=slider]'), null);
  assert.equal(r.host.textContent!.includes('account row'), false);
  // arrows in Auto mode never pick hidden zones or levels
  await key(r.host.querySelector('.effort-pop')!, 'ArrowRight');
  await key(r.host.querySelector('.effort-pop')!, 'Home');
  assert.deepEqual(log, []);
  await r.unmount();
});

test('slider keyboard & pointer edge cases: tabIndex, Home/End/Up/Down, child radios, disabled before zone, narrow width, capture on track', async () => {
  const { props, log } = panel({ effort: 'medium' });
  const r = await render(
    h(
      EffortPanel,
      props,
      h('div', { role: 'radiogroup' }, h('button', { role: 'radio', type: 'button', className: 'tier-radio' }, 'Fast')),
    ),
  );
  const track = measure(r.host);
  assert.equal(track.getAttribute('tabindex'), '0');
  // pointer capture targets the track itself (never a transient fill child)
  let capturedOn: Element | null = null;
  track.setPointerCapture = () => {
    capturedOn = track;
  };
  await pointer(track, 'pointerdown', 14);
  assert.equal(capturedOn, track);
  assert.deepEqual(log, [['effort', 'low']]);
  log.length = 0;

  // ArrowUp, ArrowDown, Home, End
  await key(track, 'ArrowUp');
  await key(track, 'ArrowDown');
  await key(track, 'Home');
  await key(track, 'End');
  assert.deepEqual(log, [
    ['effort', 'high'],
    ['effort', 'low'],
    ['effort', 'low'],
    ['effort', 'high'],
  ]);
  log.length = 0;

  // arrow keys inside a child speed-tier radio do not move the effort bar
  await key(r.host.querySelector('.tier-radio')!, 'ArrowRight');
  await key(r.host.querySelector('.tier-radio')!, 'Home');
  assert.deepEqual(log, []);

  // hover ghost disappears when the panel closes
  await pointer(track, 'pointermove', 214, 0);
  assert.equal(r.host.querySelector('.effort-ghost')!.textContent, 'High');
  await r.rerender(h(EffortPanel, { ...props, open: false }));
  assert.equal(r.host.querySelector('.effort-ghost'), null);

  // narrow track (width <= 28) never yields NaN
  const room = r.host.querySelector('.effort-levels') as HTMLElement;
  room.getBoundingClientRect = () => ({ left: 0, width: 28, top: 0, height: 28, right: 28, bottom: 28, x: 0, y: 0, toJSON: () => null });
  await r.rerender(h(EffortPanel, { ...props, open: true }));
  await pointer(track, 'pointerdown', 14);
  assert.deepEqual(log, [['effort', 'low']]);
  await r.unmount();

  // disabled before zone is skipped by keyboard and ignores clicks
  const d = panel({ effort: 'low' });
  d.props.before = zone(d.log, 'Default', { disabled: 'Unavailable' });
  const rd = await render(h(EffortPanel, d.props));
  const dt = measure(rd.host, 60);
  await key(dt, 'ArrowLeft');
  await pointer(dt, 'pointerdown', 20);
  assert.deepEqual(d.log, []);
  await rd.unmount();

  // disabled zone while already on: step ignores when current is not in stops
  const stuck = panel({ effort: 'low' });
  stuck.props.before = zone(stuck.log, 'Default', { on: true, disabled: 'Unavailable' });
  const rs = await render(h(EffortPanel, stuck.props));
  await key(slider(rs.host), 'ArrowRight');
  assert.deepEqual(stuck.log, []);
  await rs.unmount();
});
