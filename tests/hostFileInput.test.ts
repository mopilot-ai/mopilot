// The file input a ref stands for (hostFileInput.cjs FILE_INPUT_OF, #5927): sites hide the real input and show a button or label.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Window } from 'happy-dom';

const { FILE_INPUT_OF } = createRequire(import.meta.url)('../electron/capabilities/browser/hostFileInput.cjs');
const resolve = new Function(`return (${FILE_INPUT_OF})`)() as (this: Element, near?: boolean) => Element | null;

function page(html: string) {
  const window = new Window();
  window.document.body.innerHTML = html;
  return (sel: string) => window.document.querySelector(sel)!;
}

test('the input itself, a label for it, and the button beside a hidden input all resolve to it', () => {
  const $ = page(`
    <div class="composer">
      <div class="toolbar"><div role="button" id="media"><span id="icon">+</span></div></div>
      <input id="x" type="file" class="sr-only" aria-hidden="true" tabindex="-1">
    </div>
    <label id="for" for="y">Pick</label><input id="y" type="file" style="display:none">`);
  assert.equal(resolve.call($('#x')), $('#x'));
  assert.equal(resolve.call($('#for')), $('#y'), "a label's control");
  // X's media button: the input is a sibling of the toolbar, two levels up from the icon's span
  assert.equal(resolve.call($('#media'), true), $('#x'));
  assert.equal(resolve.call($('#icon'), true), $('#x'));
  // without `near` (a chooser is open: it takes the files) only the element itself or a label's control counts
  assert.equal(resolve.call($('#media'), false), null);
  assert.equal(resolve.call($('#x'), false), $('#x'));
  assert.equal(resolve.call($('#for'), false), $('#y'));
});

test('no file input near, or two of them (ambiguous), or a text input: null', () => {
  const $ = page(`
    <div><div><div><div><div><button id="far">Upload</button></div></div></div></div><input type="file"></div>
    <section><button id="two">Add</button><input type="file"><input type="file"></section>
    <input id="text" type="text">`);
  assert.equal(resolve.call($('#far'), true), null, 'more than a few levels away');
  assert.equal(resolve.call($('#two'), true), null);
  assert.equal(resolve.call($('#text')), null);
});

test("the upload tools tell the agent a button's ref works and the chooser takes the files", () => {
  const req = createRequire(import.meta.url);
  const { TOOLS } = req('../electron/capabilities/browser/chromeTools.cjs');
  const { SPECS } = req('../electron/capabilities/browser/hostToolSpecs.cjs');
  assert.match(TOOLS.file_upload.description, /or on the button or label that opens one/);
  assert.match(TOOLS.file_upload.description, /give the ref of the button you clicked: the chooser takes the files/);
  assert.doesNotMatch(TOOLS.file_upload.description, /Don't click file inputs/);
  assert.match(
    SPECS.browser_file_upload.description,
    /the button or label that opens one \(ref\), or on the file chooser the page opened \(no ref needed\)/,
  );
});
