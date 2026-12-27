// "Clean up dictation" in main (electron/app/dictationCleanup.cjs): only when switched on, through the chat's own
// writer with its own instructions, and null whenever the words should stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { cleanUpDictation } = require('../electron/app/dictationCleanup.cjs');

function rig(reply: unknown, prefs: Record<string, unknown> = { dictationCleanup: true }) {
  const asked: any[] = [];
  const live = {
    controller: {
      ref: () => ({ kind: 'claude', id: 'n', key: 'claude:n' }),
      claudeTurns: {
        accountOf: () => 'work',
        api: { write: async (...a: any[]) => (asked.push(a), reply) },
      },
    },
  };
  return { asked, run: (chatId: unknown, text: unknown) => cleanUpDictation({ live, readState: () => ({ prefs }) }, chatId, text) };
}

test('the chat’s own account tidies the text, told it is tidying dictation', async () => {
  const r = rig('Hello, world.');
  assert.equal(await r.run('chat', 'hello world'), 'Hello, world.');
  const [prompt, cwd, bin, account, chatId, instructions] = r.asked[0];
  assert.match(prompt, /hello world$/);
  assert.deepEqual([cwd, bin, account, chatId], ['', undefined, 'work', 'chat']);
  assert.match(instructions, /dictated text/);
});

test('a chat not started since the app opened is tidied by its agent’s shared process', async () => {
  const launched: string[] = [];
  const written: any[] = [];
  const agent = {};
  const controller = {
    ref: () => ({ kind: 'acp:opencode', id: 'n', key: 'acp:n' }),
    acp: {
      chats: new Map(),
      quirksOf: (h: string) => (h === 'quiet' ? { titleSessions: false } : {}),
      isolated: () => false,
      agent: async (h: string) => (launched.push(h), agent),
      titleSessions: { write: async (...a: any[]) => (written.push(a), 'Tuesday.') },
    },
  };
  const readState = () => ({ prefs: { dictationCleanup: true } });
  assert.equal(await cleanUpDictation({ live: { controller }, readState }, 'chat', 'monday no tuesday'), 'Tuesday.');
  assert.deepEqual(launched, ['opencode']);
  assert.equal(written[0][0], agent);
  assert.equal(written[0][1], require('node:os').tmpdir());
});

test('Codex tidies on the cheapest model the account lists, else one named small, else the default', async () => {
  const run = async (info: () => Promise<unknown>) => {
    const sent: any[] = [];
    const codex = {
      isolation: { applies: () => false },
      meta: new Map(),
      info,
      request: async (m: string, p: any) => (sent.push([m, p]), { thread: { id: 'h' } }),
      helperTurn: async (_id: string, p: any) => (sent.push(['turn', p]), 'Hello, world.'),
    };
    const controller = { ref: () => ({ kind: 'codex', id: 'thr', key: 'k' }), codex };
    const readState = () => ({ prefs: { dictationCleanup: true } });
    await cleanUpDictation({ live: { controller }, readState }, 'chat', 'hello world');
    const [start, turn] = [sent.find((s) => s[0] === 'thread/start')[1], sent.find((s) => s[0] === 'turn')[1]];
    assert.equal(start.model, turn.model);
    return turn.model;
  };
  const listed =
    (...ids: string[]) =>
    () =>
      Promise.resolve({ models: ids.map((model) => ({ model })) });
  assert.equal(await run(listed('gpt-6-astra', 'gpt-6-luna', 'gpt-6-sol', 'unpriced')), 'gpt-6-luna');
  assert.equal(await run(listed('gpt-9', 'gpt-9-mini')), 'gpt-9-mini');
  assert.equal(await run(listed('gpt-9')), undefined);
  assert.equal(await run(listed()), undefined);
  assert.equal(await run(async () => ({})), undefined);
  assert.equal(await run(() => Promise.reject(new Error('offline'))), undefined);
});

test('off, no chat, no text, a text too long or a useless reply: nothing is replaced', async () => {
  const off = rig('Hello.', {});
  assert.equal(await off.run('chat', 'hello'), null);
  assert.equal(await cleanUpDictation({ live: {}, readState: () => null }, 'chat', 'hello'), null);
  const r = rig(null);
  assert.equal(await r.run('', 'hello'), null);
  assert.equal(await r.run(7, 'hello'), null);
  assert.equal(await r.run('chat', 7), null);
  assert.equal(await r.run('chat', '  '), null);
  assert.equal(await r.run('chat', 'x'.repeat(9000)), null);
  assert.equal(off.asked.length + r.asked.length, 0);
  assert.equal(await r.run('chat', 'hello'), null);
});
