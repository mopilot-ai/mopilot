// The cleanup rules with many chats: one whose session is gone, what is read once a run and what again before a removal, and what the ledger keeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { ALL, DAY, running, world } from './support/worktree-rules.ts';
import { NO_RULES } from '../shared/worktreeRules.mjs';

const require = createRequire(import.meta.url);
const git = require('../electron/platform/git.cjs');
const run = require('../electron/platform/gitRun.cjs').git;
const { ruleChats } = require('../electron/app/worktreeRulesChats.cjs');
const { createRules, JUDGES } = require('../electron/platform/worktreeRules.cjs');
const { createLedger } = require('../electron/platform/worktreeRulesRuns.cjs');

const codex = (nativeId: string, meta: object = {}) => ({ segments: [{ kind: 'codex', nativeId }], meta });
const idle = { turn: 'idle', queue: [], approvals: [], pendingSwitch: null, rev: 1 };

/** Main's parts as the chats' reader uses them, counting what it reads. */
function app(chats: Record<string, any>) {
  const records = new Map<string, any>(Object.entries(chats));
  const states: Record<string, any> = {};
  const listed: any[] = [];
  const folders: Record<string, string | null> = {};
  const reads: string[] = [];
  const counts = { lists: 0 };
  let failing = false;
  const live: any = {
    chats: { records, newer: new Set(), unreadable: new Set(), isDeleted: (id: string) => id.startsWith('deleted') },
    controller: {
      state: {
        goalStatus: () => null,
        has: (id: string) => !!states[id],
        get: (id: string) => states[id],
        all: () => Object.keys(states),
      },
    },
    chatFolderOf: async (id: string) => (reads.push(id), folders[id] ?? null),
    autoArchive: {
      o: {
        sources: {
          codex: async () => {
            counts.lists++;
            if (failing) throw new Error('no app server');
            return listed;
          },
        },
      },
      candidates: (keys: string[]) => new Set([...keys.filter((k) => records.has(k)), ...records.keys()]),
      lastActive: () => null,
    },
  };
  const read = (o: object = {}) => ruleChats({ live, shown: () => false, ...o });
  return { live, records, states, listed, folders, reads, counts, read, fail: (v: boolean) => (failing = v) };
}

test('a chat whose agent answers but no longer knows its session keeps nothing, unless something goes on in it', async () => {
  const a = app({
    bare: codex('bare'),
    restored: codex('restored', { activeAt: 70 }),
    archived: codex('archived', { archived: 40 }),
    seen: codex('seen'),
    switched: {
      segments: [
        { kind: 'codex', nativeId: 'first' },
        { kind: 'codex', nativeId: 'second' },
      ],
      meta: {},
    },
    extra: codex('extra', { config: { additionalDirectories: ['/w/more'] } }),
  });
  a.listed.push({ key: 'first', at: 90 });
  const used = new Map([['seen', 80]]);
  const by = Object.fromEntries((await a.read({ used })).map((c: any) => [c.id, c]));
  assert.deepEqual([by.bare.lost, by.bare.folders, by.bare.usedAt, by.bare.held], [true, [], null, false]);
  assert.equal(by.restored.usedAt, 70);
  assert.equal(by.archived.usedAt, 40);
  assert.equal(by.seen.usedAt, 80);
  assert.equal(by.switched.usedAt, 90);
  assert.deepEqual([by.extra.lost, by.extra.folders], [true, ['/w/more']]);
  // a mark on its record holds the worktree the ledger knows, and says nothing of the others
  a.records.set('bare', codex('bare', { pinned: true, title: 'Old' }));
  const pinned = (await a.read()).find((c: any) => c.id === 'bare');
  assert.deepEqual([pinned.lost, pinned.held], [true, true]);
  // open in a window, it may be under way somewhere, so the reason is said and nothing goes
  await assert.rejects(a.read({ shown: (id: string) => id === 'bare' }), /\u201cOld\u201d works\. Archive it/);
});

test('a chat whose agent could not be asked still stops the rules', async () => {
  const unasked = async (of: Record<string, any>, prepare: (a: ReturnType<typeof app>) => void = () => {}) => {
    const a = app(of);
    prepare(a);
    await assert.rejects(a.read(), /Archive it/);
  };
  // the list of its harness failed
  await unasked({ a: codex('a') }, (a) => a.fail(true));
  // the list names it, and only its folder does not read
  await unasked({ a: codex('a') }, (a) => a.listed.push({ key: 'a', at: 5 }));
  // no list of that kind of chat to ask
  await unasked({ a: { segments: [{ kind: 'terminal:shell', nativeId: 'a' }], meta: {} } });
  // an archived one is left out, as before
  const a = app({ a: codex('a', { archived: 40 }) });
  a.fail(true);
  assert.deepEqual(await a.read(), []);
});

test('a session is read once a run; what can change is read again', async (t) => {
  const a = app({ named: codex('named'), unnamed: codex('unnamed'), lost: codex('lost') });
  a.listed.push({ key: 'named', at: 5, cwd: '/w/named' }, { key: 'unnamed', at: 5 }, { key: 'loaded', at: 5, cwd: '/w/old' });
  a.records.set('loaded', codex('loaded'));
  a.states.loaded = { ...idle };
  a.folders.unnamed = '/w/unnamed';
  a.folders.loaded = '/w/loaded';
  const kept = {};
  const first = Object.fromEntries((await a.read({ kept })).map((c: any) => [c.id, c]));
  // the list names one; a loaded session says itself where it works; chatFolderOf is asked for the rest
  assert.deepEqual(a.reads.sort(), ['loaded', 'lost', 'unnamed']);
  assert.deepEqual(first.named.folders, ['/w/named']);
  assert.deepEqual(first.loaded.folders, ['/w/loaded']);
  a.reads.length = 0;
  await a.read({ kept });
  assert.deepEqual(a.reads, []);
  assert.equal(a.counts.lists, 1);
  // a turn ran in the loaded one since: that is a use now
  a.states.loaded.rev = 2;
  const again = (await a.read({ kept })).find((c: any) => c.id === 'loaded');
  assert.ok(again.usedAt > Date.now() - 60_000);
  // a chat that moved to another session, or a new one: read, and not taken for one the list answered about
  delete a.folders.unnamed;
  a.records.set('unnamed', codex('moved'));
  await assert.rejects(a.read({ kept }), /Archive it/);
  a.folders.unnamed = '/w/moved';
  // the failed read is kept while the chat is idle, and tried again once it is held
  await assert.rejects(a.read({ kept }), /Archive it/);
  a.records.set('unnamed', codex('moved', { pinned: true }));
  const moved = (await a.read({ kept })).find((c: any) => c.id === 'unnamed');
  assert.deepEqual(moved.folders, ['/w/moved']);
  a.records.set('new', codex('new'));
  await assert.rejects(a.read({ kept }), /Archive it/);
});

test('a loaded session with no folder of its own goes by its list', async () => {
  const a = app({ a: codex('a') });
  a.listed.push({ key: 'a', at: 5, cwd: '/w/listed' });
  a.states.a = { ...idle };
  assert.deepEqual((await a.read())[0].folders, ['/w/listed']);
  a.live.chatFolderOf = async () => {
    throw new Error('gone');
  };
  assert.deepEqual((await a.read())[0].folders, ['/w/listed']);
});

test('a lost chat the ledger saw in a worktree counts as being there; a recent one stops "Not used for"', async (t) => {
  const w = world(t);
  const wt = await w.merged('one.txt');
  const other = await w.merged('two.txt');
  w.state.chats = [w.chat('a', wt.path)];
  const { runs } = running(w);
  await runs.preview(ALL);
  const lost = (usedAt: number | null) => ({ id: 'a', folders: [], held: false, deleted: false, usedAt, lost: true });
  w.state.chats = [lost(null)];
  w.state.deleted.add('gone');
  w.ledger.noteChats(git.canonical(wt.path), ['gone']);
  // not "Chat deleted": the lost chat is still there
  assert.deepEqual(await w.found({ ...NO_RULES, deletedChat: true }), {});
  w.state.now += 8 * DAY;
  // its own last use unknown, the worktree it was in is not taken for unused; the other one is
  assert.deepEqual(await w.found({ ...NO_RULES, unusedDays: 7 }), { [other.path]: 'unused' });
  w.state.chats = [lost(w.state.now - DAY)];
  assert.deepEqual(await w.found({ ...NO_RULES, unusedDays: 7 }), {}, 'used within the days: no worktree goes by this rule');
  assert.equal((await w.rules.survey(w.root, ALL)).length, 2, 'the other rules are not touched');
  w.state.chats = [lost(w.state.now - 30 * DAY)];
  assert.deepEqual(await w.found({ ...NO_RULES, unusedDays: 7 }), { [other.path]: 'unused', [wt.path]: 'unused' });
  // removed: its project was saved and it gets its note
  const removed = await runs.run({ ...NO_RULES, merged: true }, null);
  assert.deepEqual(removed.find((i: any) => i.path === wt.path).chats, ['a']);
  assert.equal(runs.cleaned('a').path, wt.path);
});

test('a survey judges a few at a time and reads the chats once; a removal reads them once more, a wait does not', async (t) => {
  const w = world(t);
  for (let i = 0; i < JUDGES + 2; i++) await w.merged(`${i}.txt`);
  let active = 0;
  let most = 0;
  let busy = 1;
  const given: object[] = [];
  let first = '';
  let release!: () => void;
  const together = new Promise<void>((r) => (release = r));
  const late = setTimeout(() => release(), 60_000);
  t.after(() => clearTimeout(late));
  const rules = createRules({
    list: async (r: string) => git.listWorktrees(r, true),
    git: run,
    remove: git.removeWorktree,
    adopted: () => null,
    canonical: git.canonical,
    // held until that many are being judged at once (the timer only ends a run that never gets there)
    defaultBranch: async () => {
      most = Math.max(most, ++active);
      if (active === JUDGES) release();
      await together;
      active--;
      return 'main';
    },
    chats: async (kept: object) => (given.push(kept), []),
    processes: async () => (busy-- > 0 ? [first] : []),
    knownChats: () => [],
    noteChats: () => {},
    isDeleted: () => false,
    now: () => w.state.now,
    pause: async () => {},
  });
  first = git.listWorktrees(w.root, true)[0].path;
  const items = await rules.survey(w.root, ALL);
  assert.equal(items.length, JUDGES + 2);
  assert.equal(most, JUDGES);
  assert.equal(given.length, 1);
  busy = 1;
  assert.ok(await rules.remove(w.root, first, ALL, async () => {}));
  assert.equal(given.length, 2);
  assert.equal(given[0], given[1], 'what the survey read once is handed on');
  assert.equal(await rules.remove(w.root, first, ALL, async () => {}), null, 'it is gone');
  await rules.survey(w.root, ALL);
  assert.notEqual(given.at(-1), given[0], 'the next run reads anew');
});

test('an hourly look with no rule on reads the setting and nothing else', async (t) => {
  const w = world(t);
  const never = () => assert.fail('looked further');
  const { runs } = running(w, {
    idle: never,
    batteryLow: never,
    ledger: { data: never, save: never },
    rules: { survey: never },
    settings: () => ({ rules: NO_RULES }),
  });
  await runs.tick();
});

test('the ledger forgets worktrees that are gone, not those of a root that cannot be reached', async (t) => {
  const w = world(t);
  const wt = await w.merged();
  const gone = git.canonical(path.join(w.root, 'ab12', 'demo'));
  const away = git.canonical(path.join(w.home, 'unplugged', 'trees', 'ab12', 'demo'));
  for (const key of [gone, away]) w.ledger.noteChats(key, ['old']);
  w.state.chats = [w.chat('a', wt.path)];
  const { runs } = running(w);
  const seen = () => Object.keys(createLedger(path.join(w.home, 'data', 'rules.json')).data().seen).sort();
  await runs.preview(ALL);
  assert.deepEqual(seen(), [git.canonical(wt.path), away].sort());
  w.ledger.noteChats(gone, ['old']);
  await runs.run(ALL, []);
  assert.deepEqual(seen(), [git.canonical(wt.path), away].sort());
  w.ledger.used.set('a', 5);
  assert.equal(w.ledger.used.get('a'), 5);
  assert.ok(fs.existsSync(wt.path));
});
