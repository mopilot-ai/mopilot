// The fixtures the phone's drawing is measured on: a long coding chat, a long reply that streams, and a home of mixed chats, the same rows on every run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeApp } from '../scripts/mobile-dev-host/fakeApp.mjs';
import { createScenarios } from '../scripts/mobile-dev-host/scenarios.mjs';
import { waitFor } from './support/waitFor.ts';

function rig() {
  const slept: number[] = [];
  const app = createFakeApp({
    repo: '/repo',
    log: () => undefined,
    now: () => 9_000_000,
    sleep: async (ms: number) => void slept.push(ms),
    status: async () => '',
  });
  app.bind({ attached: true, onFeedEvent: () => undefined, onSessionPatch: () => undefined });
  const scenarios = createScenarios({ app, now: () => 9_000_000, after: () => undefined, controls: undefined as any });
  const run = (name: string, args?: string[]) => scenarios.run(name, args) as string;
  const chatIn = (message: string) => (app.chats as Map<string, any>).get(/chat (dev-bench-\d+)/.exec(message)![1]);
  return { app, run, chatIn, slept };
}
const texts = (chat: any): string[] => chat.rows.map((row: any) => row.text);

test('real-chat is a long coding chat with everything a reply can hold, and the same one every time', () => {
  const r = rig();
  const said = r.run('real-chat');
  const chat = r.chatIn(said);
  const all = texts(chat).join('\n');
  assert.match(said, /"imgs":4,"codes":4,"tables":2/);
  for (const [what, pattern] of [
    ['a heading', /^## /m],
    ['a list in a list', /^ {2}- /m],
    ['a numbered list', /^1\. /m],
    ['a quote', /^> /m],
    ['code', /^```ts$/m],
    ['a table', /^\|---\|/m],
    ['Chinese', /折扣/],
  ] as const)
    assert.match(all, pattern, what);
  assert.ok(
    chat.rows.some((row: any) => row.images > 0),
    'pictures',
  );
  const again = rig();
  assert.deepEqual(texts(again.chatIn(again.run('real-chat'))), texts(chat));
  const short = rig();
  assert.ok(short.chatIn(short.run('real-chat', ['3'])).rows.length < chat.rows.length / 5, 'its length can be asked for');
});

test('real-stream runs steps, streams two thousand words around them, and ends; it can start late and with nothing above it', async () => {
  const r = rig();
  const said = r.run('real-stream', ['7', '0', '2']);
  const chat = r.chatIn(said);
  assert.ok(Number(/~(\d+) words/.exec(said)![1]) > 1800);
  await r.app.idle();
  assert.equal(r.slept[0], 2000, 'the wait before it starts');
  assert.ok(r.slept.includes(7), 'a word every 7 ms');
  const rows = texts(chat);
  assert.equal(rows.at(-1), 'Done. The tests pass and the diff touches two files.');
  assert.deepEqual(
    [500, 400].map((ms) => r.slept.filter((slept) => slept === ms).length),
    [6, 3],
    'steps before the long reply and after it',
  );
  const usual = rig();
  assert.ok(usual.chatIn(usual.run('real-stream')).rows.length > rows.length, 'by default a chat is already there');
  await usual.app.idle();
});

test('real-home adds chats of every state: pinned, running, waiting, failed and done, with a project or none', async () => {
  const r = rig();
  assert.match(r.run('real-home', ['12']), /^12 chats added/);
  const chats = [...(r.app.chats as Map<string, any>).values()].filter((chat) => chat.id.startsWith('dev-real-'));
  assert.equal(chats.length, 12);
  assert.equal(chats.filter((chat) => chat.pinned).length, 4);
  assert.ok(chats.some((chat) => chat.project) && chats.some((chat) => !chat.project));
  const waiting = async (id: string) => (await r.app.ops.cardsOf(id))[0];
  for (const id of ['dev-real-7', 'dev-real-8']) {
    const card = await waitFor(() => waiting(id), `the card of ${id}`);
    assert.equal(await r.app.ops.answer({ chatId: id, approvalId: card.id, choice: 'approve' }), true);
  }
  await r.app.idle();
  assert.equal((await r.app.ops.items('dev-real-9', 5)).liveTurn?.status, 'failed');
  assert.match(texts((r.app.chats as Map<string, any>).get('dev-real-4')).at(-1)!, /^Working through the change/);
});
