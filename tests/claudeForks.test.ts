// electron/harness/claude/forks.cjs: the forks main made for a window, and discarding one no chat took (claude:discardFork).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fakes, load, fakeBin, until, lastQuery } from './support/electron-claude.ts';
import { ChatsStore } from '../electron/platform/chats.cjs';

const require = createRequire(import.meta.url);
const { createForks } = require('../electron/harness/claude/forks.cjs');
const { createLinkedClaudeFork, COPY_MAX } = require('../electron/harness/claude/linkedFork.cjs');
const { forkPoint } = require('../electron/harness/claude/transcriptEdits.cjs');
const { createTranscriptReader } = require('../electron/platform/claudeTranscriptRead.cjs');
const { allTurns, releaseHistory } = require('../electron/platform/claudeHistory.cjs');
// by file URL: the installed SDK, not the mock the Electron fixture puts in its place
const sdk = await import(new URL('../node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs', import.meta.url).href);

function forks(o: { taken?: (key: string) => boolean; forked?: unknown } = {}) {
  const calls: unknown[][] = [];
  const deleted: string[] = [];
  const state = {
    sdk: async () => ({
      getSessionMessages: async (id: string) => (calls.push(['messages', id]), ['m']),
      forkSession: async (...a: unknown[]) => (calls.push(['fork', ...a]), o.forked === undefined ? { sessionId: 'f1' } : o.forked),
    }),
    sessions: new Map<string, unknown>(),
    retiring: new Map<string, unknown>(),
    resumeAt: new Map<string, string>(),
  };
  const f = createForks(
    state,
    (messages: unknown, uuid: string) => (uuid === 'p1' ? `end-of-${messages}` : null),
    async (id: string) => (deleted.push(id), true),
  );
  f.setChatNames(o.taken ?? (() => false));
  return { f, calls, deleted, state };
}

test('a fork ends at the turn asked for, or takes the whole chat', async () => {
  const { f, calls } = forks();
  assert.deepEqual(await f.fork('src', 'p1'), { sessionId: 'f1' });
  await f.fork('src', 'gone');
  await f.fork('src', null, true);
  assert.deepEqual(calls, [
    ['messages', 'src'],
    ['fork', 'src', { upToMessageId: 'end-of-m' }],
    ['messages', 'src'],
    ['fork', 'src', undefined],
    ['fork', 'src', undefined],
  ]);
});

test('a chat too large to be read whole is not forked: the SDK would copy it in the memory of this process', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'large-fork-'));
  const file = path.join(dir, 'src.jsonl');
  fs.writeFileSync(file, '');
  const { calls, state } = forks();
  const f = createForks(
    state,
    () => null,
    async () => true,
    async () => file,
  );
  try {
    fs.truncateSync(file, COPY_MAX + 1); // a hole: no byte of it is on the disk
    for (const turn of ['p1', null]) await assert.rejects(f.fork('src', turn), /This chat is too large to copy/);
    // a moved chat's fork and a linked session's
    await assert.rejects(f.fork('src', null, false, dir), /This chat is too large to copy/);
    await assert.rejects(createLinkedClaudeFork({ sdk: state.sdk, findTranscript: async () => file })('src', dir), /too large to copy/);
    assert.deepEqual(calls, []);
    fs.truncateSync(file, 0);
    assert.deepEqual(await f.fork('src', null), { sessionId: 'f1' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('only a fork made here, once, is discarded: never another session, nor one discarded already', async () => {
  const { f, deleted } = forks();
  await assert.rejects(f.discard('src'), /no chat has taken/);
  await assert.rejects(f.discard(7 as unknown as string), /no chat has taken/);
  await f.fork('src', null, true);
  // two windows (or a retry) discarding the same fork at once: the second is refused before the first's await ends
  const [first, second] = await Promise.allSettled([f.discard('f1'), f.discard('f1')]);
  assert.equal(first.status, 'fulfilled');
  assert.match(String((second as PromiseRejectedResult).reason), /no chat has taken/);
  assert.deepEqual(deleted, ['f1']);
});

test('a fork a chat, a live CLI or an ending one has is refused, and stays refused once it is free again', async () => {
  for (const holder of ['chat', 'sessions', 'retiring'] as const) {
    let named = holder === 'chat';
    const { f, deleted, state } = forks({ taken: (key) => (assert.equal(key, 'claude:f1'), named) });
    if (holder !== 'chat') state[holder].set('claude:f1', {});
    await f.fork('src', null, true);
    await assert.rejects(f.discard('f1'), /belongs to a chat/, holder);
    named = false;
    state.sessions.clear();
    state.retiring.clear();
    await assert.rejects(f.discard('f1'), /no chat has taken/, holder);
    assert.deepEqual(deleted, []);
  }
});

test("a fork not asked for as discardable (a whole chat's fork) is never discarded", async () => {
  for (const discardable of [undefined, false, 'true']) {
    const { f, deleted } = forks();
    await f.fork('src', null, discardable);
    await assert.rejects(f.discard('f1'), /no chat has taken/);
    assert.deepEqual(deleted, []);
  }
});

test('a claimed fork is not discarded, and an answer with no session id is never kept', async () => {
  const a = forks();
  await a.f.fork('src', null, true);
  a.f.claim('claude:f1');
  await assert.rejects(a.f.discard('f1'), /no chat has taken/);
  for (const forked of [null, {}, { sessionId: '' }, { sessionId: 3 }]) {
    const b = forks({ forked });
    await b.f.fork('src', null, true);
    await assert.rejects(b.f.discard(''), /no chat has taken/);
    await assert.rejects(b.f.discard('3'), /no chat has taken/);
    assert.deepEqual(b.deleted, []);
  }
});

test('in main a fork is claimed when it is named, opened or a CLI runs it, and refused until main says which chats own what', async () => {
  const bin = fakeBin('forks/claude');
  const t = load();
  let n = 0;
  fakes.sdk.forkSession = async () => ({ sessionId: `f${++n}` });
  const deleted: string[] = [];
  fakes.sdk.deleteSession = async (id: string) => (deleted.push(id), true);
  try {
    await t.call('claude:fork', 'src', null, true);
    // before main's chat store answers, every session counts as a chat's
    await assert.rejects(t.call('claude:discardFork', 'f1'), /belongs to a chat/);
    t.claude.setChatNames(() => false);
    await t.call('claude:fork', 'src', null, true);
    await t.call('claude:rename', 'f2', 'Named (fork)');
    await assert.rejects(t.call('claude:discardFork', 'f2'), /no chat has taken/);
    // a window opened it: its turns were read, or its transcript followed
    for (const channel of ['claude:turns', 'claude:watch']) {
      const { sessionId } = await t.call('claude:fork', 'src', null, true);
      await t.call(channel, sessionId, null);
      await assert.rejects(t.call('claude:discardFork', sessionId), /no chat has taken/, channel);
    }
    const ran = (await t.call('claude:fork', 'src', null, true)).sessionId;
    fakes.onQuery = (q: any) => (q.reply = null);
    await t.claude.send(`claude:${ran}`, { bin, sessionId: ran, resume: true }, { role: 'user', content: 'hi' });
    await until('the prompt', () => lastQuery().inputs.length === 1);
    // a CLI ran it: it stays the chat's after the CLI ends
    lastQuery().end();
    await until('the CLI to end', () => !t.claude.turnApi.isLive(`claude:${ran}`));
    await assert.rejects(t.call('claude:discardFork', ran), /no chat has taken/);
    // a fork nothing took goes, through the delete ChatDeletion uses (its CLI retired first)
    const free = (await t.call('claude:fork', 'src', null, true)).sessionId;
    assert.equal(await t.call('claude:discardFork', free), true);
    assert.deepEqual(deleted, [free]);
  } finally {
    t.claude.closeAll();
  }
});

test('the chat store names a session as a chat’s own first segment or a switch’s later one, in the window’s form', () => {
  // the production method over a memory-only store (constructing one would read the chats folder)
  const records = new Map([
    [
      'root',
      {
        segments: [
          { kind: 'codex', nativeId: 'root' },
          { kind: 'claude', nativeId: 'later' },
        ],
      },
    ],
    ['claude:own', { segments: [{ kind: 'claude', nativeId: 'own' }] }],
  ]);
  const store = Object.assign(Object.create(ChatsStore.prototype), { records });
  for (const key of ['root', 'claude:later', 'claude:own']) assert.equal(store.names(key), true, key);
  for (const key of ['later', 'own', 'claude:other']) assert.equal(store.names(key), false, key);
});

/** One chat's lines, each hanging on the one before it, and the turns the core makes of them beside where a fork from each ends. */
async function forkEnds(build: (chat: ReturnType<typeof lines>) => object[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fork-ends-'));
  const sid = randomUUID();
  const file = path.join(dir, `${sid}.jsonl`);
  fs.writeFileSync(
    file,
    build(lines(sid))
      .map((record) => `${JSON.stringify(record)}\n`)
      .join(''),
  );
  const reader = createTranscriptReader({ noteIgnored: () => undefined });
  const { read } = await reader.readTurnPage({ sdk }, { sessionId: sid, file, chatId: 'chat', cwd: '/work' });
  const turns: string[] = (await allTurns(read)).map((t: any) => t.id.replace(/^(h|auto)-/, ''));
  releaseHistory(read);
  const messages = (await reader.readMessages(sdk, file, sid)).filter((m: any) => m.type !== 'system');
  fs.rmSync(dir, { recursive: true, force: true });
  return turns.map((id) => [id, forkPoint(messages, id)]);
}
function lines(sessionId: string) {
  let last: string | null = null;
  const line = (uuid: string, type: string, extra: object) => {
    const record = { uuid, parentUuid: last, type, sessionId, timestamp: '2026-10-22T12:00:00Z', ...extra };
    last = uuid;
    return record;
  };
  const said = (uuid: string, content: unknown = uuid, extra: object = {}) =>
    line(uuid, 'user', { message: { role: 'user', content }, ...extra });
  return {
    line,
    said,
    reply: (uuid: string, ...content: object[]) => line(uuid, 'assistant', { message: { id: uuid, role: 'assistant', content } }),
    text: (value: string) => ({ type: 'text', text: value }),
    tool: (id: string, type = 'tool_use') => ({ type, id, name: 'Bash', input: { command: id } }),
    result: (uuid: string, id: string, extra: object = {}) => said(uuid, [{ type: 'tool_result', tool_use_id: id, content: 'ok' }], extra),
  };
}

test('a fork from a turn ends where that turn ends on screen: with what was typed, or reported, while Claude worked', async () => {
  const reported = '<task-notification><task-id>b1</task-id><status>completed</status><summary>Build done</summary></task-notification>';
  const ends = await forkEnds(({ line, said, reply, text, tool, result }) => [
    // typed while a tool ran, as Claude Code keeps it today
    said('p1'),
    reply('c1', tool('t1')),
    result('o1', 't1'),
    { type: 'queue-operation', operation: 'remove', reason: 'absorbed_mid_turn', commandUuid: 'q1' },
    line('a1', 'attachment', { attachment: { type: 'queued_command', prompt: 'typed', source_uuid: 'q1', commandMode: 'prompt' } }),
    reply('r1', text('both done')),
    // and as it did before, an image with it
    said('p2'),
    reply('c2', text('on it'), tool('t2')),
    result('o2', 't2'),
    said('m2', [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } }]),
    reply('r2', { type: 'thinking', thinking: 'hm' }),
    said('m3'),
    reply('r3', tool('t3'), text('done')),
    // a background task's report while Claude worked is this turn's; one after the reply wakes a turn of its own
    said('p4'),
    reply('c4', tool('t4', 'server_tool_use')),
    said('n4', reported),
    reply('r4', text('noted')),
    said('n5', reported),
    reply('r5', text('and again')),
    // stopped by the user: what is typed then is the next turn's
    said('p6'),
    reply('c6', tool('t6')),
    result('o6', 't6'),
    said('stop', [text('[Request interrupted by user for tool use]')]),
    // a tool's result that ended the turn, as a reply does
    said('p7'),
    reply('c7', tool('t7')),
    result('o7', 't7', { mcpMeta: { _meta: { 'claude/endTurn': true } } }),
    said('p8'),
    said('n8', 42),
    reply('r8', text('  '), text('bye')),
  ]);
  assert.deepEqual(ends, [
    ['p1', 'r1'],
    ['p2', 'r3'],
    ['p4', 'r4'],
    ['n5', 'r5'],
    ['p6', 'o6'],
    ['p7', 'o7'],
    ['p8', 'r8'],
  ]);
});

test('in a fork of a turn that was stopped, a fork from that turn again leaves out what was said in the fork', async () => {
  const forkedFrom = { sessionId: 'src', messageUuid: 'x' };
  const ends = await forkEnds(({ said, reply, text, tool, result }) => [
    said('p1', 'p1', { forkedFrom }),
    { ...reply('c1', tool('t1')), forkedFrom },
    result('o1', 't1', { forkedFrom }),
    said('p2'),
    reply('r2', text('done')),
  ]);
  assert.deepEqual(ends, [
    ['p1', 'o1'],
    ['p2', 'r2'],
  ]);
});

test('a fork is made of the chat as it shows, without the notices the app put into it', async () => {
  const { calls, state } = forks();
  const shown = [
    { uuid: 'p1', type: 'user', message: { content: 'p1' } },
    { uuid: 'a1', type: 'assistant' },
    { uuid: 'notice', type: 'system' },
  ];
  const f = createForks(
    state,
    forkPoint,
    async () => true,
    async () => null,
    async (id: string) => (calls.push(['shown', id]), shown),
  );
  await f.fork('src', 'p1');
  assert.deepEqual(calls, [
    ['shown', 'src'],
    ['fork', 'src', { upToMessageId: 'a1' }],
  ]);
});
