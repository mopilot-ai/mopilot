// The grey bars over private details (src/lib/privacy): what is highlighted, masked and covered, how it follows the page, and that stopping puts everything back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { MASK, maskPrivate } from '../shared/privateDetails.mjs';
import { HIGHLIGHT, startPrivacyMask } from '../src/lib/privacy/engine.ts';
import { registerTerminal } from '../src/lib/privacy/terminals.ts';
import { privateNames } from '../src/session/privateNames.ts';

const highlights = new Map<string, Set<Fixed>>();
class Fixed {
  at: StaticRangeInit;
  constructor(at: StaticRangeInit) {
    this.at = at;
  }
  toString() {
    const range = doc.createRange();
    range.setStart(this.at.startContainer, this.at.startOffset);
    range.setEnd(this.at.endContainer, this.at.endOffset);
    return range.toString();
  }
}
let idle: (() => void)[] = [];
let cancelled = 0;
const define = (name: string, value: unknown) => Object.defineProperty(window, name, { configurable: true, value });
define('Highlight', class extends Set {});
define('CSS', { highlights });
define('StaticRange', Fixed);
define('requestIdleCallback', (fn: () => void) => idle.push(fn));
define('cancelIdleCallback', () => cancelled++);
const doc = window.document as unknown as Document;
const shown = () => [...(highlights.get(HIGHLIGHT) ?? [])].map(String).sort();
/** Runs the slices that wait for idle time: a slow machine leaves some of a small page to them. */
const drain = () => {
  while (idle.length) idle.shift()!();
};
const flush = async () => {
  await new Promise((resolve) => setTimeout(resolve, 5));
  drain();
};
const start = (names: string[]) => {
  const stop = startPrivacyMask(doc, names);
  drain();
  return stop;
};
const html = (s: string) => {
  doc.body.innerHTML = s;
  return doc.body;
};

test('highlights values across spans, never across blocks, and follows the page', async () => {
  html(
    '<div id="a"><span>ann@</span><span>example.com</span></div><p>ann@<br>example.com</p><div>10.0.0<div>.7</div></div>' +
      '<script>x@y.io</script><pre id="s">ask</pre>',
  );
  const before = doc.body.innerHTML;
  const stop = start(['Lee']);
  assert.deepEqual(shown(), ['ann@example.com']);
  assert.equal(doc.body.innerHTML, before, 'the text itself is untouched');
  // a reply streaming into a text node, then a new row, then the row going away
  const text = doc.getElementById('s')!.firstChild!;
  text.nodeValue = 'ask Lee at /Users/lee/x';
  await flush();
  assert.deepEqual(shown(), ['Lee', 'ann@example.com', 'lee']);
  const row = doc.createElement('li');
  row.innerHTML = '<span>+1 415 555 0132</span>';
  doc.body.append(row, doc.createTextNode(' tail'));
  await flush();
  assert.equal(shown().includes('+1 415 555 0132'), true);
  row.remove();
  doc.getElementById('a')!.remove();
  await flush();
  assert.deepEqual(shown(), ['Lee', 'lee']);
  stop();
  assert.equal(highlights.has(HIGHLIGHT), false);
  assert.equal(doc.head.querySelectorAll('style').length, 0);
});

test('masks native titles and covers fields, and puts both back', async () => {
  html(
    '<button title="mail bo@c.io">a</button><button title="plain">b</button>' +
      '<input id="i" value="bo@c.io"><input type="password" value="bo@c.io"><textarea id="t">hi</textarea>',
  );
  const [first, second] = doc.querySelectorAll('button');
  const input = doc.getElementById('i') as HTMLInputElement;
  const area = doc.getElementById('t') as HTMLTextAreaElement;
  const stop = start([]);
  assert.equal(first.getAttribute('title'), `mail ${MASK}`);
  assert.equal(second.getAttribute('title'), 'plain');
  assert.equal(input.hasAttribute('data-mp-private'), true);
  assert.equal(doc.querySelectorAll('[data-mp-private]').length, 1);
  area.value = '10.1.2.3';
  area.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
  assert.equal(area.hasAttribute('data-mp-private'), true);
  input.value = 'x';
  input.dispatchEvent(new window.Event('focusout', { bubbles: true }) as unknown as Event);
  assert.equal(input.hasAttribute('data-mp-private'), false);
  input.setAttribute('value', 'cy@d.io');
  first.setAttribute('title', 'call cy@d.io');
  second.setAttribute('title', 'key 10.9.9.9');
  second.removeAttribute('title');
  await flush();
  assert.equal(first.getAttribute('title'), `call ${MASK}`);
  // a title that turns harmless is left as written
  first.setAttribute('title', 'done');
  await flush();
  const kept = doc.createElement('i');
  kept.title = 'at 10.2.2.2';
  const gone = doc.createElement('b');
  gone.title = 'at 10.3.3.3';
  doc.body.append(kept, gone);
  await flush();
  stop();
  assert.equal(kept.title, 'at 10.2.2.2');
  assert.equal(first.getAttribute('title'), 'done');
  assert.equal(doc.querySelectorAll('[data-mp-private]').length, 0);
});

test("reads a terminal's wrapped rows as one, and each other row alone", () => {
  html(
    '<div id="host"><div class="xterm"><div class="xterm-rows"><div><span>ghp_Ab3dEf6hIj</span></div><div><span>9kLm2nOp5qRs8t</span></div><div>ann@</div><div>b.io</div></div></div></div>' +
      '<div class="xterm-rows"><div>x@y.</div><div>io</div></div>',
  );
  const lines = [false, true, false, false];
  registerTerminal(doc.getElementById('host')!, {
    buffer: { active: { viewportY: 3, getLine: (y: number) => ({ isWrapped: lines[y - 3] }) } },
  } as never);
  const stop = start([]);
  assert.deepEqual(shown(), ['ghp_Ab3dEf6hIj9kLm2nOp5qRs8t']);
  stop();
});

test('a large page is read in slices, one pass over 3,000 rows measured', async () => {
  html('<div>row <span>user@example.com</span> in <code>/Users/ann/app</code></div>'.repeat(3000));
  idle = [];
  const started = performance.now();
  const stop = startPrivacyMask(doc, []);
  assert.equal(idle.length, 1, 'the first slice hands the rest to idle time');
  // a change while a pass is waiting joins it
  doc.body.append(doc.createElement('div'));
  // only the observer's turn: the waiting slice is run below, to be counted
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(idle.length, 1);
  let slices = 1;
  while (idle.length) {
    idle.shift()!();
    slices++;
  }
  console.log(`privacy mask: 3,000 rows in ${Math.round(performance.now() - started)} ms over ${slices} slices`);
  assert.equal(highlights.get(HIGHLIGHT)!.size, 6000);
  stop();
  cancelled = 0;
  startPrivacyMask(doc, [])();
  assert.equal(cancelled, 1, 'stopping drops the waiting slice');
  html('');
});

test("the accounts' names: each address's own part, the computer's user and the MoPilot user", () => {
  const list = (...emails: (string | null)[]) => ({ accounts: emails.map((email) => ({ email })) });
  const state = {
    account: { type: 'chatgpt', email: 'carol@x.io' },
    accounts: list(null, 'dan@x.io'),
    claudeAccounts: list('al@x.io'),
    systemUsername: 'annlee',
  };
  assert.deepEqual(privateNames(state as never, { user: { name: 'Ann Lee', email: 'ann@x.io' } } as never), [
    'Ann Lee',
    'ann',
    'annlee',
    'carol',
    'dan',
  ]);
  const none = { account: null, accounts: list(), claudeAccounts: list(), systemUsername: null };
  assert.deepEqual(privateNames(none as never, {} as never), []);
});

test('an account name at the very start and end of a text is found', () => {
  assert.equal(maskPrivate('annlee', ['annlee']), MASK);
});

test("a name beside another element's words is still hidden, as is a value split across elements", () => {
  html('<button><span>annlee</span><span>Claude Max</span></button><div><span>bo@</span><span>c.io</span><span>Pro</span></div>');
  const stop = start(['annlee']);
  assert.deepEqual(shown(), ['annlee', 'bo@c.ioPro']);
  stop();
});
