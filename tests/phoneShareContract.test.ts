// What the share extension and the app trade (mobile/src/share/contract.ts, handoff.ts): items and the chat list are read strictly, and a hand-off belongs to one account.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './support/phone/register.ts';
import { ITEM, itemJson, OTHER } from './support/phone/share-kit.ts';

const { mergeTargets, ownerKey, parseItem, parseTargets, targetsText, MAX_TARGETS } = await import(
  new URL('../mobile/src/share/contract.ts', import.meta.url).href
);
const { clearHandoff, handOff, handoffSent, heldHandoff } = await import(new URL('../mobile/src/share/handoff.ts', import.meta.url).href);

const file = { file: 'f0', name: 'a.png', mime: 'image/png', size: 100 };

test('an item is read whole or not at all', () => {
  assert.deepEqual(parseItem(itemJson(ITEM, { files: [file] }), ITEM)?.files, [file]);
  assert.equal(parseItem(itemJson(ITEM, { pairId: undefined, chatId: undefined }), ITEM)?.chatId, undefined);
  assert.equal(parseItem(itemJson(ITEM, { files: [{ ...file, mime: 'nonsense' }] }), ITEM)?.files[0].mime, 'application/octet-stream');
  const refused: Record<string, unknown>[] = [
    { v: 2 },
    { id: OTHER },
    { at: -1 },
    { owner: '' },
    { text: 1 },
    { text: 'x'.repeat(100_001) },
    { files: 'no' },
    { files: Array.from({ length: 11 }, (_, i) => ({ ...file, file: `f${i % 10}` })) },
    { files: [null] },
    { files: [{ ...file, file: '../x' }] },
    { files: [{ ...file, file: 1 }] },
    { files: [{ ...file, name: 'a/b' }] },
    { files: [{ ...file, name: '' }] },
    { files: [{ ...file, size: 20 * 1024 * 1024 + 1 }] },
    { files: [{ ...file, size: 1.5 }] },
    { files: [{ ...file, size: 0 }] },
    { files: [file, file] },
    { text: '  ', files: [] },
    { chatId: undefined },
    { pairId: undefined },
    { pairId: 'p'.repeat(129) },
  ];
  for (const change of refused) assert.equal(parseItem(itemJson(ITEM, change), ITEM), null, JSON.stringify(change).slice(0, 80));
  for (const raw of ['', '[]', 'null', '{']) assert.equal(parseItem(raw, ITEM), null);
  assert.equal(parseItem(itemJson('short'), 'short'), null);
});

test('the share sheet list keeps the newest chats of paired computers for one account', () => {
  const computers = [
    { pairId: 'pair-1', name: 'Studio' },
    { pairId: 'pair-2', name: 'Mini' },
  ];
  const owner = ownerKey('user-1');
  assert.equal(owner.length, 32);
  assert.notEqual(owner, ownerKey('user-2'));
  let list = mergeTargets(null, { owner, pairId: 'pair-2', chats: [{ id: 'old', title: 'Old', at: 5 }] }, computers);
  list = mergeTargets(
    list,
    {
      owner,
      pairId: 'pair-1',
      chats: [
        { id: 'a', title: ' A ', at: 9.5 },
        { id: 'b', title: '' },
        { id: 'c', title: 3 },
        { id: 'x'.repeat(301), title: 'long' },
        { id: 'd', title: 'D', at: Number.NaN },
      ],
    },
    computers,
  );
  assert.deepEqual(
    list.chats.map((c) => [c.chatId, c.title, c.at]),
    [
      ['a', 'A', 9],
      ['old', 'Old', 5],
      ['d', 'D', 0],
    ],
  );
  assert.deepEqual(parseTargets(targetsText(list)), list);
  // an unpaired computer's chats and another account's list go
  assert.deepEqual(mergeTargets(list, { owner, pairId: 'pair-1', chats: [] }, computers.slice(0, 1)).chats, []);
  assert.deepEqual(mergeTargets(list, { owner: ownerKey('user-2'), pairId: 'pair-1', chats: [] }, computers).chats, []);
  const many = Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, title: `T${i}`, at: i + 1 }));
  const newest = mergeTargets(null, { owner, pairId: 'pair-1', chats: many }, computers).chats;
  assert.equal(newest.length, MAX_TARGETS);
  // a page starts with the chats that wait, however old they are (#6721): the newest are offered, wherever they stand in it
  assert.deepEqual([newest[0].chatId, newest.at(-1)?.chatId], ['c39', 'c20']);
  const cut = mergeTargets(null, { owner, pairId: 'pair-1', chats: [{ id: 'e', title: `${'x'.repeat(119)}😀` }] }, computers);
  assert.equal(cut.chats[0].title, 'x'.repeat(119));
  assert.equal(parseTargets('{'), null);
  assert.equal(parseTargets('{"v":1,"owner":"o","computers":[],"chats":1}'), null);
  assert.deepEqual(
    parseTargets('{"v":1,"owner":"o","computers":[null,{"pairId":"p","name":1}],"chats":[null,{"pairId":"p","chatId":"c","title":"t"}]}'),
    { owner: 'o', computers: [], chats: [{ pairId: 'p', chatId: 'c', title: 't', at: 0 }] },
  );
});

test('a hand-off stays for its account until the chat is started or New chat is left', () => {
  let sent = 0;
  const next = { owner: 'user-1', text: 't', files: [], sent: () => void sent++ };
  handOff(next);
  assert.equal(heldHandoff('user-2'), null);
  assert.equal(heldHandoff('user-1'), null);
  handOff(next);
  assert.equal(heldHandoff('user-1'), next);
  assert.equal(heldHandoff('user-1'), next);
  handoffSent(next);
  handoffSent(next);
  assert.equal(sent, 1);
  handOff(next);
  clearHandoff();
  handoffSent(heldHandoff('user-1'));
  assert.equal(sent, 1);
});
