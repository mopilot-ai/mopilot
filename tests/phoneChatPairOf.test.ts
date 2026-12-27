// The computer a chat is kept under (its rows, its saved history, its draft, the list): the connected one, else the last used, else the one being waited for, else the only one paired, so a chat opened at launch with its computer away finds what was saved for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';
// the path is a variable, so the root typecheck does not take the whole phone app in with this file
const listPath = '../mobile/src/useChatList';
const { chatPairOf, chatListKey, useLastPair } = await import(listPath);

const pair = (pairId: string) => ({ pairId });

test('the connected computer wins, then the last one used, then the one being waited for, then the only one paired, else none', () => {
  const two = [pair('p'), pair('q')];
  assert.equal(chatPairOf({ selectedPair: 'p', pairs: two, reconnect: { pairId: 'q' } }, 'q'), 'p');
  assert.equal(chatPairOf({ selectedPair: null, pairs: two, reconnect: { pairId: 'q' } }, 'p'), 'p');
  // a launch with the computer away: nothing was connected yet, so the one being waited for is where the chat was saved
  assert.equal(chatPairOf({ selectedPair: null, pairs: two, reconnect: { pairId: 'q' } }, null), 'q');
  assert.equal(chatPairOf({ selectedPair: null, pairs: [pair('p')], reconnect: null }, null), 'p');
  assert.equal(chatPairOf({ selectedPair: null, pairs: [pair('p')] }, null), 'p', 'a snapshot without reconnect');
  assert.equal(chatPairOf({ selectedPair: null, pairs: two, reconnect: null }, null), null, 'two computers and none known: no guess');
  assert.equal(chatPairOf({ selectedPair: null, pairs: [], reconnect: null }, null), null);
});

test('the list is kept under the same computer as its chats', () => {
  const state = { user: { id: 'u' }, selectedPair: null, pairs: [pair('p'), pair('q')], reconnect: { pairId: 'q' } };
  assert.equal(chatListKey(state, null), JSON.stringify(['u', 'q']));
  assert.equal(chatListKey({ ...state, user: null }, 'p'), JSON.stringify([undefined, 'p']));
});

test('the last computer is kept while it is away, and dropped once it is removed, so its chats are not shown as another list', async () => {
  let last: string | null = null;
  const Probe = ({ selected, pairs }: { selected: string | null; pairs: { pairId: string }[] }) => {
    last = useLastPair(selected, pairs).current;
    return null;
  };
  const root = createRoot(document.createElement('div'));
  const draw = (selected: string | null, pairs: { pairId: string }[]) =>
    act(async () => root.render(createElement(Probe, { selected, pairs })));
  await draw('p', [pair('p'), pair('q')]);
  await draw(null, [pair('p'), pair('q')]);
  assert.equal(last, 'p', 'away, still paired');
  await draw(null, [pair('q')]);
  assert.equal(last, null, 'removed');
  await act(async () => root.unmount());
});
