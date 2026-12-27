// A Codex sub-agent's requests in the ledger (electron/ledger/codexTap.cjs): the chat of the parent at the top, the sub-agent's own model where the protocol names one, else the parent turn's, unknown when two signals disagree, each request once on its own login.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { CodexLedgerTap } = require('../electron/ledger/codexTap.cjs');

function codexTap() {
  const out: any[] = [];
  const asked: string[] = [];
  const tap = new CodexLedgerTap({
    record: (r: any) => out.push(r),
    chatOf: (id: string) => (id === 'root' ? 'chat-1' : id === 'own' ? 'chat-own' : id),
    accountOf: (thread: string) => (asked.push(thread), { id: `acct-of-${thread}`, pay: 'plan' }),
  });
  const send = (method: string, params: any) => tap.message({ method, params });
  const thread = (id: string, parent?: string, model?: string) =>
    send('thread/started', {
      thread: { id, modelProvider: 'openai', ...(parent ? { parentThreadId: parent } : {}), ...(model ? { model } : {}) },
    });
  const start = (threadId: string, turn: string) => send('turn/started', { threadId, turn: { id: turn } });
  const asks = (turnId: string, model: string) => tap.emitted({ kind: 'turnStarted', turnId, model, chatId: 'chat-1' });
  const spawn = (parent: string, child: string, model: string | null, method = 'item/completed') =>
    send(method, { threadId: parent, item: { type: 'collabAgentToolCall', tool: 'spawnAgent', receiverThreadIds: [child], model } });
  let total = 0;
  const usage = (threadId: string, turnId: string) =>
    send('thread/tokenUsage/updated', {
      threadId,
      turnId,
      tokenUsage: { total: { totalTokens: (total += 100) }, last: { inputTokens: 90, outputTokens: 10 } },
    });
  const said = () => out.map((r) => [r.session, r.chat, r.req]);
  return { tap, out, asked, send, thread, start, asks, spawn, usage, said };
}

test('a sub-agent counts for the chat at the top, on the parent turn’s model and its own login, once each', () => {
  const t = codexTap();
  t.thread('root');
  t.start('root', 'r1');
  t.asks('r1', 'gpt-6.2-sol');
  t.thread('child', 'root');
  t.start('child', 'c1');
  // the parent asks for another model in a later turn: the sub-agent's turn already under way keeps the one it started under
  t.start('root', 'r2');
  t.asks('r2', 'gpt-6.3-astra');
  t.usage('child', 'c1');
  t.thread('grandchild', 'child');
  t.start('grandchild', 'g1');
  t.usage('grandchild', 'g1');
  assert.deepEqual(t.said(), [
    ['child', 'chat-1', 'gpt-6.2-sol'],
    ['grandchild', 'chat-1', 'gpt-6.3-astra'],
  ]);
  assert.deepEqual(
    t.out.map((r) => [r.account.id, r.key, r.pay]),
    [
      ['acct-of-child', 'child:100', 'plan'],
      ['acct-of-grandchild', 'grandchild:200', 'plan'],
    ],
  );
});

test('a parent’s model named after its turn started is used', () => {
  const t = codexTap();
  t.asks('r1', 'gpt-6.2-sol');
  t.start('root', 'r1');
  t.spawn('root', 'child', null, 'item/started');
  t.start('child', 'c1');
  t.usage('child', 'c1');
  // a turn MoPilot did not start has no model of its own
  t.start('root', 'r2');
  t.usage('root', 'r2');
  assert.deepEqual(t.said(), [
    ['child', 'chat-1', 'gpt-6.2-sol'],
    ['root', 'chat-1', undefined],
  ]);
});

test('the sub-agent’s own named model wins, a link that comes late still counts, and two signals that disagree leave it unknown', () => {
  const t = codexTap();
  t.start('root', 'r1');
  t.asks('r1', 'gpt-6.2-sol');
  t.start('a', 'a1');
  t.spawn('root', 'a', 'gpt-6.3-astra');
  t.usage('a', 'a1');
  t.thread('b', 'root', 'gpt-6.3-astra');
  t.spawn('root', 'b', 'gpt-6.3-astra');
  t.start('b', 'b1');
  t.usage('b', 'b1');
  t.thread('c', 'root', 'gpt-6.3-astra');
  t.start('c', 'c1');
  t.spawn('root', 'c', 'gpt-6.2-astra');
  t.usage('c', 'c1');
  t.spawn('root', 'c', 'gpt-6.2-astra');
  t.usage('c', 'c1');
  // nor does a sub-agent of one whose model is unknown inherit another's
  t.thread('d', 'c');
  t.start('d', 'd1');
  t.usage('d', 'd1');
  assert.deepEqual(t.said().pop(), ['d', 'chat-1', undefined]);
  t.out.pop();
  assert.deepEqual(t.said(), [
    ['a', 'chat-1', 'gpt-6.3-astra'],
    ['b', 'chat-1', 'gpt-6.3-astra'],
    ['c', 'chat-1', undefined],
    ['c', 'chat-1', undefined],
  ]);
});

test('a model named after the sub-agent’s turn started, before its tokens, still wins over the parent’s', () => {
  const t = codexTap();
  t.start('root', 'r1');
  t.asks('r1', 'gpt-6.2-sol');
  t.thread('child', 'root');
  t.start('child', 'c1');
  t.spawn('root', 'child', 'gpt-6-luna');
  t.usage('child', 'c1');
  t.usage('root', 'r1');
  assert.deepEqual(t.said(), [
    ['child', 'chat-1', 'gpt-6-luna'],
    ['root', 'chat-1', 'gpt-6.2-sol'],
  ]);
});

test('a thread with a chat of its own keeps it, a parent nothing is known of gives no model, and a closed link is forgotten', () => {
  const t = codexTap();
  t.thread('own', 'root');
  t.start('own', 'o1');
  t.usage('own', 'o1');
  t.send('thread/closed', { threadId: 'own' });
  t.spawn('root', 'x', null);
  t.send('item/completed', { threadId: 'root', item: { type: 'collabAgentToolCall', tool: 'spawnAgent' } });
  t.start('x', 'x1');
  t.usage('x', 'x1');
  assert.deepEqual(t.said(), [
    ['own', 'chat-own', undefined],
    ['x', 'chat-1', undefined],
  ]);
});

test('what is kept about threads is bounded', () => {
  const t = codexTap();
  for (let i = 0; i < 300; i++) t.spawn('root', `s${i}`, 'm');
  assert.equal(t.tap.named.size, 256);
});
