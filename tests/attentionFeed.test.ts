// The attention feed (electron/session/attentionFeed.cjs, shared/attention.mjs): which chats it lists on every harness and machine, when each entry clears, what it keeps across a restart.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { needOf, sortAttention } from '../shared/attention.mjs';

const require = createRequire(import.meta.url);
const { AttentionFeed, KEEP, LOOK_MS } = require('../electron/session/attentionFeed.cjs');
const { installClock } = require('../electron/platform/ports/clock.cjs');
const { appChatId } = require('../shared/host/chatIds.mjs');

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'attention-'));
  dirs.push(d);
  return d;
};
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function rig(o: { file?: string } = {}) {
  const sessions = new Map<string, any>();
  const chats = new Map<string, any>([
    ['a', { title: 'Alpha' }],
    ['b', { title: 'Beta' }],
    ['c', { title: '' }],
  ]);
  const seen = new Set<string>();
  const linked = new Set<string>();
  const quiet = new Set<string>();
  const published: any[] = [];
  let now = 1000;
  const file = o.file ?? path.join(tmp(), 'attention.json');
  const feed = new AttentionFeed({
    file,
    session: (id: string) => sessions.get(id) ?? null,
    chat: (id: string) => chats.get(id) ?? null,
    seen: (id: string) => seen.has(id),
    quiet: (id: string) => quiet.has(id),
    isLinkedChild: (id: string) => linked.has(id),
    publish: (items: any[]) => published.push(items),
    now: () => ++now,
  });
  const patch = (chatId: string, session: any, keys = Object.keys(session)) => {
    sessions.set(chatId, { turn: 'idle', approvals: [], questions: [], ...session });
    feed.onSessionPatch({ chatId, patch: Object.fromEntries(keys.map((k) => [k, sessions.get(chatId)[k]])) });
  };
  const kinds = () => feed.list().map((i: any) => `${i.chatId}:${i.kind}`);
  return { feed, sessions, chats, seen, linked, quiet, published, patch, kinds, file };
}

test('a session waits for a question, an approval, or nothing', () => {
  assert.equal(needOf(null), null);
  assert.equal(needOf({ approvals: [], questions: [{ status: 'answered' }] }), null);
  assert.equal(needOf({ approvals: [{ method: 'item/tool/requestUserInput' }] }), 'question');
  // Claude Code raises its question as a permission request for the AskUserQuestion tool
  const claude = (toolName: string) => ({ method: 'claude/permission', params: { toolName, input: { questions: [] } } });
  assert.equal(needOf({ approvals: [claude('AskUserQuestion')] }), 'question');
  assert.equal(needOf({ approvals: [claude('Bash')] }), 'approval');
  assert.equal(needOf({ approvals: [{}] }), 'approval');
  assert.equal(needOf({ approvals: [{ method: 'mcpServer/elicitation/request' }, { method: 'claude/permission' }] }), 'approval');
  assert.equal(needOf({ approvals: [], questions: [{ status: 'pending' }] }), 'question');
  assert.equal(needOf({ chromeApproval: true }), 'approval');
});

test('waiting chats come before what happened while away, newest first, ties by chat', () => {
  const items = [
    { chatId: 'd', kind: 'finished', at: 9 },
    { chatId: 'b', kind: 'question', at: 1 },
    { chatId: 'a', kind: 'approval', at: 1 },
    { chatId: 'c', kind: 'failed', at: 10 },
    { chatId: 'e', kind: 'handoff', at: 0 },
  ];
  assert.deepEqual(
    sortAttention(items).map((i) => i.chatId),
    ['a', 'b', 'e', 'c', 'd'],
  );
});

test('a card is listed while it waits and goes the moment it is answered, wherever that was', () => {
  const r = rig();
  r.patch('a', { turn: 'awaitingUser', approvals: [{ id: 1, method: 'claude/permission' }] });
  r.patch('b', { questions: [{ status: 'pending' }] });
  assert.deepEqual(r.kinds(), ['b:question', 'a:approval']);
  const at = r.feed.list()[1].at;
  // another card of the same kind keeps the chat's place
  r.patch('a', { turn: 'awaitingUser', approvals: [{ id: 2, method: 'claude/permission' }] });
  assert.equal(r.feed.list()[1].at, at);
  r.patch('a', { turn: 'running', approvals: [] });
  r.patch('b', { questions: [{ status: 'answered' }] });
  assert.deepEqual(r.kinds(), []);
  assert.deepEqual(r.published.at(-1), []);
});

test('a patch that changes nothing the feed reads is skipped, and an unchanged list is told once', () => {
  const r = rig();
  r.feed.onSessionPatch({ chatId: 'a', patch: { queue: [] } });
  r.feed.refresh();
  assert.equal(r.published.length, 0);
});

test('a turn that finished or failed unwatched is listed with its words; a watched one is not', () => {
  const r = rig();
  r.feed.heard('turn', 'a', { chatTitle: 'Alpha', body: 'Done.' });
  r.feed.heard('turn', 'b', { title: 'Beta', body: 'x'.repeat(400), failed: true });
  r.seen.add('c');
  r.feed.heard('turn', 'c', {});
  assert.deepEqual(r.kinds(), ['b:failed', 'a:finished']);
  assert.equal(r.feed.list()[1].detail, 'Done.');
  assert.ok(r.feed.list()[0].detail.length <= 180);
  r.feed.heard('goal', 'a', { status: 'complete' });
  assert.deepEqual(r.kinds(), ['a:finished', 'b:failed']);
  r.feed.heard('goal', 'a', { status: 'blocked' });
  assert.equal(r.feed.list()[0].kind, 'failed');
});

test('other notices, and a linked session’s finished turns, add nothing', () => {
  const r = rig();
  r.linked.add('b');
  r.feed.heard('approval', 'a', {});
  r.feed.heard('scheduled', 'a');
  r.feed.heard('turn', 'b', {});
  assert.deepEqual(r.kinds(), []);
});

test('a compaction main started on its own supersedes no outcome the person has not seen; the next turn of theirs does', () => {
  const r = rig();
  r.feed.heard('turn', 'a', {});
  assert.deepEqual(r.kinds(), ['a:finished']);
  r.quiet.add('a');
  r.patch('a', { turn: 'running' });
  assert.deepEqual(r.kinds(), ['a:finished']);
  r.patch('a', { turn: 'idle' });
  r.quiet.delete('a');
  r.patch('a', { turn: 'running' });
  assert.deepEqual(r.kinds(), []);
});

test('a feed that is told nothing of quiet turns drops the outcome at new work', () => {
  let turn = 'idle';
  const feed = new AttentionFeed({
    file: path.join(tmp(), 'attention.json'),
    session: () => ({ turn, approvals: [], questions: [] }),
    chat: () => ({ title: 'Alpha' }),
    seen: () => false,
    publish: () => undefined,
  });
  feed.heard('turn', 'a', {});
  assert.equal(feed.list().length, 1);
  turn = 'running';
  feed.onSessionPatch({ chatId: 'a', patch: { turn } });
  assert.equal(feed.list().length, 0);
});

test('a card outranks the outcome of the same chat; new work drops the outcome; a harness that quit is a failure', () => {
  const r = rig();
  r.feed.heard('turn', 'a', {});
  r.patch('a', { approvals: [{ id: 1, method: 'x' }] });
  assert.deepEqual(r.kinds(), ['a:approval']);
  r.patch('a', { turn: 'running', approvals: [] });
  assert.deepEqual(r.kinds(), []);
  r.patch('a', { turn: 'crashed', crashed: 'The agent quit' });
  assert.deepEqual(r.kinds(), ['a:failed']);
  assert.equal(r.feed.list()[0].detail, 'The agent quit');
  // the same phase again says nothing new
  r.feed.dismiss('a');
  r.patch('a', { turn: 'crashed', crashed: 'The agent quit' });
  assert.deepEqual(r.kinds(), []);
});

test('outcomes clear when the chat is watched, dismissed, read elsewhere, archived or deleted', () => {
  const r = rig();
  for (const id of ['a', 'b', 'c']) r.feed.heard('turn', id, {});
  r.seen.add('a');
  r.feed.viewed();
  assert.deepEqual(r.kinds(), ['c:finished', 'b:finished']);
  // an unread mark that was never set clears nothing; one that is cleared does
  r.feed.chatChanged('b', { meta: {} });
  r.feed.chatChanged('b', { meta: { unread: true } });
  assert.equal(r.feed.list().length, 2);
  r.feed.chatChanged('b', { meta: { unread: false } });
  assert.deepEqual(r.kinds(), ['c:finished']);
  r.feed.chatChanged('c', { meta: { archived: 5 } });
  assert.deepEqual(r.kinds(), []);
  r.seen.clear();
  r.feed.heard('turn', 'a', {});
  r.feed.chatChanged('a', null);
  assert.deepEqual(r.kinds(), []);
  r.feed.heard('turn', 'a', {});
  r.feed.heard('turn', 'b', {});
  r.patch('c', { approvals: [{ id: 1, method: 'x' }] });
  r.feed.dismiss();
  r.feed.dismiss();
  assert.deepEqual(r.kinds(), ['c:approval']);
});

test('chats that are no longer listed are left out', () => {
  const r = rig();
  r.patch('a', { approvals: [{ id: 1, method: 'x' }] });
  r.chats.delete('a');
  r.feed.refresh();
  assert.deepEqual(r.kinds(), []);
});

test('chats on a machine are listed from its Host’s rows, named for the machine, and go when the Host says so', () => {
  const r = rig();
  const remote = appChatId('claude:z');
  const rows = (state: string, machine = 'ready') => [
    { machineId: 'm1', machine: 'build-box', state: machine, rows: [{ chatId: 'claude:z', title: 'On the box', state }] },
  ];
  r.feed.hostRows(rows('attention'));
  assert.deepEqual(r.feed.list(), [
    {
      chatId: remote,
      kind: 'approval',
      at: 1001,
      title: 'On the box',
      detail: '',
      machine: 'build-box',
      host: { machineId: 'm1', chatId: 'claude:z' },
    },
  ]);
  r.feed.hostRows(rows('attention'));
  assert.equal(r.feed.list()[0].at, 1001);
  // a chat this Mac follows has one entry, with this Mac's own title and the card's kind
  r.chats.set(remote, { title: 'Followed' });
  r.patch(remote, { questions: [{ status: 'pending' }] });
  assert.deepEqual(
    r.feed.list().map((i: any) => [i.kind, i.title, i.machine]),
    [['question', 'Followed', 'build-box']],
  );
  r.patch(remote, { questions: [] });
  // a machine that stopped answering says nothing about what waits
  r.feed.hostRows(rows('attention', 'stale'));
  assert.deepEqual(r.kinds(), []);
  r.feed.hostRows(rows('attention', 'partial'));
  assert.deepEqual(r.kinds(), [`${remote}:approval`]);
  r.feed.hostRows(rows('idle'));
  assert.deepEqual(r.kinds(), []);
  // a turn that ended on a chat only the machine lists, and never one that is hidden here
  r.chats.delete(remote);
  r.feed.heard('turn', remote, { chatTitle: 'On the box', body: 'Finished on build-box' });
  assert.equal(r.feed.list()[0].machine, 'build-box');
  r.chats.set(remote, false);
  r.feed.hostRows(rows('attention'));
  assert.deepEqual(r.kinds(), []);
});

test('unseen outcomes survive a restart; waiting cards are not saved; a damaged file starts empty', () => {
  const r = rig();
  r.feed.heard('turn', 'a', { body: 'kept' });
  r.patch('b', { approvals: [{ id: 1, method: 'x' }] });
  const again = rig({ file: r.file });
  assert.deepEqual(again.kinds(), ['a:finished']);
  fs.writeFileSync(
    r.file,
    JSON.stringify({ outcomes: [{ chatId: 'a', kind: 'bogus', at: 1 }, null, { chatId: 'b', kind: 'failed', at: 2 }] }),
  );
  assert.deepEqual(rig({ file: r.file }).kinds(), ['b:failed']);
  fs.writeFileSync(r.file, '{');
  assert.deepEqual(rig({ file: r.file }).kinds(), []);
  assert.equal(fs.readFileSync(`${r.file}.unreadable`, 'utf8'), '{', 'what could not be read is kept aside');
  fs.writeFileSync(r.file, '{}');
  assert.deepEqual(rig({ file: r.file }).kinds(), []);
});

test('only the newest outcomes are kept, and a failed save or publish is not fatal', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'blocked'), '');
  const feed = new AttentionFeed({
    file: path.join(dir, 'blocked', 'attention.json'),
    session: () => null,
    chat: () => ({ title: '' }),
    seen: () => false,
    publish: () => {
      throw new Error('no window');
    },
  });
  for (let i = 0; i <= KEEP; i++) feed.heard('turn', `c${i}`, {});
  assert.equal(feed.list().length, KEEP);
  assert.equal(feed.outcomes.has('c0'), false);
});

test('while outcomes wait, the feed looks again for the person coming back to a chat on screen', () => {
  const timers: { fn: () => void; ms: number }[] = [];
  const real = installClock({ setTimeout: (fn: () => void, ms: number) => (timers.push({ fn, ms }), { unref() {} }) });
  try {
    const r = rig();
    assert.equal(timers.length, 0);
    r.feed.heard('turn', 'a', {});
    r.feed.heard('turn', 'b', {});
    assert.deepEqual(
      timers.map((t) => t.ms),
      [LOOK_MS],
    );
    r.seen.add('a');
    timers[0].fn();
    assert.deepEqual(r.kinds(), ['b:finished']);
    assert.equal(timers.length, 2);
    r.seen.add('b');
    timers[1].fn();
    assert.equal(timers.length, 2);
  } finally {
    installClock(real);
  }
});

test('a terminal chat’s waiting agent is a card until it moves on; working again supersedes how it ended', () => {
  const r = rig();
  r.feed.heard('turn', 'a', { failed: true });
  r.feed.onTerminal({ chatId: 'b', status: 'waiting' });
  const at = r.feed.list()[0].at;
  r.feed.onTerminal({ chatId: 'b', status: 'waiting' });
  assert.equal(r.feed.list()[0].at, at);
  assert.deepEqual(r.kinds(), ['b:approval', 'a:failed']);
  r.feed.onTerminal({ chatId: 'b', status: 'done' });
  r.feed.onTerminal({ chatId: 'a', status: 'working' });
  assert.deepEqual(r.kinds(), []);
});

test('a step handed to the person is their turn after its turn ended, until it is done; a card of the same chat comes first', () => {
  const r = rig();
  r.feed.held('a', 'Sign in to github.com');
  // the turn that handed it over ends unwatched: the chat waits, it did not just finish
  r.feed.heard('turn', 'a', { body: 'Over to you.' });
  const [entry] = r.feed.list();
  assert.deepEqual([entry.kind, entry.detail, r.feed.list().length], ['handoff', 'Sign in to github.com', 1]);
  // it waits as a card does: before what finished, and it cannot be cleared unread
  r.feed.heard('turn', 'b', {});
  r.feed.dismiss('a');
  assert.deepEqual(r.kinds(), ['a:handoff', 'b:finished']);
  // another step in the same chat changes its words, not since when it waits
  r.feed.held('a', 'Finish the step on shop.example');
  assert.deepEqual([r.feed.list()[0].detail, r.feed.list()[0].at], ['Finish the step on shop.example', entry.at]);
  r.patch('a', { approvals: [{ id: 1, method: 'x' }] });
  assert.equal(r.kinds()[0], 'a:approval');
  r.patch('a', { approvals: [] });
  assert.equal(r.kinds()[0], 'a:handoff');
  r.feed.held('a', null);
  assert.deepEqual(r.kinds(), ['b:finished']);
  r.feed.held('a', 'Sign in to github.com');
  r.feed.forget('a');
  assert.deepEqual(r.kinds(), ['b:finished'], 'a deleted chat takes it along');
});

test('a notice that is not how a turn ended is skipped: a peer message, a late one under a newer turn, a child’s results', () => {
  const r = rig();
  r.feed.heard('turn', 'a', { feed: false });
  r.sessions.set('a', { turn: 'running' });
  r.feed.heard('turn', 'a', {});
  r.sessions.set('a', { turn: 'awaitingUser' });
  r.feed.heard('turn', 'a', {});
  assert.deepEqual(r.kinds(), []);
  r.linked.add('b');
  r.feed.heard('goal', 'b', { status: 'complete' });
  assert.deepEqual(r.kinds(), []);
  // a goal that stops short mid-turn is listed, and its turn ending well does not hide that
  r.feed.heard('goal', 'b', { status: 'blocked' });
  r.linked.clear();
  r.feed.heard('turn', 'b', {});
  assert.deepEqual(r.kinds(), ['b:failed']);
});

test('a deleted chat leaves the feed, and a hidden one is never recorded', () => {
  const r = rig();
  r.patch('a', { approvals: [{ id: 1, method: 'x' }] });
  r.feed.onTerminal({ chatId: 'b', status: 'waiting' });
  r.feed.heard('turn', 'c', {});
  for (const id of ['a', 'b', 'c']) r.feed.forget(id);
  assert.deepEqual(r.kinds(), []);
  r.chats.set('a', false);
  r.feed.heard('turn', 'a', {});
  assert.equal(r.feed.outcomes.size, 0);
});

test('clearing a saved unread mark after a restart still clears the outcome', () => {
  const r = rig();
  r.feed.heard('turn', 'a', {});
  const again = rig({ file: r.file });
  again.chats.set('a', { title: 'Alpha', unread: true });
  again.feed.list();
  again.feed.chatChanged('a', { meta: { unread: false } });
  assert.deepEqual(again.kinds(), []);
});
