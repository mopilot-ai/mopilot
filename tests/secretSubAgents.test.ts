// An ACP chat's agent and its sub-agents stream at once in one session: each one's held text stays its own.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { redactor, createRedactor, DOTS } = require('../shared/secretRedact.cjs');
const { createInbound } = require('../shared/secretInbound.cjs');
const { recordSessionUpdate, flushHeldText } = require('../electron/harness/acp/sessionUpdates.cjs');
const { ItemsLog } = require('../electron/platform/itemsLog.cjs');

const KEY = 'sk-proj-Qb3dEf6hIj9kLm2nOp5q';
const [HEAD, REST] = [KEY.slice(0, 12), KEY.slice(12)];
const child = (id: string) => ({ _meta: { 'opencode/child-session': { id, parentID: 'p', depth: 1 } }, messageId: `m-${id}` });
const chunk = (text: string, o: object = {}, kind = 'agent_message_chunk') => ({
  sessionUpdate: kind,
  content: { type: 'text', text },
  ...o,
});

test('two sub-agents and the reply at once: no value goes out in pieces, stored or shown', async () => {
  redactor.add('CHILD', KEY);
  const items = new ItemsLog(mkdtempSync(path.join(tmpdir(), 'secret-children-')), { coalesceMs: 1 });
  const events: any[] = [];
  const host: any = { quirksOf: () => null, items, now: () => 1, emitEvent: (e: any) => events.push(e.update) };
  const chat: any = { key: 'acp:opencode:kids', harness: 'opencode', prompting: { turnId: 't', received: true }, state: {} };
  const [A, B] = [child('a'), child('b')];
  for (const update of [
    chunk(`key ${HEAD}`, A),
    chunk('Meanwhile B works. ', B),
    chunk(`Mine is ${HEAD}`),
    // the other's call, progress and figures end no one's text
    { sessionUpdate: 'tool_call', toolCallId: 'b:1', ...B },
    { sessionUpdate: 'usage_update', used: 1 },
    { sessionUpdate: 'tool_call_update', toolCallId: 'x' },
    chunk(`${REST} done. s`, A),
    chunk(`${REST} too. s`),
  ])
    recordSessionUpdate(host, chat, update, undefined);
  flushHeldText(host, chat);
  await items.flush(chat.key);
  const said = (from: object) =>
    events
      .filter((u) => u.content && JSON.stringify(u._meta) === JSON.stringify((from as any)._meta))
      .map((u) => u.content.text)
      .join('');
  assert.deepEqual([said(A), said(B), said({})], [`key CHILD ${DOTS} done. s`, 'Meanwhile B works. ', `Mine is CHILD ${DOTS} too. s`]);
  assert.ok(events.every((u) => !u._meta || u.messageId));
  const stored = JSON.stringify(items.parse(await items.readText(chat.key)));
  assert.ok(!stored.includes(HEAD) && !stored.includes(REST));
});

test("a sub-agent's end, its next message and its own call give what it held, as its own", () => {
  const r = createRedactor();
  r.add('K', KEY);
  const { acp, acpEnd } = createInbound(r);
  const A = child('a');
  const held = { ...chunk('s'), ...A };
  for (const next of [
    { sessionUpdate: 'opencode/child_status', status: 'completed', _meta: A._meta },
    { sessionUpdate: 'tool_call', toolCallId: 'a:1', ...A },
    { ...chunk('next'), ...A, messageId: 'm2' },
    { ...chunk('hm', {}, 'agent_thought_chunk'), ...A },
  ]) {
    assert.equal(acp('k', { ...chunk('has s'), ...A })[0].content.text, 'has ');
    assert.deepEqual(acp('k', next), [held, next]);
    assert.deepEqual(acpEnd('k'), []);
  }
  // named by the call that launched it, as other harnesses do
  for (const meta of [{ parentToolCallId: 'c' }, { parentToolUseId: 'c' }]) {
    acp('k', chunk('has s', { _meta: meta }));
    assert.equal(acp('k', { sessionUpdate: 'plan', entries: [] }).length, 1);
    assert.deepEqual(acpEnd('k'), [chunk('s', { _meta: meta })]);
  }
});
