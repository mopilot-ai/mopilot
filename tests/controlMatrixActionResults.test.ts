// CM-X50 / CM-X51: what an action tells the model about the page. After a wait, a hover and a scroll into view it answers with the page change, as
// the other actions do (and nothing with the page-diff switch off); a click on a ref whose control stays covered, disabled or hidden is not made,
// says which, and does not claim success, while a click at a point still clicks where it is told.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { world, texts, endsWithState, code, ToolError } from './support/browser-host-tools/fixture.ts';

const require = createRequire(import.meta.url);
const { PageSnapshots } = require('../electron/capabilities/browser/pageDiff.cjs');
const { LANDING } = require('../electron/capabilities/browser/clickLanding.cjs');

// a control that stays covered is refused after one look here; the two tests about the moment it gets say how long
Object.assign(LANDING, { waitMs: 0, lookMs: 1 });

const PAGE = ['- button "Add to cart" [ref_42]', '- link "Help" [ref_43]'];
/** The tools with page diffs, over a page the test changes (`w.page`). */
function diffWorld(o: Record<string, any> = {}) {
  const w: any = world({ snapshots: new PageSnapshots(), ...o });
  w.page = PAGE;
  w.tabs.impl.readPage = async () => ({ lines: w.page, truncated: false });
  return w;
}
const viewOf = (out: any[]) => out[out.length - 2].text;
const CHANGED = ['- button "Add to cart" [pressed] [ref_42]', '- link "Help" [ref_43]'];

test('CM-X50: a wait, a hover and a scroll into view answer with what changed on the page, as other actions do', async () => {
  const w = diffWorld();
  await w.call('browser_read_page', {});
  const actions: Array<[string, any]> = [
    ['wait', { action: 'wait', duration: 0 }],
    ['wait for text', { action: 'wait', until_text: 'x', duration: 0 }],
    ['hover', { action: 'hover', coordinate: [1, 1] }],
    ['scroll_to', { action: 'scroll_to', ref: 'ref_42' }],
  ];
  for (const [name, args] of actions) {
    // what the page did meanwhile shows in the answer, and the next action compares with it
    w.page = CHANGED;
    const out = await w.call('browser_computer', args);
    assert.equal(viewOf(out), '<page_diff>\n~ button "Add to cart" [pressed] [ref_42]\n</page_diff>', name);
    endsWithState(out);
    assert.match(viewOf(await w.call('browser_computer', args)), /^<page_diff>No visible change/, `${name}: the change is told once`);
    w.page = PAGE;
    await w.call('browser_read_page', {});
  }
});

test('CM-X50: with the page-diff switch off, a wait, a hover and a scroll into view answer as before; a refused one has no view', async () => {
  const off = diffWorld({ snapshots: null });
  for (const args of [
    { action: 'wait', duration: 0 },
    { action: 'hover', coordinate: [1, 1] },
    { action: 'scroll_to', ref: 'ref_42' },
  ])
    assert.doesNotMatch(texts(await off.call('browser_computer', args)).join('\n'), /<page_(?:diff|tree)>/);
  const w = diffWorld();
  await w.call('browser_read_page', {});
  w.tabs.impl.ready = async () => {
    throw new (require('../electron/capabilities/contract/registry.cjs').ToolError)('The user took over t1.', 'taken_over');
  };
  await assert.rejects(w.call('browser_computer', { action: 'wait', until_text: 'x', duration: 1 }), code('taken_over'));
});

test('CM-X51: a click on a ref whose control stays covered is not made, and names what is in front with the point to click it', async () => {
  const w = diffWorld();
  w.tabs.impl.point = async (_tab: any, _st: any, target: any, o: any) =>
    target.ref
      ? { x: 10.4, y: 20.6, name: 'Add to cart', ...(o?.hit ? { cover: 'dialog "Cookies"', bar: 'covered' } : {}) }
      : { x: target.coordinate[0], y: target.coordinate[1] };
  await assert.rejects(
    w.call('browser_computer', { action: 'left_click', ref: 'ref_42' }),
    code(
      'not_clickable',
      /^Not clicked: dialog "Cookies" is in front of ref_42 "Add to cart"\. Close or move it, or click \(10, 21\) to click what is in front\.$/,
    ),
  );
  assert.deepEqual(w.tabs.called('click'), [], 'nothing was clicked');
  assert.deepEqual(w.st.asks, [], 'nobody was asked about a click that does not happen');
  // the point it names is the way to click what is in front, on purpose
  const out = await w.call('browser_computer', { action: 'left_click', coordinate: [10, 21] });
  assert.match(texts(out)[0], /^left click at \(10, 21\)\./);
  assert.equal(w.tabs.called('click').length, 1);
  // the ref was asked to be hit-tested
  assert.deepEqual(w.tabs.called('point')[0][3], { hit: true });
});

test('CM-X51: a click on a control that stays disabled or hidden is not made and says so; one with only its container under the point is clicked', async () => {
  const w = diffWorld();
  let hit: any = { bar: 'disabled' };
  w.tabs.impl.point = async () => ({ x: 10, y: 20, name: 'Pay', ...hit });
  for (const action of ['left_click', 'double_click', 'right_click'])
    await assert.rejects(
      w.call('browser_computer', { action, ref: 'ref_9' }),
      code('not_clickable', /^Not clicked: ref_9 "Pay" is disabled\.$/),
    );
  hit = { bar: 'hidden' };
  const click = () => w.call('browser_computer', { action: 'left_click', ref: 'ref_9' });
  await assert.rejects(click(), code('not_clickable', /^Not clicked: ref_9 "Pay" is not shown on the page now\.$/));
  assert.deepEqual(w.tabs.called('click'), []);
  hit = { cover: 'group "Card"', bar: null };
  assert.match(texts(await click())[0], /^left click at \(10, 20\) on ref_9 "Pay"\./);
  assert.equal(w.tabs.called('click').length, 1);
  // a ref without a name reads without one
  w.tabs.impl.point = async () => ({ x: 3, y: 4, cover: 'banner', bar: 'covered' });
  await assert.rejects(click(), code('not_clickable', /^Not clicked: banner is in front of ref_9\. /));
});

test('CM-X51: a control gets a moment: behind a dialog that fades out, or enabled right after, it is clicked in the same call', async () => {
  LANDING.waitMs = 5000;
  try {
    for (const bar of ['covered', 'disabled', 'hidden']) {
      const w = diffWorld();
      const looks: any[] = [bar, bar, null];
      w.tabs.impl.point = async () => ({ x: 10, y: 20, name: 'Next', cover: 'dialog', bar: looks.shift() });
      const out = await w.call('browser_computer', { action: 'left_click', ref: 'ref_3' });
      assert.match(texts(out)[0], /^left click at \(10, 20\) on ref_3 "Next"\./, bar);
      assert.deepEqual([w.tabs.called('point').length, w.tabs.called('click').length], [3, 1], bar);
    }
  } finally {
    LANDING.waitMs = 0;
  }
});

test('CM-X51: that moment ends at once when the user takes the tab over or stops the turn', async () => {
  LANDING.waitMs = 5000;
  try {
    const taken = diffWorld();
    let looks = 0;
    taken.tabs.impl.point = async () => (looks++, { x: 10, y: 20, name: 'Next', cover: 'dialog', bar: 'covered' });
    taken.tabs.impl.ready = async () => {
      if (looks) throw new ToolError('The user took over t1.', 'taken_over');
      return { w: 800, h: 600 };
    };
    const click = (w: any, ctx = w.ctx) => w.call('browser_computer', { action: 'left_click', ref: 'ref_3' }, ctx);
    await assert.rejects(click(taken), code('taken_over'));
    const stopped = diffWorld();
    const stop = new AbortController();
    stopped.tabs.impl.point = async () => (stop.abort(), { x: 10, y: 20, name: 'Next', cover: 'dialog', bar: 'covered' });
    await assert.rejects(click(stopped, { ...stopped.ctx, signal: stop.signal }), code('stopped', /before the click/));
    assert.deepEqual([looks, stopped.tabs.called('point').length], [1, 1]);
    assert.deepEqual([...taken.tabs.called('click'), ...stopped.tabs.called('click')], []);
  } finally {
    LANDING.waitMs = 0;
  }
});

test('CM-X51: a covered control in a batch fails that step, says why, and the later steps do not run', async () => {
  const w = diffWorld();
  w.tabs.impl.point = async () => ({ x: 10, y: 20, name: 'Add', cover: 'dialog "Cookies"', bar: 'covered' });
  await assert.rejects(
    w.call('browser_batch', {
      actions: [
        { name: 'computer', input: { action: 'left_click', ref: 'ref_42' } },
        { name: 'computer', input: { action: 'key', text: 'Enter' } },
      ],
    }),
    code(
      'batch_failed',
      /1\. browser_computer failed: Not clicked: dialog "Cookies" is in front of ref_42 "Add"[\s\S]*Not executed: the 1 later action\./,
    ),
  );
  assert.deepEqual(w.tabs.called('keys'), []);
});

test('CM-X51: a control the user approved on a card is checked again where it is now: an offer that covered it meanwhile stops the click', async () => {
  const w = world();
  const seen: any[] = [
    { x: 10, y: 20, name: 'Delete', bar: null },
    { x: 10, y: 220, name: 'Delete', cover: 'dialog "Offer"', bar: 'covered' },
  ];
  w.tabs.impl.point = async () => seen.shift();
  // the click asks (a sensitive action): the page shows an offer over the control while the card is open
  w.grants.act = async () => true;
  await assert.rejects(
    w.call('browser_computer', { action: 'left_click', ref: 'ref_1' }),
    code('not_clickable', /^Not clicked: dialog "Offer" is in front of ref_1 "Delete"\./),
  );
  assert.deepEqual(w.tabs.called('click'), []);
});
