// The extension's share page (electron/chrome-extension/share.html, src/sharePage.mjs) on its real markup: the tabs its worker sends are picked by click or by keys, one press of the user's shares one, and what went wrong is said there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Window } from 'happy-dom';
import { waitFor } from './support/waitFor.ts';

const { startSharePage, SHARE_LINES, SEARCH_FROM } = await import('../electron/chrome-extension/src/sharePage.mjs');
const HTML = fs.readFileSync(new URL('../electron/chrome-extension/share.html', import.meta.url), 'utf8');
const MAIN = HTML.match(/<main>[\s\S]*<\/main>/)![0];

const tab = (id: number, title: string, site: string, icon = '') => ({ id, title, site, icon });
const TWO = [tab(1, 'Quarterly draft', 'docs.example.org', 'https://docs.example.org/i.png'), tab(2, 'Private mail', 'mail.example.org')];
const many = (n: number) => Array.from({ length: n }, (_, i) => tab(i + 1, `Page ${i + 1}`, 'example.org'));

/** The page with a worker that answers with `reply` (a throw: it is not there); `navigator` says whether the user pressed something. */
async function open(reply: (m: any) => any, navigator: any = { userActivation: { isActive: true } }) {
  const window: any = new Window();
  window.document.body.innerHTML = MAIN;
  const sent: any[] = [];
  const focus: (() => void)[] = [];
  await startSharePage({
    document: window.document,
    navigator,
    chrome: { runtime: { sendMessage: async (m: any) => (sent.push(m), reply(m)) } },
    addEventListener: (type: string, f: () => void) => type === 'focus' && focus.push(f),
  });
  const $ = (id: string) => window.document.getElementById(id);
  const rows = () => [...$('tabs').children] as any[];
  return {
    $,
    sent,
    rows,
    types: () => sent.map((m) => m.type),
    picked: () => rows().findIndex((li) => li.getAttribute('aria-selected') === 'true'),
    /** false when the page took the key */
    key: (key: string, target = $('tabs'), more: object = {}) =>
      target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })) as boolean,
    search: (text: string) => {
      $('search').value = text;
      $('search').dispatchEvent(new window.Event('input'));
    },
    fail: (el: any) => el.dispatchEvent(new window.Event('error')),
    refocus: () => focus.forEach((f) => f()),
  };
}
const state = (tabs: any[], more: object = {}) => ({ title: 'Fix the login', reason: 'I need the draft', tabs, ...more });

test('the page names the chat and why, lists each tab with its site, and shares the one the user clicks, once', async () => {
  let answer: (r: any) => void = () => undefined;
  const p = await open((m) => (m.type === 'shareState' ? state(TWO) : new Promise((resolve) => (answer = resolve))));
  assert.equal(p.$('title').textContent, 'Share a tab with Fix the login');
  assert.deepEqual([p.$('reason').textContent, p.$('reason').hidden], ['“I need the draft”', false]);
  assert.deepEqual(
    p.rows().map((li) => [li.querySelector('.name').textContent, li.querySelector('.site').textContent]),
    [
      ['Quarterly draft', 'docs.example.org'],
      ['Private mail', 'mail.example.org'],
    ],
  );
  // a tab with no icon, or one that does not load, shows its site's letter
  assert.deepEqual(
    p.rows().map((li) => li.querySelector('.letter')?.textContent ?? li.querySelector('img').src),
    ['https://docs.example.org/i.png', 'M'],
  );
  p.fail(p.rows()[0].querySelector('img'));
  assert.equal(p.rows()[0].querySelector('.letter').textContent, 'D');
  assert.deepEqual([p.$('share').disabled, p.$('search').hidden, p.$('empty').hidden, p.$('error').hidden], [true, true, true, true]);
  p.rows()[1].click();
  assert.deepEqual([p.picked(), p.$('tabs').getAttribute('aria-activedescendant'), p.$('share').disabled], [1, 'tab-2', false]);
  p.$('share').click();
  assert.equal(p.$('share').disabled, true);
  // a second press while the first is answered does nothing
  p.key('Enter');
  assert.deepEqual(p.sent.slice(1), [{ type: 'shareAnswer', tabId: 2 }]);
  answer({});
  await waitFor(() => p.sent.length === 2, 'the answer to settle');
  assert.equal(p.$('error').hidden, true);
});

test('keys pick, share and decline; a button keeps its own Enter', async () => {
  const p = await open((m) => (m.type === 'shareState' ? state(many(3)) : {}));
  assert.equal(p.key('a'), true, 'any other key is left alone');
  p.key('Enter');
  assert.deepEqual(p.types(), ['shareState'], 'nothing is picked yet');
  assert.equal(p.key('ArrowUp'), false);
  assert.equal(p.picked(), 2, 'up from none picks the last');
  p.key('ArrowDown');
  assert.equal(p.picked(), 2, 'the list ends there');
  for (const at of [1, 0, 0]) {
    p.key('ArrowUp');
    assert.equal(p.picked(), at);
  }
  assert.equal(p.key('Enter', p.$('decline')), true, 'Enter on a button presses that button');
  assert.equal(p.key('Enter'), false);
  assert.deepEqual(p.sent.slice(1), [{ type: 'shareAnswer', tabId: 1 }]);
  assert.equal(p.key('Escape'), false);
  p.$('decline').click();
  assert.deepEqual(p.types().slice(2), ['shareDecline', 'shareDecline']);
  // down from none picks the first; with nothing listed the arrows pick nothing
  const fresh = await open(() => state(many(2)));
  fresh.key('ArrowDown');
  assert.equal(fresh.picked(), 0);
  const none = await open(() => state([], { reason: undefined, title: undefined }));
  none.key('ArrowDown');
  assert.deepEqual([none.picked(), none.$('empty').hidden, none.$('reason').hidden], [-1, false, true]);
  assert.deepEqual([none.$('empty').textContent, none.$('tabs').hidden], ['No web pages are open.', true], 'no empty box over the line');
  assert.equal(none.$('title').textContent, 'Share a tab with this chat');
});

test('the keys of an input method in the search pick, share and decline nothing', async () => {
  const p = await open(() => state(many(SEARCH_FROM)));
  p.rows()[1].click();
  // Chrome marks them while a word is composed; the Enter that takes the word may come unmarked, with the key code 229 (Safari, some methods)
  for (const more of [{ isComposing: true }, { keyCode: 229 }])
    for (const key of ['ArrowDown', 'Enter', 'Escape']) {
      assert.equal(p.key(key, p.$('search'), more), true, `${key} is left to the input method`);
      assert.deepEqual([p.picked(), p.types()], [1, ['shareState']], key);
    }
});

test('a long list can be searched by title or site, and a pick the search hides is dropped', async () => {
  const p = await open(() => state([...many(SEARCH_FROM), tab(90, 'Bank', 'money.test'), tab(91, 'Untitled', ''), tab(92, '', '')]));
  assert.equal(p.$('search').hidden, false);
  assert.deepEqual(
    p
      .rows()
      .slice(-2)
      .map((li) => li.querySelector('.letter').textContent),
    ['U', '?'],
  );
  p.rows()[0].click();
  p.search('  MONEY ');
  assert.deepEqual([p.rows().length, p.picked(), p.$('share').disabled], [1, -1, true]);
  p.search('page 2');
  assert.deepEqual([p.rows().length, p.$('empty').hidden, p.$('tabs').hidden], [1, true, false]);
  // a search that finds nothing says so, and leaves no empty box
  p.search('nothing like it');
  assert.deepEqual(
    [p.$('empty').hidden, p.$('empty').textContent, p.$('tabs').hidden, p.$('share').disabled],
    [false, 'No tabs match.', true, true],
  );
  p.search('');
  assert.equal(p.rows().length, SEARCH_FROM + 3);
});

test('only a press of the user’s shares a tab; a browser that cannot tell is taken at its word', async () => {
  const scripted = await open(() => state(TWO), { userActivation: { isActive: false } });
  scripted.rows()[0].click();
  scripted.$('share').click();
  assert.deepEqual(scripted.types(), ['shareState']);
  const old = await open((m) => (m.type === 'shareState' ? state(TWO) : {}), undefined);
  old.rows()[0].click();
  old.$('share').click();
  assert.deepEqual(old.types(), ['shareState', 'shareAnswer']);
});

test('a refused pick says why, lists the tabs again and has to be made again', async () => {
  const replies: any = { error: 'That tab moved to another site. Pick again.' };
  let listed = TWO;
  const p = await open((m) => {
    if (m.type === 'shareState') return state(listed);
    if (m.type === 'shareAnswer' && replies.error) return replies;
    throw new Error('no worker');
  });
  p.rows()[0].click();
  listed = [tab(1, 'Accounts', 'bank.example')];
  p.$('share').click();
  await waitFor(() => p.rows().length === 1, 'the new list');
  assert.deepEqual([p.$('error').textContent, p.$('error').hidden, p.picked(), p.$('share').disabled], [replies.error, false, -1, true]);
  p.rows()[0].click();
  assert.equal(p.$('error').hidden, true, 'a new pick clears it');
  // the worker is not there: the page says it could not, and stays
  replies.error = '';
  p.$('share').click();
  await waitFor(() => p.$('error').textContent === SHARE_LINES.failed, 'the failure to show');
  p.$('decline').click();
  await waitFor(() => p.$('error').textContent === 'no worker', 'the reason it gave');
});

test('a list that cannot be read again after a refusal says so', async () => {
  let up = true;
  const p = await open((m) => {
    if (!up) throw new Error('');
    return m.type === 'shareState' ? state(TWO) : ((up = false), { error: 'gone' });
  });
  p.rows()[0].click();
  p.$('share').click();
  await waitFor(() => p.$('error').textContent === SHARE_LINES.failed, 'the failure to show');
});

test('the page’s entry starts it in its own window', async (t) => {
  const window: any = new Window();
  window.document.body.innerHTML = MAIN;
  const g = globalThis as any;
  const saved = { document: g.document, chrome: g.chrome, addEventListener: g.addEventListener };
  t.after(() => Object.assign(g, saved));
  g.document = window.document;
  g.chrome = { runtime: { sendMessage: async () => state(TWO) } };
  g.addEventListener = () => undefined;
  await import('../electron/chrome-extension/share.mjs');
  await waitFor(() => window.document.getElementById('tabs').children.length === 2, 'the list');
});

test('a request that is over leaves nothing to press, and the list follows the tabs when the user comes back', async () => {
  let listed: any = state(TWO);
  const p = await open(() => listed);
  listed = state([...TWO, tab(3, 'New page', 'new.test')]);
  p.refocus();
  await waitFor(() => p.rows().length === 3, 'the tab opened meanwhile');
  for (const over of [{ error: 'This request is over.' }, undefined]) {
    listed = over;
    const page = over ? p : await open(() => undefined);
    page.refocus();
    await waitFor(() => page.$('error').textContent === SHARE_LINES.gone, 'the end to show');
    assert.deepEqual(
      ['share', 'decline', 'search'].map((id) => page.$(id).disabled),
      [true, true, true],
    );
    assert.deepEqual([page.$('tabs').hidden, page.$('empty').hidden], [true, true]);
  }
});
