// The words a machine is still writing, as the phone shows them (shared/remote/phoneChats.mjs, shared/host/threadRows.mjs): once, in their place, and only the reply's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { done, durable, hello, rig, said, start, step, words } from './support/phone/host-chats.ts';

const running = (more: object[] = [], o: object = {}) => {
  const items = [start('t1', 'hi'), said('t1', 'hello'), done('t1'), start('t2', 'go'), ...more];
  return hello({ rev: items.length, snapshot: { rev: items.length, items }, ...o });
};
const message = (id: string, text: string) => ({ id, type: 'agentMessage', text });
/** The events told so far, without their numbers. */
const told = (emitted: any[]) => emitted.map(({ chatId: _chat, feedSeq: _seq, ...event }) => event);

test('words under way stand where the finished message will stand and under its id; recording them changes nothing on the page', async () => {
  const r = rig({
    frames: [running([], { inFlightEphemeral: [{ key: 'k1', deltas: [{ turnId: 't2', text: 'par' }, {}], truncated: false }] })],
  });
  const snap = await r.chats.follow('m1', 'c1');
  assert.deepEqual(snap.items.at(-1), message('a-t2-0', 'par'));
  r.push(words('k1', 'tial'));
  assert.deepEqual(told(r.emitted), [{ ev: 'items.delta', itemId: 'a-t2-0', field: 'text', text: 'tial' }]);
  r.push(durable(5, said('t2', 'partial'), { promotes: 'k1' }));
  assert.equal(r.emitted.length, 1, 'the page has it all already: no second copy, and the chat is not read again');
  // the next message of the turn comes after a step, and gets the place and id the record will give it
  r.push(durable(6, step('t2', 'c1')));
  r.push(words('k2', 'done'));
  r.push(durable(7, said('t2', 'done'), { promotes: 'k2' }));
  assert.deepEqual(told(r.emitted).slice(2), [{ ev: 'items.append', items: [message('a-t2-2', 'done')] }]);
  const again = await rig({ frames: [running([said('t2', 'partial'), step('t2', 'c1'), said('t2', 'done')])] }).chats.follow('m1', 'c1');
  assert.deepEqual(
    again.items.filter((i: any) => i.type === 'agentMessage'),
    [message('a-t2-0', 'partial'), message('a-t2-2', 'done')],
    'as a phone that opens the chat now sees them',
  );
});

test('a record that says something else than the words shown takes their place in the same message', async () => {
  const r = rig({ frames: [running([said('t2', 'First. ')])] });
  await r.chats.follow('m1', 'c1');
  // words that follow a recorded message with no step between go on in it, as the record does
  r.push(words('k1', 'the end of it'));
  r.push(durable(6, said('t2', 'Second, whole.'), { promotes: 'k1' }));
  assert.deepEqual(told(r.emitted), [
    { ev: 'items.delta', itemId: 'a-t2-0', field: 'text', text: 'the end of it' },
    { ev: 'items.replace', items: [message('a-t2-0', 'First. Second, whole.')] },
  ]);
});

test('the agent’s thoughts, what a command prints and a sub-agent’s words are never shown as the reply, live or at the start', async () => {
  const other = [
    ['k-thought', { sessionUpdate: 'agent_thought_chunk' }],
    ['k-out', { sessionUpdate: 'tool_output_delta', toolCallId: 'c1' }],
    ['k-sub', { _meta: { claudeCode: { parentToolUseId: 'tool-9' } } }],
    ['k-odd', { turnId: undefined }],
  ] as [string, object][];
  const inflight = other.map(([key, extra]) => ({ key, deltas: [words(key, 'not the reply', 't2', extra).delta], truncated: false }));
  const r = rig({ frames: [running([], { inFlightEphemeral: inflight })] });
  const snap = await r.chats.follow('m1', 'c1');
  assert.deepEqual(
    snap.items.map((i: any) => i.type),
    ['userMessage'],
  );
  for (const [key, extra] of other) r.push(words(key, 'more', 't2', extra));
  r.push(words('k1', ''));
  // their records: a thought and a sub-agent's words leave no row, and ending them asks for no new read
  const thought = {
    t: 'event',
    family: 'acp',
    event: { kind: 'update', turnId: 't2', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hm' } } },
  };
  r.push(durable(5, thought, { promotes: 'k-thought' }));
  r.push({ t: 'retract', seq: 9, key: 'k-out' });
  assert.deepEqual(r.emitted, []);
});

test('words the Host takes back make the Thread read again, once, and are gone from what it reads', async () => {
  let last: any[] = [running()];
  const r = rig({ frames: () => last });
  await r.chats.follow('m1', 'c1');
  r.push(words('k1', 'never mind'));
  r.push({ t: 'retract', seq: 8, key: 'k1' });
  r.push({ t: 'retract', seq: 9, key: 'k1' });
  assert.deepEqual(
    told(r.emitted).filter((e) => e.live === false),
    [{ ev: 'turn.state', status: null, turnId: null, live: false }],
  );
  last = [running([], { snapshot: null })];
  const snap = await r.chats.follow('m1', 'c1');
  assert.deepEqual(
    snap.items.map((i: any) => i.type),
    ['userMessage'],
  );
});

test('a turn whose start was missed begins with its words', async () => {
  const r = rig();
  await r.chats.follow('m1', 'c1');
  r.push(words('k1', 'so', 't2'));
  assert.deepEqual(told(r.emitted), [
    { ev: 'turn.state', status: 'inProgress', turnId: 't2', started: true },
    { ev: 'items.append', items: [message('a-t2-0', 'so')] },
  ]);
});
