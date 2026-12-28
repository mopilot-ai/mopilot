// Where a Settings search hit lands on a page as the DOM has it (src/lib/settingsLanding.ts, settingsFocus.ts): folds around it open, and
// named parts and group headings are found. That every word finds something is tests/settingsLanding.invariant.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { focusSettingRow, FOUND_CLASS } from '../src/lib/settingsFocus.ts';
import { landingFor, tabOfWord } from '../src/lib/settingsLanding.ts';

/** A page as the DOM has it, and the search for `targets` on it, run to its end. */
function land(html: string, targets: string[]) {
  const page = document.createElement('div');
  page.innerHTML = html;
  const seen: Element[] = [];
  for (const el of page.querySelectorAll<HTMLElement>('*')) el.scrollIntoView = () => void seen.push(el);
  const env = { frame: () => 0, cancelFrame() {}, later: () => 0, cancelLater() {} };
  focusSettingRow(page, targets, env);
  return { page, seen, found: page.querySelector(`.${FOUND_CLASS}`) };
}

test('a hit inside closed folds opens every fold around it, and no other', () => {
  const { page, found } = land(
    `<details id="other"></details><details id="outer"><details id="inner">
       <div class="settings-row"><div class="settings-row-title">Pay with</div></div></details></details>`,
    ['Pay with'],
  );
  assert.equal(found?.textContent, 'Pay with');
  assert.deepEqual(
    [...page.querySelectorAll('details')].map((d) => [d.id, d.hasAttribute('open')]),
    [
      ['other', false],
      ['outer', true],
      ['inner', true],
    ],
  );
});

test('a part is found by the name it carries, the first of several, and a fold that is the part opens', () => {
  const { found, seen } = land(
    '<details data-setting="resets resets-codex" id="codex"></details><details data-setting="resets resets-claude" id="claude"></details>',
    ['part:resets-claude', 'part:resets'],
  );
  assert.equal(found?.id, 'claude');
  assert.ok(found?.hasAttribute('open'));
  assert.deepEqual(seen, [found]);
  assert.equal(land('<details data-setting="resets"></details>', ['part:resets']).found?.getAttribute('data-setting'), 'resets');
  assert.equal(land('<div data-setting="resets"></div>', ['part:accounts']).found, null);
});

test('a group is shown by its heading, wherever the heading stands, and one without a heading whole', () => {
  const title = '<h2 class="settings-group-title">Hooks</h2>';
  for (const [html, at] of [
    [`<section class="settings-group"><div class="settings-group-head">${title}</div></section>`, 'settings-group-head'],
    [`<div class="ps"><div class="ps-head">${title}</div></div>`, 'ps-head'],
    [`<section class="settings-group"><div class="machines-head"><div>${title}</div></div></section>`, 'machines-head'],
    [`<section class="settings-group">${title}</section>`, 'settings-group'],
  ])
    assert.ok(land(html, ['Hooks']).found?.classList.contains(at), at);
});

test('a page with nothing but a notice in place of its settings: the hit lands on the notice, once a row had its time to come', () => {
  const page = document.createElement('div');
  page.innerHTML = '<div role="status" data-setting="instead">Needs Codex</div>';
  const notice = page.firstElementChild as HTMLElement;
  notice.scrollIntoView = () => {};
  const frames: (() => void)[] = [];
  const laters: (() => void)[] = [];
  focusSettingRow(page, ['Web search'], {
    frame: (run) => frames.push(run),
    cancelFrame() {},
    later: (run) => laters.push(run),
    cancelLater() {},
  });
  frames.shift()!();
  assert.equal(page.querySelector(`.${FOUND_CLASS}`), null, 'a row may still come');
  laters[0]();
  frames.shift()!();
  assert.equal(page.querySelector(`.${FOUND_CLASS}`), notice);
});

test('two words that a language writes the same: the hit tries the one that is a title first, then what either is listed for', () => {
  // "New chats start with" and "New chats use", the title of a row, are both 新对话使用 in Chinese
  const word = 'New chats start with';
  assert.deepEqual(landingFor('general', word), ['Start new chats with']);
  assert.deepEqual(landingFor('general', word, { general: [word, 'Language', word] }), [word, 'Start new chats with']);
  assert.deepEqual(landingFor('nowhere', word), [word], 'a page with no list of its own');
});

test('a word lands in the tab its setting is on', () => {
  assert.equal(tabOfWord('codex', 'MCP servers'), 'extensions:mcps');
  assert.equal(tabOfWord('claude', 'Bedrock'), 'advanced');
  assert.equal(tabOfWord('codex', 'Web search'), undefined, 'a word of the first tab names none');
  assert.equal(tabOfWord('codex', null), undefined, 'a page found by its name');
});
