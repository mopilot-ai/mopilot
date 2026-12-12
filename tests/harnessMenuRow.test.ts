// A harness's row in the profile menu (src/components/accounts/menuRow.tsx): the figure beside the name with its window's
// name quieter, the meter and reset date under the account line, and the warning tone when little or nothing is left.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const { HarnessRowHead, HarnessRowBody } = await import('../src/components/accounts/menuRow.tsx');

const head = (figure: string | null, meter: any = null) =>
  renderToStaticMarkup(createElement(HarnessRowHead, { name: 'Claude Code', figure, meter }));
const body = (meter: any) => renderToStaticMarkup(createElement(HarnessRowBody, { line: 'a@x.com · Max', meter }));

test('the head: the name alone, a figure with its window quieter, a figure without one whole', () => {
  assert.equal(head(null), '<span class="pmh-head"><span class="pmh-name">Claude Code</span></span>');
  assert.match(
    head('20% left (weekly)', { left: 20, reset: null }),
    /<span class="pmh-figure">20% left<span class="pmh-window"> \(weekly\)<\/span><\/span>/,
  );
  assert.match(head('$12.34 left'), /<span class="pmh-figure">\$12.34 left<\/span>/);
});

test('little or nothing left reads as a warning in the figure and its meter', () => {
  const low = { left: 5, reset: 'Resets 3:40 PM' };
  assert.match(head('5% left (5h)', low), /pmh-figure warn/);
  assert.match(body(low), /pmh-meter warn/);
  assert.match(body({ left: 0, reset: null }), /pmh-meter warn/);
  assert.doesNotMatch(body({ left: 15, reset: null }), /warn/);
});

test('the body: the account line, then the bar and reset date that are known', () => {
  assert.equal(body(null), '<span class="pmh-body">a@x.com · Max</span>');
  const both = body({ left: 62, reset: 'Resets Thu 9:00 AM' });
  assert.match(both, /<span class="pmh-bar" aria-hidden="true"><span style="width:62%"><\/span><\/span>/);
  assert.match(both, /<span class="pmh-reset">Resets Thu 9:00 AM<\/span>/);
  // a reset with nothing known left draws no bar; a figure with no date draws no date
  assert.doesNotMatch(body({ left: null, reset: 'Resets Dec 31' }), /pmh-bar/);
  assert.doesNotMatch(body({ left: 40, reset: null }), /pmh-reset/);
});
