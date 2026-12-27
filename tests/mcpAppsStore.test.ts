// The saved cards: private files per chat, the caps, chats that are not kept, and nothing written after a chat is deleted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { LIMITS } from '../shared/mcpApps.mjs';

const require = createRequire(import.meta.url);
const { CardStore } = require('../electron/mcpApps/store.cjs');

const card = (callId: string, extra: object = {}) => ({
  turnId: 't1',
  callId,
  sig: 's',
  server: 'demo',
  tool: { name: 'show' },
  source: { kind: 'gateway' as const, server: 'demo', fingerprint: 'f' },
  uri: 'ui://demo/x',
  arguments: {},
  result: { content: [] },
  csp: 'x',
  border: true,
  ...extra,
});
const fresh = (o: object = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-apps-'));
  return { dir, store: new CardStore({ dir, ...o }) };
};
const files = (dir: string) => fs.readdirSync(dir, { recursive: true }).map(String).sort();

test('a card and its page are kept in private files and read again by a new run', () => {
  const { dir, store } = fresh();
  assert.deepEqual(store.list('chat'), []);
  assert.equal(store.put('chat', card('a'), '<p>a</p>'), true);
  const again = new CardStore({ dir });
  const [saved] = again.list('chat');
  assert.equal(again.find('chat', 't1', 'a').callId, 'a');
  assert.equal(again.find('chat', 't2', 'a'), null);
  assert.equal(again.page('chat', saved), '<p>a</p>');
  for (const name of files(dir).filter((n) => n.includes('.'))) assert.equal(fs.statSync(path.join(dir, name)).mode & 0o077, 0, name);
  // the same turn and call id replaces it, and the page no card names goes
  store.put('chat', card('a'), '<p>b</p>');
  assert.equal(store.list('chat').length, 1);
  assert.equal(files(dir).filter((n) => n.endsWith('.html')).length, 1);
});

test('a card whose page could not be read has none, and a lost page reads as none', () => {
  const { dir, store } = fresh();
  store.put('chat', card('a'), null);
  assert.equal(store.page('chat', store.list('chat')[0]), null);
  store.put('chat', card('b'), '<p/>');
  const name = files(dir).find((n) => n.endsWith('.html')) as string;
  fs.rmSync(path.join(dir, name));
  assert.equal(store.page('chat', store.find('chat', 't1', 'b')), null);
});

test('too large a page or answer is not kept, and the oldest cards make room', () => {
  const { dir, store } = fresh({ limits: { ...LIMITS, html: 10, result: 100, cardsPerChat: 2, chatBytes: 100_000 } });
  assert.equal(store.put('chat', card('big'), 'x'.repeat(11)), false);
  assert.equal(store.put('chat', card('big', { result: { content: ['x'.repeat(200)] } }), 'x'), false);
  for (const id of ['a', 'b', 'c']) store.put('chat', card(id), id);
  assert.deepEqual(
    store.list('chat').map((c: { callId: string }) => c.callId),
    ['b', 'c'],
  );
  assert.equal(files(dir).filter((n) => n.endsWith('.html')).length, 2);
  const small = fresh({ limits: { ...LIMITS, chatBytes: 1 } }).store;
  small.put('chat', card('a'), 'a');
  small.put('chat', card('b'), 'b');
  assert.deepEqual(
    small.list('chat').map((c: { callId: string }) => c.callId),
    ['b'],
  );
});

test('a chat that is not kept stays in memory, under the same caps', () => {
  const { dir, store } = fresh({ isEphemeral: (id: string) => id === 'side', limits: { ...LIMITS, cardsPerChat: 1 } });
  store.put('side', card('a'), 'A');
  assert.equal(store.page('side', store.list('side')[0]), 'A');
  store.put('side', card('b'), null);
  store.put('side', card('c'), 'C');
  assert.deepEqual(
    store.list('side').map((c: { callId: string }) => c.callId),
    ['c'],
  );
  assert.equal(store.page('side', { ...store.list('side')[0], html: 'gone' }), null);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a deleted chat loses its cards, and a late capture writes nothing', () => {
  const { dir, store } = fresh({ isDeleted: (id: string) => id === 'other' });
  store.put('chat', card('a'), 'A');
  store.forget('chat');
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(store.put('chat', card('b'), 'B'), false);
  assert.equal(store.put('other', card('b'), 'B'), false);
});

test('a page many cards share counts once against the chat’s size', () => {
  const { store } = fresh({ limits: { ...LIMITS, chatBytes: 4_000 } });
  const html = 'x'.repeat(2_000);
  for (const id of ['a', 'b', 'c', 'd']) store.put('chat', card(id), html);
  assert.equal(store.list('chat').length, 4);
  store.put('chat', card('e'), 'y'.repeat(2_000));
  assert.deepEqual(
    store.list('chat').map((c: { callId: string }) => c.callId),
    ['e'],
  );
});
