// The home while a search is open: the field takes the header's place, and the title, the cards and the new chat capsule make room for what it finds.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, click, createElement, createRoot, flush, inputText } from './support/phone/component-kit';

const at = (name: string) => import(`../mobile/src/${name}`);
const { Home } = await at('screens/Home');
const { AsideInSearch, useSearchableList } = await at('components/ChatSearch');
const stage = globalThis as any;

afterEach(() => {
  delete stage.__phonePlatform;
  delete stage.__scrolledTo;
});

/** A list that says it is there, with a card above it. */
const List = () => {
  const { words, open } = useSearchableList();
  return createElement(
    'div',
    null,
    createElement(AsideInSearch, null, createElement('span', null, 'A card')),
    createElement('i', null, open ? `for ${words.get()}` : 'every chat'),
  );
};

for (const [platform, top] of [
  ['ios', /^-\d+/],
  ['android', /^0$/],
] as const)
  test(`a search has the page to itself, from its top (${platform})`, async () => {
    stage.__phonePlatform = platform;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const home = { drawer: () => 'panel', line: 'No connection', storageFull: true, newSession: () => {} };
    await act(async () => root.render(createElement(Home, home, createElement(List))));
    await flush();
    const labels = () => [...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent);
    const around = [/Chats/, /No connection/, /out of space/, /Start a new chat/];
    for (const words of around) assert.match(host.textContent!, words);
    await click('Search');
    for (const words of around) assert.doesNotMatch(host.textContent!, words);
    assert.deepEqual(labels(), ['Cancel'], 'the way out is the one control beside the field');
    const card = [...host.querySelectorAll('[data-style]')].find((el) => el.textContent === 'A card')!;
    assert.match(card.getAttribute('data-style')!, /"display":"none"/, 'it is out of sight, not taken down');
    assert.match(String(stage.__scrolledTo.at(-1).y), top);
    stage.__scrolledTo.length = 0;
    await inputText('Search chats', 'docs');
    assert.match(String(stage.__scrolledTo.at(-1).y), top, 'every new search is read from its start');
    await click('Cancel');
    for (const words of around) assert.match(host.textContent!, words);
    await click('Search');
    assert.equal(host.querySelector('i')!.textContent, 'for ', 'it opens empty again');
    await act(async () => root.unmount());
    host.remove();
  });
