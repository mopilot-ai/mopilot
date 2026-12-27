// The page agent's hasText (what browser_computer's until_text looks for) and what a hit-tested locate says keeps a click on a ref from landing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doc, define, box, load, frameDoc, run } from './support/page-agent/fixture.ts';

const has = (text: string) => run('hasText', { text });
/** The ref of the one control `name` finds. */
const refOf = (name: string) => /\[(ref_\d+)\]/.exec((run('find', { query: name }).lines as string[])[0])![1];

test('hasText: finds visible text ignoring case and spacing, and never hidden text or an input value', () => {
  const $ = load('<p>Order   <b>placed</b></p><input id=card value="4242 4242"><div id=gone>Secret note</div>');
  // happy-dom has no layout: innerText is the text content here, a hidden element's is empty, as a browser's is
  define($('gone'), 'innerText', { get: () => '' });
  define(doc.body, 'innerText', { get: () => 'Order   placed\n' });
  assert.deepEqual(has('order PLACED'), { found: true, frames: [] });
  assert.equal(has('Secret note').found, false);
  assert.equal(has('4242').found, false);
  assert.equal(has('  ').found, true, 'blank text is matched by anything: the host refuses it before asking');
});

test('hasText: reads same-origin frames, skips a frame nobody sees, and hands cross-origin frames to the host', () => {
  const $ = load(
    '<p>Top</p><iframe id=same></iframe><iframe id=hidden></iframe><iframe id=cross title="Pay"></iframe><iframe id=early></iframe>',
  );
  define(doc.body, 'innerText', { get: () => 'Top' });
  // a frame whose document has no body yet: it is loading
  frameDoc($('early'), '').body.remove();
  $('early').getClientRects = () => [{}];
  const inner = frameDoc($('same'), '<p>Inside frame</p>');
  define(inner.body, 'innerText', { get: () => 'Inside frame' });
  const hid = frameDoc($('hidden'), '<p>Never shown</p>');
  define(hid.body, 'innerText', { get: () => 'Never shown' });
  $('same').getClientRects = () => [{}];
  $('hidden').getClientRects = () => [];
  $('cross').getClientRects = () => [{}];
  define($('cross'), 'contentDocument', {
    get: () => {
      throw Object.assign(new Error('blocked'), { name: 'SecurityError' });
    },
  });
  assert.equal(has('inside frame').found, true);
  assert.equal(has('never shown').found, false);
  const miss = has('in the pay frame');
  assert.equal(miss.found, false);
  assert.equal(miss.frames.length, 1, 'the cross-origin frame is listed for the host to ask in its own process');
  assert.match(miss.frames[0], /^ref_\d+$/);
  // found on the page: the frames are not asked
  assert.deepEqual(has('Top'), { found: true, frames: [] });
});

test('locate with hit: says what is in front of a control, and what keeps a click on it from landing', () => {
  const $ = load(
    '<button id=go>Go</button><button id=off disabled>Off</button><div id=aria aria-disabled="true"><button id=inner>Inner</button></div><div id=veil>Veil</div>',
  );
  for (const id of ['go', 'off', 'inner']) box($(id), 10, 10, 100, 20);
  const at = (id: string, hit = true) => run('locate', { ref: refOf($(id).textContent), hit });
  doc.elementFromPoint = () => $('go');
  assert.deepEqual([at('go').cover, at('go').bar], [null, null]);
  doc.elementFromPoint = () => $('veil');
  assert.match(at('go').cover, /Veil/);
  assert.equal(at('go').bar, 'covered');
  assert.equal(at('off').bar, 'disabled', 'disabled first: that is what to change');
  assert.equal(at('inner').bar, 'disabled', 'inside an aria-disabled container');
  $('go').getClientRects = () => [];
  assert.equal(at('go').bar, 'hidden');
  // without hit nothing is reported and nothing is hit-tested
  assert.deepEqual(['cover' in at('go', false), 'bar' in at('go', false)], [false, false]);
});

test('locate with hit: a click that lands in the label or on the control’s own container is not kept from it, one on a link in the label is', () => {
  const $ = load(
    `<label id=label><input type=checkbox id=box aria-label="Terms"><span id=mark></span>I accept the <a href="/terms" id=link>terms</a></label>
     <div id=card><input type=radio id=plan aria-label="Pro"><p id=price>$20</p></div><label id=other for=plan><b id=bold>Pro</b></label>`,
  );
  for (const id of ['box', 'plan']) box($(id), 10, 10, 0, 0);
  const at = (name: string, under: string) => {
    doc.elementFromPoint = () => $(under);
    const { cover, bar } = run('locate', { ref: refOf(name), hit: true });
    return [cover === null, bar];
  };
  // the drawn box of a checkbox that has no size of its own, and the label itself, inside it or named by `for`
  assert.deepEqual(at('Terms', 'mark'), [true, null]);
  assert.deepEqual(at('Terms', 'label'), [true, null]);
  assert.deepEqual(at('Pro', 'bold'), [true, null]);
  assert.deepEqual(at('Terms', 'link'), [false, 'covered']);
  assert.deepEqual(at('Pro', 'mark'), [false, 'covered'], 'another control’s label');
  // the card around a hidden radio takes the click, as a person's; what else the card shows is in front
  assert.deepEqual(at('Pro', 'card'), [false, null]);
  assert.deepEqual(at('Pro', 'price'), [false, 'covered']);
});
