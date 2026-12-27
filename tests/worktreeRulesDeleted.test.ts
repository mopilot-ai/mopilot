// Deleted chats and the worktree cleanup rules over a restart: main's real chat store, deletion, chat list and IPC on the same files, with the agents' own sessions beside them. Temporary repositories and roots only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { DAY, world } from './support/worktree-rules.ts';

const require = createRequire(import.meta.url);
const ipc = require('../electron/app/ipc/worktreeRules.cjs');
const { processFolders } = require('../electron/platform/worktreeRulesHost.cjs');
const { ChatsStore, toRendererSegment } = require('../electron/platform/chats.cjs');
const { ChatDeletion } = require('../electron/session/chatDeletion.cjs');
const { AutoArchive } = require('../electron/session/autoArchive.cjs');
const { clock, installClock } = require('../electron/platform/ports/clock.cjs');

const RULES = [{ merged: true }, { empty: true }, { deletedChat: true }, { unusedDays: 7 }];
const id = (p: string) => path.basename(path.dirname(p));
const seg = (kind: string, nativeId: string) => ({ kind, nativeId });
const ruleOf = (rules: object) =>
  ({ merged: 'merged', empty: 'empty', deletedChat: 'deletedChat', unusedDays: 'unused' })[Object.keys(rules)[0]]!;

function app(t: any) {
  const w = world(t);
  const later = Date.now() + 9 * DAY;
  const previous = installClock({
    ...clock,
    now: () => later,
    setTimeout: (() => ({ unref: () => 0 })) as any,
    clearTimeout: () => {},
  });
  t.after(() => installClock(previous));
  /** What each agent keeps, by session: it is there again after a restart. */
  const agents: Record<string, Map<string, { cwd: string; at: number }>> = {
    codex: new Map(),
    claude: new Map(),
  };
  const refuses = new Set<string>();
  /** Agents that don't answer when asked for their chats. */
  const silent = new Set<string>();
  /** Chats with a turn under way. */
  const working = new Set<string>();
  const ledger = path.join(w.home, 'main', 'worktree-rules.json');
  /** Main as it starts, its deletion memory empty; `released`: a version before the rules, which kept no ledger. */
  const start = ({ released = false } = {}) => {
    const chats = new ChatsStore(path.join(w.home, 'chats'), {
      legacyMirror: false,
    });
    const remove = (family: string) => async (target: any) => {
      if (refuses.has(target.key)) throw new Error('no app server');
      agents[family].delete(target.key);
    };
    const chatDeletion = new ChatDeletion({
      store: chats,
      remove: { codex: remove('codex'), claude: remove('claude') },
      broadcast: () => undefined,
    });
    const state = {
      goalStatus: () => null,
      has: (chat: string) => working.has(chat),
      get: () => ({ rev: 0, turn: 'running', queue: [], approvals: [], pendingSwitch: null }),
      all: () => [...working],
    };
    const list = (family: string) => async () => {
      if (silent.has(family)) throw new Error('no app server');
      return [...agents[family]].map(([key, s]) => ({ key, ...s }));
    };
    const live: any = {
      chats,
      chatDeletion,
      controller: { state },
      autoArchive: new AutoArchive({
        chats,
        state,
        days: () => null,
        sources: { codex: list('codex'), claude: list('claude') },
      } as any),
      chatFolderOf: async (chat: string) => {
        const key = toRendererSegment(chats.record(chat).segments.at(-1)).nativeId;
        return (agents.codex.get(key) ?? agents.claude.get(key))?.cwd ?? null;
      },
    };
    const handlers: Record<string, (...args: any[]) => any> = {};
    if (!released)
      ipc.register(
        { handle: (name: string, fn: any) => (handlers[name] = fn) },
        {
          app: { getPath: () => path.join(w.home, 'main') },
          live,
          readState: () => ({ prefs: { worktreeRoot: w.root } }),
          broadcastAll: () => {},
          viewedBy: new Map(),
          webContents: { fromId: () => null },
          BrowserWindow: { getFocusedWindow: () => null },
        },
      );
    const found = async (rules: object) =>
      (await handlers['worktreeRules:preview']({}, rules)).map((i: any) => `${id(i.path)} ${i.rule}`).sort();
    const commit = (chat: string, ...segments: object[]) => chats.commit({ ...chats.record(chat), segments });
    return { chats, chatDeletion, found, commit };
  };
  return { w, later, agents, refuses, silent, working, ledger, start };
}

const unread = async () => !(await processFolders());

test('a deleted chat stays deleted after a restart: it neither stops the rules nor counts as a use', async (t) => {
  if (await unread()) return;
  const a = app(t);
  const add = async () => (await a.w.add()).path;
  const [pinned, archived, old] = [await add(), await add(), await add()];
  a.agents.codex
    .set('pinned', { cwd: pinned, at: a.later })
    .set('archived', { cwd: archived, at: a.later })
    .set('old', { cwd: old, at: 1 });
  const first = a.start();
  for (const chat of ['pinned', 'archived']) first.commit(chat, seg('codex', chat));
  first.chats.patchMeta('pinned', { pinned: true });
  first.chats.patchMeta('archived', { archived: a.later });
  await first.chatDeletion.delete('pinned');
  await first.chatDeletion.delete('archived');
  const all = [`${id(pinned)} deletedChat`, `${id(archived)} deletedChat`].sort();
  assert.deepEqual(await first.found({ deletedChat: true }), all);
  const again = a.start();
  assert.deepEqual([...again.chats.records.keys()].sort(), ['archived', 'pinned']);
  assert.equal(again.chatDeletion.isDeleted('pinned'), false);
  assert.deepEqual(await again.found({ deletedChat: true }), all);
  assert.deepEqual(await again.found({ unusedDays: 7 }), [pinned, archived, old].map((p) => `${id(p)} unused`).sort());
});

test('a pinned, snoozed or goal-holding chat that an earlier version deleted does not stop the rules', async (t) => {
  if (await unread()) return;
  const marks = (later: number) => ({
    pinned: { pinned: true },
    snoozed: { snooze: { until: later + DAY, at: 1, back: null } },
    goal: { goalHeld: { condition: 'done', at: 1 } },
  });
  for (const damaged of [false, true]) {
    const a = app(t);
    const of = marks(a.later);
    const before = a.start({ released: !damaged });
    for (const [chat, meta] of Object.entries(of)) {
      a.agents.codex.set(chat, { cwd: (await a.w.add()).path, at: 1 });
      before.commit(chat, seg('codex', chat));
      assert.ok(before.chats.patchMeta(chat, meta));
      await before.chatDeletion.delete(chat);
    }
    assert.equal(a.agents.codex.size, 0);
    assert.equal(fs.existsSync(a.ledger), damaged);
    if (damaged) fs.writeFileSync(a.ledger, fs.readFileSync(a.ledger, 'utf8').slice(0, -9));
    const now = a.start();
    for (const chat of Object.keys(of)) assert.ok(now.chats.records.has(chat), 'its record stays on disk');
    const counts: number[] = [];
    for (const rules of RULES) counts.push((await now.found(rules)).length);
    // no one can say which worktrees they worked in, so "Chat deleted" takes none and the others go by themselves
    assert.deepEqual(counts, [0, 3, 0, 3], damaged ? 'a damaged ledger' : 'no ledger');
  }
});

test('a chat whose later session outlived its deletion is there again: its worktree is kept', async (t) => {
  if (await unread()) return;
  const a = app(t);
  const [wt, other] = [(await a.w.add()).path, (await a.w.add()).path];
  // it started on Claude Code and went on to Codex, whose deletion fails
  a.agents.claude.set('claude:one', { cwd: wt, at: 1 });
  a.agents.codex.set('two', { cwd: wt, at: 1 });
  a.refuses.add('two');
  const first = a.start();
  first.commit('claude:one', seg('claude', 'one'), seg('codex', 'two'));
  first.chats.patchMeta('claude:one', { pinned: true });
  await first.chatDeletion.delete('claude:one');
  assert.deepEqual([a.agents.claude.size, a.agents.codex.size], [0, 1]);
  const taken = [`${id(wt)} deletedChat`];
  assert.deepEqual(await first.found({ deletedChat: true }), taken, 'deleted for as long as this process runs');
  for (const rules of RULES) assert.equal((await a.start().found(rules)).join().includes(id(wt)), false, JSON.stringify(rules));
  // an agent that doesn't answer says nothing of it: the worktrees it was seen in stay, and the others can go
  a.silent.add('codex');
  for (const rules of RULES)
    assert.deepEqual(
      await a.start().found(rules),
      'empty' in rules || 'unusedDays' in rules ? [`${id(other)} ${ruleOf(rules)}`] : [],
      ruleOf(rules),
    );
  a.silent.clear();
  // a turn under way in it, whatever its agent lists
  a.agents.codex.delete('two');
  a.working.add('claude:one');
  await assert.rejects(a.start().found({ deletedChat: true }), /Can't tell where/);
  a.working.clear();
  // back in another folder, it is not the deleted chat of the one it was seen in
  a.agents.codex.set('two', { cwd: other, at: 1 });
  assert.deepEqual(await a.start().found({ deletedChat: true }), []);
  // and once no agent lists it, it is deleted after all, in both it was seen in
  a.agents.codex.delete('two');
  assert.deepEqual(await a.start().found({ deletedChat: true }), [...taken, `${id(other)} deletedChat`].sort());
});
