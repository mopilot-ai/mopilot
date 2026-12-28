// The dev host's permission-chat scenario: the chat's permission menu is the app's own, so a pick waits for the end of the turn (Codex) or for the next message (Claude Code), as on a Mac.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeApp } from '../scripts/mobile-dev-host/fakeApp.mjs';
import { createScenarios } from '../scripts/mobile-dev-host/scenarios.mjs';

function host() {
  const app: any = createFakeApp({ repo: '/repo', now: () => 9_000_000, sleep: async () => undefined, status: async () => '' });
  app.bind({ attached: true, onFeedEvent: () => undefined, onSessionPatch: () => undefined });
  const ops = { ...app.ops };
  const scenarios = createScenarios({ app, now: () => 9_000_000, after: () => undefined });
  const run = (...args: string[]) => scenarios.run('permission-chat', args) as string;
  const permission = async (chatId: string) => {
    const { value, next, rows } = (await ops.options({ chatId })).permission;
    return { value, ...(next && { next }), rows: rows.length };
  };
  return { app, ops, run, permission, chat: (said: string) => /^chat (\S+):/.exec(said)![1]! };
}
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('a pick made while the turn runs waits for its end, and taken back it waits no more', async () => {
  const h = host();
  const id = h.chat(h.run());
  await settled();
  assert.deepEqual(await h.permission(id), { value: 'auto-review', rows: 4 });
  await h.ops.permit({ chatId: id, value: 'read-only' });
  assert.deepEqual(await h.permission(id), { value: 'auto-review', next: 'read-only', rows: 4 });
  await h.ops.permit({ chatId: id, value: 'auto-review' });
  assert.deepEqual(await h.permission(id), { value: 'auto-review', rows: 4 });
  await h.ops.permit({ chatId: id, value: 'read-only' });
  assert.equal(h.run('end'), 'the turn ends');
  await settled();
  assert.deepEqual(await h.permission(id), { value: 'read-only', rows: 4 });
  assert.equal(
    (await h.ops.options({ chatId: [...h.app.chats.keys()][0] })).permission.rows.length,
    2,
    'every other chat keeps the short menu',
  );
});

test('Full access set on the Mac runs until the turn is over', async () => {
  const h = host();
  assert.equal(h.run('end'), 'the turn ends', 'with no chat made yet there is none to end');
  const id = h.chat(h.run('full'));
  await settled();
  await h.ops.permit({ chatId: id, value: 'default' });
  assert.deepEqual(await h.permission(id), { value: 'full-access', next: 'default', rows: 4 });
  h.run('end');
  await settled();
  assert.deepEqual(await h.permission(id), { value: 'default', rows: 4 });
  assert.throws(() => h.run('gemini'), /Say codex, full, claude, end or mac\./);
});

test('on Claude Code a pick waits for the next message, and is over once its turn names its mode', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = host();
  const id = h.chat(h.run('claude'));
  await h.ops.permit({ chatId: id, value: 'read-only' });
  assert.deepEqual(await h.permission(id), { value: 'auto-review', next: 'read-only', rows: 4 });
  await h.ops.send({ chatId: id, text: 'And the tax?' });
  await settled();
  assert.equal((await h.permission(id)).next, 'read-only', 'the agent has not said yet that it took it');
  t.mock.timers.tick(700);
  assert.deepEqual(await h.permission(id), { value: 'read-only', rows: 4 });
});

test('Full access picked on the Mac runs in the turn of the message sent there', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = host();
  assert.throws(() => h.run('mac'), /Make a chat first/);
  const id = h.chat(h.run('claude'));
  assert.match(h.run('mac'), /Full access picked on the Mac/);
  await settled();
  t.mock.timers.tick(1_000);
  await settled();
  assert.equal((await h.permission(id)).value, 'full-access');
  assert.equal((await h.permission(id)).next, undefined);
  assert.equal(
    h.app.chats
      .get(id)
      .rows.filter((row: any) => row.role === 'user')
      .at(-1).text,
    'And the tax?',
  );
});
