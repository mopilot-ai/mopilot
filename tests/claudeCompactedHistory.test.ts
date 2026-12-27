// A compacted Claude chat read back keeps the conversation before its compaction (electron/platform/claudeCompactedHistory.cjs):
// the SDK's reader stops at the compact_boundary, so main has it read what came before as well, and joins the two.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fakes, load, home } from './support/electron-claude.ts';
import { readPage } from './support/claude-translate.ts';

const require = createRequire(import.meta.url);
const { conversationOf } = require('../electron/platform/claudeCompactedHistory.cjs');
// Resolve by file URL so this boundary is the installed SDK, rather than the Electron fixture's SDK mock.
const sdk = await import(new URL('../node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs', import.meta.url).href);
const at = '2026-10-22T12:00:00Z';
const row = (uuid: string, parentUuid: string | null, type: string, extra: any = {}) => ({
  uuid,
  parentUuid,
  type,
  timestamp: at,
  ...extra,
});
const user = (id: string, parent: string | null, extra: any = {}) =>
  row(id, parent, 'user', { message: { role: 'user', content: id }, ...extra });
const reply = (id: string, parent: string) =>
  row(id, parent, 'assistant', { message: { id, role: 'assistant', content: [{ type: 'text', text: id }], stop_reason: 'end_turn' } });
const boundary = (id: string, logicalParent: string) =>
  row(id, null, 'system', {
    subtype: 'compact_boundary',
    content: 'Conversation compacted',
    logicalParentUuid: logicalParent,
    compactMetadata: { trigger: 'manual', preTokens: 9 },
  });
const summary = (id: string, parent: string) => user(id, parent, { isCompactSummary: true });

function fixture(records: any[]) {
  const t = load();
  const sid = randomUUID();
  const file = path.join(home, '.claude', 'projects', sid, `${sid}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, records.map((m) => JSON.stringify(m)).join('\n') + '\n');
  fakes.sdk.getSessionMessages = (id: string, opts: any) =>
    sdk.getSessionMessages(id, { sessionStore: { load: async () => records }, ...opts, dir: '/repo' });
  return { t, sid, file };
}

/** What a chat with these lines is read as, by name. */
const names = async (records: any[]) => (await conversationOf(sdk, randomUUID(), records)).map((m: any) => m.uuid);

const once = [
  user('u1', null),
  reply('a1', 'u1'),
  user('u2', 'a1'),
  reply('a2', 'u2'),
  boundary('b1', 'a2'),
  summary('s1', 'b1'),
  user('u3', 's1'),
  reply('a3', 'u3'),
];

test('the SDK stops at the compaction, and main puts the folded conversation back before it', async () => {
  const f = fixture(once);
  const raw = await sdk.getSessionMessages(f.sid, { includeSystemMessages: true, sessionStore: { load: async () => once }, dir: '/repo' });
  assert.deepEqual(
    raw.map((m: any) => m.uuid).filter((id: string) => /^[ua]\d$/.test(id)),
    ['u3', 'a3'],
    'the reader the bug came from drops u1..a2',
  );
  const messages = await f.t.claude.messages(f.sid);
  assert.deepEqual(
    messages.map((m: any) => m.uuid),
    ['u1', 'a1', 'u2', 'a2', 'b1', 's1', 'u3', 'a3'],
  );
  const items = readPage(await f.t.call('claude:turns', f.sid, { cwd: '/repo' })).turns.flatMap((t: any) => t.items);
  assert.deepEqual(
    items.filter((i: any) => i.type === 'userMessage').map((i: any) => i.content[0].text),
    ['u1', 'u2', 'u3'],
  );
  assert.equal(items.filter((i: any) => i.type === 'contextCompaction').length, 1, 'one divider, where the compaction was');
});

test('every earlier compaction keeps its own boundary, and a chat never compacted is read as before', async () => {
  const twice = [
    user('u1', null),
    reply('a1', 'u1'),
    boundary('b1', 'a1'),
    summary('s1', 'b1'),
    user('u2', 's1'),
    reply('a2', 'u2'),
    boundary('b2', 'a2'),
    summary('s2', 'b2'),
    user('u3', 's2'),
    reply('a3', 'u3'),
  ];
  const f = fixture(twice);
  assert.deepEqual(
    (await f.t.claude.messages(f.sid)).map((m: any) => m.uuid),
    ['u1', 'a1', 'b1', 's1', 'u2', 'a2', 'b2', 's2', 'u3', 'a3'],
  );
  // each compaction is one divider: an earlier boundary is listed bare, as the SDK lists the last, so only its summary draws one
  const items = readPage(await f.t.call('claude:turns', f.sid, { cwd: '/repo' })).turns.flatMap((t: any) => t.items);
  assert.equal(items.filter((i: any) => i.type === 'contextCompaction').length, 2);
  const plain = fixture([user('u1', null), reply('a1', 'u1')]);
  assert.deepEqual(
    (await plain.t.claude.messages(plain.sid)).map((m: any) => m.uuid),
    ['u1', 'a1'],
  );
});

test('the chain goes through records that are no messages, and a line written twice comes back once', async () => {
  const note = row('att1', 'a1', 'attachment');
  const rows = [
    user('u1', null),
    reply('a1', 'u1'),
    note,
    user('u2', 'att1'),
    user('u2', 'att1'),
    reply('a2', 'u2'),
    boundary('b1', 'a2'),
    summary('s1', 'b1'),
  ];
  const f = fixture(rows);
  assert.deepEqual(
    (await f.t.claude.messages(f.sid)).map((m: any) => m.uuid),
    ['u1', 'a1', 'u2', 'a2', 'b1', 's1'],
  );
});

test('what comes back is what the SDK gave of the chat then: no sidechain, no loop, no line that was never shown', async () => {
  const side = { ...user('side', 'a1'), isSidechain: true };
  assert.deepEqual(await names([...once.slice(0, 4), side, ...once.slice(4)]), ['u1', 'a1', 'u2', 'a2', 'b1', 's1', 'u3', 'a3']);
  const loop = [user('x1', 'x2'), reply('x2', 'x1'), boundary('bx', 'x2'), summary('sx', 'bx')];
  assert.deepEqual(await names(loop), ['x2', 'bx', 'sx'], 'a looping parent chain ends');
  // a line the CLI wrote for itself is not the user's, before a compaction as after it
  const meta = [
    user('m1', null, { isMeta: true }),
    reply('a1', 'm1'),
    boundary('b1', 'a1'),
    summary('s1', 'b1'),
    user('m2', 's1', { isMeta: true }),
  ];
  assert.deepEqual(await names(meta), ['a1', 'b1', 's1']);
  // the caveat /compact writes before its own command
  const caveat = [
    user('u1', null),
    reply('a1', 'u1'),
    boundary('b1', 'a1'),
    summary('s1', 'b1'),
    user('caveat', 's1', { isMeta: true }),
    user('command', 'caveat'),
  ];
  assert.deepEqual(await names(caveat), ['u1', 'a1', 'b1', 's1', 'command']);
  // read between the two lines a compaction writes, the chat is still the one before it
  assert.deepEqual(await names(once.slice(0, 5)), ['u1', 'a1', 'u2', 'a2']);
});

test('a message from another Claude session is told as one before a compaction too, never as the user’s own words', async () => {
  const origin = { kind: 'peer', from: 'uds:/tmp/other.sock' };
  const records = [
    user('u1', null),
    reply('a1', 'u1'),
    user('peer', 'a1', { isMeta: true, origin }),
    reply('a2', 'peer'),
    boundary('b1', 'a2'),
    summary('s1', 'b1'),
    user('u3', 's1'),
    reply('a3', 'u3'),
  ];
  const f = fixture(records);
  const items = readPage(await f.t.call('claude:turns', f.sid, { cwd: '/repo' })).turns.flatMap((t: any) => t.items);
  assert.deepEqual(
    items.filter((i: any) => i.type === 'userMessage').map((i: any) => i.content[0].text),
    ['u1', 'u3'],
  );
  assert.deepEqual(
    items.filter((i: any) => i.type === 'statusNote').map((i: any) => i.text),
    ['Message from another Claude session'],
  );
});

test('a prompt typed while Claude worked comes back from before a compaction, also when the compaction came right after it', async () => {
  const [call, result, line, typed, s1] = Array.from({ length: 5 }, () => randomUUID());
  const work = [
    user('u1', null),
    row(call, 'u1', 'assistant', {
      message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] },
    }),
    row(result, call, 'user', { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
    { type: 'queue-operation', operation: 'remove', reason: 'absorbed_mid_turn', commandUuid: typed },
    row(line, result, 'attachment', {
      attachment: { type: 'queued_command', prompt: 'also do Y', source_uuid: typed, commandMode: 'prompt' },
    }),
  ];
  assert.deepEqual(
    await names([...work, reply('a1', line), boundary('b1', 'a1'), summary('s1', 'b1'), user('u3', 's1'), reply('a3', 'u3')]),
    ['u1', call, result, typed, 'a1', 'b1', 's1', 'u3', 'a3'],
  );
  // compacted in the middle of the turn, which kept it and went on
  const records = [...work, keeping('b1', s1, [result, line]), summary(s1, 'b1'), reply('a1', s1), user('u3', 'a1'), reply('a3', 'u3')];
  assert.deepEqual(await names(records), ['u1', call, result, typed, 'b1', s1, 'a1', 'u3', 'a3']);
});

test('lines that lie before a compaction but are no part of what it folded away stay out', async () => {
  // an earlier message was edited: the branch it left was written before the one that was compacted, or, by a CLI still ending, after
  const left = [user('old', 'a1'), reply('reply', 'old')];
  const kept = ['u1', 'a1', 'u2', 'a2', 'b1', 's1', 'u3', 'a3'];
  assert.deepEqual(await names([...once.slice(0, 2), ...left, ...once.slice(2)]), kept);
  assert.deepEqual(await names([...once.slice(0, 4), ...left, ...once.slice(4)]), kept);
});

test('a chat taken back to before two compactions, and compacted again, is read from its start', async () => {
  const records = [
    user('u1', null),
    reply('a1', 'u1'),
    boundary('b1', 'a1'),
    summary('s1', 'b1'),
    user('u2', 's1'),
    reply('a2', 'u2'),
    boundary('b2', 'a2'),
    summary('s2', 'b2'),
    user('u3', 's2'),
    // the user edited what followed the first reply
    user('again', 'a1'),
    reply('answer', 'again'),
    boundary('b3', 'answer'),
    summary('s3', 'b3'),
    user('u4', 's3'),
    reply('a4', 'u4'),
  ];
  assert.deepEqual(await names(records), ['u1', 'a1', 'again', 'answer', 'b3', 's3', 'u4', 'a4']);
});

/** A boundary as Claude Code writes it today: the compaction keeps the last messages before it, `head` to `tail`. */
const keeping = (id: string, summaryId: string, uuids: string[]) => {
  const [headUuid, tailUuid] = [uuids[0], uuids.at(-1)!];
  const compactMetadata = {
    trigger: 'auto',
    preTokens: 9,
    preservedSegment: { headUuid, anchorUuid: summaryId, tailUuid },
    preservedMessages: { anchorUuid: summaryId, uuids, allUuids: uuids },
  };
  return { ...boundary(id, tailUuid), compactMetadata };
};

test('a compaction that keeps the last messages before it folds nothing away for a reader: the chat reads as it was held', async () => {
  const [k1, k2] = [randomUUID(), randomUUID()];
  const [k3, k4] = [randomUUID(), randomUUID()];
  const [s1, s2] = [randomUUID(), randomUUID()];
  const records = [
    user('u1', null),
    reply('a1', 'u1'),
    user(k1, 'a1'),
    // a request tried again and a hook's summary lie in the chain between messages
    row('retry', k1, 'system', { subtype: 'api_error' }),
    reply(k2, 'retry'),
    keeping('b1', s1, [k1, k2]),
    summary(s1, 'b1'),
    user('u3', s1),
    reply('a3', 'u3'),
    user('u4', 'a3'),
    reply(k3, 'u4'),
    row('hook', k3, 'system', { subtype: 'stop_hook_summary' }),
    user(k4, 'hook'),
    keeping('b2', s2, [k3, k4]),
    summary(s2, 'b2'),
    user('u5', s2),
    reply('a5', 'u5'),
  ];
  const f = fixture(records);
  const raw = await sdk.getSessionMessages(f.sid, {
    includeSystemMessages: true,
    sessionStore: { load: async () => records },
    dir: '/repo',
  });
  assert.deepEqual(
    raw.map((m: any) => m.uuid),
    ['b2', s2, k3, k4, 'u5', 'a5'],
    'the SDK gives the kept messages after the summary, and nothing from before them',
  );
  assert.deepEqual(
    (await f.t.claude.messages(f.sid)).map((m: any) => m.uuid),
    // what lies in the chain between messages is given as it is after a compaction
    ['u1', 'a1', k1, 'retry', k2, 'b1', s1, 'u3', 'a3', 'u4', k3, 'hook', k4, 'b2', s2, 'u5', 'a5'],
  );
});

test('calls made side by side are read back each with its answer, before and among the messages a compaction kept', async () => {
  const call = (uuid: string, parent: string, message: string, id: string) =>
    row(uuid, parent, 'assistant', {
      message: { id: message, role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: id } }] },
    });
  const answer = (uuid: string, parent: string, id: string) =>
    row(uuid, parent, 'user', { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `out ${id}` }] } });
  const [A, B, rA, rB, a2, s1] = Array.from({ length: 6 }, () => randomUUID());
  // two lines of one message; the answers hang on their own calls, and the chain goes on from one of them
  const records = [
    user('u1', null),
    call('C', 'u1', 'm1', 'c'),
    call('D', 'C', 'm1', 'd'),
    answer('rD', 'D', 'd'),
    answer('rC', 'C', 'c'),
    reply('a1', 'rC'),
    user('u2', 'a1'),
    call(A, 'u2', 'm2', 'a'),
    call(B, A, 'm2', 'b'),
    answer(rA, A, 'a'),
    answer(rB, B, 'b'),
    reply(a2, rB),
    keeping('b1', s1, [A, B, rA, rB, a2]),
    summary(s1, 'b1'),
    user('u3', s1),
    reply('a3', 'u3'),
  ];
  const f = fixture(records);
  assert.deepEqual(
    (await f.t.claude.messages(f.sid)).map((m: any) => m.uuid),
    records.map((r) => r.uuid),
  );
  const items = readPage(await f.t.call('claude:turns', f.sid, { cwd: '/repo' })).turns.flatMap((t: any) => t.items);
  const ran = items.filter((i: any) => i.type === 'commandExecution').map((i: any) => [i.command, i.aggregatedOutput]);
  assert.deepEqual(
    ran,
    ['c', 'd', 'a', 'b'].map((id) => [id, `out ${id}`]),
  );
});

test('a kept message that was edited after the compaction does not come back beside its replacement', async () => {
  const [w1, y1, w2, y2, s1] = Array.from({ length: 5 }, () => randomUUID());
  const records = [
    user(w1, null),
    reply(y1, w1),
    user(w2, y1),
    reply(y2, w2),
    keeping('b1', s1, [y1, w2, y2]),
    summary(s1, 'b1'),
    user('u3', s1),
    reply('a3', 'u3'),
    user('again', y1),
    reply('answer', 'again'),
  ];
  const f = fixture(records);
  const read = (await f.t.claude.messages(f.sid)).map((m: any) => m.uuid);
  for (const gone of [w2, y2, 'u3', 'a3']) assert.ok(!read.includes(gone), gone);
  assert.deepEqual(read.slice(0, 2), [w1, y1]);
  assert.deepEqual(read.slice(-2), ['again', 'answer']);
});

test('lines that begin late, a transcript’s end, give what they hold of the messages a compaction kept', async () => {
  const [k1, k2, s1] = Array.from({ length: 3 }, () => randomUUID());
  const records = [user('u1', null), reply('a1', 'u1'), user(k1, 'a1'), reply(k2, k1), keeping('b1', s1, [k1, k2]), summary(s1, 'b1')];
  const after = [user('u3', s1), reply('a3', 'u3')];
  assert.deepEqual(await names([...records, ...after]), ['u1', 'a1', k1, k2, 'b1', s1, 'u3', 'a3']);
  assert.deepEqual(await names([...records.slice(3), ...after]), [k2, 'b1', s1, 'u3', 'a3'], 'from the middle of them');
  assert.deepEqual(await names([...records.slice(4), ...after]), ['b1', s1, 'u3', 'a3'], 'from the compaction');
  // and so with a compaction after that one
  const again = [boundary('b2', 'a3'), summary('s2', 'b2'), user('u4', 's2')];
  assert.deepEqual(await names([...records.slice(3), ...after, ...again]), [k2, 'b1', s1, 'u3', 'a3', 'b2', 's2', 'u4']);
  // or from a prompt typed while Claude worked, whose line and message have ids of their own
  const typed = { type: 'queued_command', prompt: 'also do Y', source_uuid: 'typed', commandMode: 'prompt' };
  const late = [row('line', 'before', 'attachment', { attachment: typed }), reply('a5', 'line'), boundary('b3', 'a5'), summary('s3', 'b3')];
  assert.deepEqual(await names([...late, user('u6', 's3')]), ['typed', 'a5', 'b3', 's3', 'u6']);
});

test('reading back ends also when the SDK answers any lines with the same messages', async () => {
  const same = { getSessionMessages: async () => [{ uuid: 'b1' }, { uuid: 's1', isCompactSummary: true }] };
  assert.deepEqual(
    (await conversationOf(same, 'src', once)).map((m: any) => m.uuid),
    ['b1', 's1'],
  );
});

test('a fork from a turn a compaction folded away ends with that turn', async () => {
  const f = fixture(once);
  assert.deepEqual(await f.t.call('claude:fork', f.sid, 'u1'), ['forked', f.sid, { upToMessageId: 'a1' }]);
  assert.deepEqual(await f.t.call('claude:fork', f.sid, 'u3'), ['forked', f.sid, { upToMessageId: 'a3' }]);
});
