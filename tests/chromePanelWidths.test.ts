// The Chrome extension's pages are as wide as their window, never as the longest name, path or address in them: a grid's own column grows to its longest unbroken line, which pushed every chat's ⋯ out of the side panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extensionStylesheets, parseRules } from './helpers/chromePanelCss.ts';

const rules = extensionStylesheets().flatMap(({ file, css }) =>
  parseRules(css).map((r) => ({ file, selector: r.selector, get: (prop: string) => r.decls.findLast((d) => d.prop === prop)?.value })),
);

/** The grids without a column size, and why nothing in them can widen them. */
const NARROW: Record<string, string> = {
  '.steps': "the extension's own words",
  '.row-menu': "the extension's own words",
  '.side-foot': "the extension's own words",
  '.risks': "the extension's own words",
  '.risks li': "the extension's own words",
  '.stop': 'a mark',
  '#tabs .letter': 'one letter',
  '#tabs .text': 'its lines hide what is over',
  '.composer': 'its card has no least width, its banners hide what is over',
  '.text-wrap': 'its children have no least width',
  '.plan-box': 'the plan in it hides what is over',
  '.center': 'its text wraps anywhere',
};

test('every grid is as wide as its page: it sizes its column, wraps anywhere, or is known to hold nothing wide', () => {
  const grids = rules.filter((r) => /^(inline-)?grid$/.test(r.get('display') ?? ''));
  const open = grids.filter((r) => !r.get('grid-template-columns') && r.get('overflow-wrap') !== 'anywhere').map((r) => r.selector);
  assert.deepEqual(
    open.filter((s) => !Object.hasOwn(NARROW, s)),
    [],
    'give these grid-template-columns: minmax(0, 1fr)',
  );
  assert.deepEqual(
    Object.keys(NARROW).filter((s) => !open.includes(s)),
    [],
    'no longer such a grid: take it out of the list',
  );
  for (const list of ['.side-list', '.cards', '.card', '.composer-card'])
    assert.equal(grids.find((r) => r.selector === list)?.get('grid-template-columns'), 'minmax(0, 1fr)', list);
});

test('text from MoPilot, an agent or a web page wraps wherever it must', () => {
  const wraps = new Set(rules.filter((r) => r.get('overflow-wrap') === 'anywhere').flatMap((r) => r.selector.split(/,\s*/)));
  for (const text of [
    '#line',
    '.hint',
    '#side-error',
    '.center p',
    '.card',
    '.you',
    '.reply',
    '.plan',
    '.refusal-text',
    '.usage-banner span',
    '.sites li',
    'blockquote',
  ])
    assert.ok(wraps.has(text), text);
});

test('a card’s choices keep to it: what one means goes under its name, and a menu is never wider than the card', () => {
  const rule = (selector: string) => rules.find((r) => r.selector === selector);
  assert.equal(rule('.card label small')?.get('display'), 'block');
  assert.equal(rule('.card select')?.get('max-width'), '100%');
});
