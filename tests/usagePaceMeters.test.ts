// The pace mark on every plan meter: a tick where the share of time passed falls, and "Ahead of pace" only when clearly ahead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const { LimitMeters } = await import('../src/components/accounts/meters.tsx');
const { PaceTick, PaceWord, windowPace } = await import('../src/components/accounts/pace.tsx');
const { ComposerPlanLimits } = await import('../src/components/composer/ComposerPlanLimits.tsx');

const NOW = Date.now();
const inSec = (mins: number) => (NOW + mins * 60_000) / 1000;
// half of the 5h window passed
const half = (used: number) => ({
  label: '5h',
  usedPercent: used,
  resetsAt: inSec(150),
});

test('a window ahead of its pace says so and draws the tick; one on pace draws the tick only', () => {
  for (const variant of ['detail', 'rows'] as const) {
    const ahead = renderToStaticMarkup(h(LimitMeters, { windows: [half(80)], variant }));
    assert.match(ahead, /Ahead of pace/);
    assert.match(ahead, /class="pace-tick"/);
    const on = renderToStaticMarkup(h(LimitMeters, { windows: [half(45)], variant }));
    assert.doesNotMatch(on, /Ahead of pace/);
    assert.match(on, /class="pace-tick"/);
  }
});

test('the tick of a bar that shows what is left sits mirrored to one that shows what is used', () => {
  const left = renderToStaticMarkup(h(PaceTick, { pace: { elapsed: 30, ahead: false }, side: 'left' }));
  const used = renderToStaticMarkup(h(PaceTick, { pace: { elapsed: 30, ahead: false }, side: 'used' }));
  assert.match(left, /left:70%/);
  assert.match(used, /left:30%/);
});

test('a window with no known length or reset shows no mark', () => {
  const html = renderToStaticMarkup(
    h(LimitMeters, {
      windows: [
        { label: 'Limit', usedPercent: 90, resetsAt: inSec(60) },
        { label: '5h', usedPercent: 90, resetsAt: null },
      ],
      variant: 'detail',
    }),
  );
  assert.doesNotMatch(html, /pace-tick|Ahead of pace/);
  assert.equal(renderToStaticMarkup(h(PaceTick, { pace: null, side: 'used' })), '');
  assert.equal(renderToStaticMarkup(h(PaceWord, { pace: null })), '');
});

test('a window that started over since its reading has no pace', () => {
  assert.equal(windowPace({ label: '5h', usedPercent: 90, resetsAt: inSec(-10) }), null);
});

test('the composer popover marks the pace of a window too', () => {
  const usage = {
    harness: 'claude',
    label: 'Claude Code',
    windows: [half(80)],
    identity: null,
    note: null,
    local: null,
    at: null,
    login: true,
    ring: true,
  } as never;
  const html = renderToStaticMarkup(h(ComposerPlanLimits, { usage, threadId: null, onDone: () => undefined }));
  assert.match(html, /Ahead of pace/);
  assert.match(html, /pace-tick/);
});
