// What a chat answers beside itself (its changes, a plan, an agent's page) is seen from a page that shows the chat alone too (src/session/besideChat.ts).
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeNative } from './support/ports/native.ts';
import { installNative } from '../src/lib/native.ts';

const did: unknown[] = [];
let route: Record<string, unknown> = { name: 'thread', id: 'c1' };
mock.module('../src/store/core.ts', {
  namedExports: {
    get: () => ({ route }),
    toast: (text: string) => did.push(text),
    toastFailure: (what: string) => (e: Error) => did.push(`${what}: ${e.message}`),
  },
});
let answer: () => Promise<{ ok: boolean; error?: string }> = async () => ({ ok: true });
installNative(fakeNative({ win: { quickChatOpen: (id: string) => (did.push(`${id} in the app`), answer()) } }));
const { besideChat } = await import('../src/session/besideChat.ts');
const press = async (chat: string | null = 'c1') => {
  did.length = 0;
  besideChat(chat, () => did.push('opened'));
  await new Promise((r) => setImmediate(r));
  return [...did];
};

test('beside a chat or Home it opens there; a page with nothing beside its chat says so', async () => {
  assert.deepEqual(await press(), ['opened']);
  route = { name: 'home' };
  assert.deepEqual(await press(null), ['opened']);
  route = { name: 'bots' };
  assert.deepEqual(await press(), ['This page has no side panel to show it in']);
});

test('Quick Chat opens the chat in the app, and says why when it can’t', async (t) => {
  Object.assign(globalThis, { location: { hash: '#mini' } });
  t.after(() => delete (globalThis as { location?: unknown }).location);
  assert.deepEqual(await press(), ['c1 in the app']);
  answer = async () => ({ ok: false, error: 'This chat is no longer available' });
  assert.deepEqual(await press(), ['c1 in the app', 'This chat is no longer available']);
  answer = async () => ({ ok: false });
  assert.deepEqual(await press(), ['c1 in the app', "Couldn't open the chat"]);
  answer = async () => Promise.reject(new Error('no window'));
  assert.deepEqual(await press(), ['c1 in the app', "Couldn't open the chat: no window"]);
});
