// The worktree cleanup rules in the app: every chat as the rules see it, what keeps one, the computer's processes and battery, the IPC and the deletion and turn hooks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { ruleChats } = require('../electron/app/worktreeRulesChats.cjs');
const ipc = require('../electron/app/ipc/worktreeRules.cjs');
const gitPlatform = require('../electron/platform/git.cjs');
const { processFolders, batteryLow } = require('../electron/platform/worktreeRulesHost.cjs');
const { ChatsStore } = require('../electron/platform/chats.cjs');
const { ChatDeletion } = require('../electron/session/chatDeletion.cjs');
const { chatFolderGuard } = require('../electron/session/chatFolderGuard.cjs');
const { clock, installClock } = require('../electron/platform/ports/clock.cjs');

const idle = { turn: 'idle', queue: [], approvals: [], pendingSwitch: null };
const records = (of: Record<string, any>) => new Map(Object.entries(of).map(([id, r]) => [id, { segments: [], meta: {}, ...r }]));

function liveOf(chats: Record<string, any>, { folders = {} as Record<string, string | null> } = {}) {
  const map = records(chats);
  const states: Record<string, any> = {};
  const listed: any[] = [{ key: 'native-only', at: 5, cwd: '/w/native' }];
  const live: any = {
    chats: { records: map, newer: new Set(), unreadable: new Set(), isDeleted: (id: string) => id === 'gone' },
    controller: {
      state: {
        goalStatus: (id: string) => (id === 'goal' ? { status: 'active' } : null),
        has: (id: string) => !!states[id],
        get: (id: string) => states[id],
        all: () => Object.keys(states),
      },
    },
    chatFolderOf: async (id: string) => (id in folders ? folders[id] : `/w/${id}`),
    autoArchive: {
      o: {
        sources: {
          codex: async () => listed,
          claude: async () => [{ key: 'claude:x', at: NaN }],
          acp: async () => {
            throw new Error('not installed');
          },
        },
      },
      candidates: (keys: string[]) => new Set([...keys, ...map.keys()]),
      lastActive: (id: string, at: Map<string, number>) => at.get(id) ?? null,
    },
  };
  return { live, states, listed };
}

test('each chat is held by a pin, a snooze, a goal, a schedule, a window or anything under way', async () => {
  const { live, states } = liveOf(
    {
      idle: {},
      pinned: { meta: { pinned: true } },
      snoozed: { meta: { snooze: { until: Date.now() + 9e7, at: 1, back: null } } },
      goalMeta: { meta: { goalHeld: { at: 1 } } },
      goal: {},
      scheduled: {},
      shown: {},
      running: {},
      queued: {},
      asking: {},
      switching: {},
      loaded: {},
      brief: {},
      dependant: {},
      extra: { meta: { config: { additionalDirectories: ['/w/more', 7] } } },
      archived: { meta: { archived: 40, activeAt: 90 } },
      archivedOnly: { meta: { archived: 40 } },
      gone: { segments: [{ kind: 'codex', nativeId: 'gone' }] },
      momo: { meta: { momo: 'home' } },
      bare: {},
    },
    { folders: { bare: null, gone: null } },
  );
  Object.assign(states, {
    running: { ...idle, turn: 'running' },
    queued: { ...idle, queue: [1] },
    asking: { ...idle, approvals: [1] },
    switching: { ...idle, pendingSwitch: {} },
    loaded: idle,
    unlisted: { ...idle, turn: 'running' },
  });
  live.scheduler = { list: async () => [{ target_thread_id: 'scheduled' }] };
  live.orchestrator = { journal: { data: { dependants: { dependant: ['x'] }, queue: [{ chatId: 'brief' }] } } };
  const found = await ruleChats({ live, shown: (id: string) => id === 'shown' });
  const held = found
    .filter((c: any) => c.held)
    .map((c: any) => c.id)
    .sort();
  assert.deepEqual(held, [
    'asking',
    'brief',
    'dependant',
    'goal',
    'goalMeta',
    'pinned',
    'queued',
    'running',
    'scheduled',
    'shown',
    'snoozed',
    'switching',
    'unlisted',
  ]);
  const by = Object.fromEntries(found.map((c: any) => [c.id, c]));
  assert.deepEqual(by.extra.folders, ['/w/extra', '/w/more']);
  assert.equal(by.archived.usedAt, 90);
  assert.equal(by.archivedOnly.usedAt, 40);
  assert.equal(by.idle.usedAt, null);
  assert.equal(by['native-only'].usedAt, 5);
  assert.equal(by.bare, undefined);
  assert.equal(by.momo, undefined);
});

test('nothing is known when a part of main is missing, a record cannot be read or a started chat has no folder', async () => {
  const shown = () => false;
  for (const part of ['chats', 'controller', 'chatFolderOf', 'autoArchive']) {
    const { live } = liveOf({});
    delete live[part];
    await assert.rejects(ruleChats({ live, shown }), /aren't loaded/, part);
  }
  for (const part of ['newer', 'unreadable']) {
    const { live } = liveOf({ a: {} });
    live.chats[part].add('a');
    await assert.rejects(ruleChats({ live, shown }), /can't be read/, part);
  }
  const unread = liveOf({}, { folders: { r: null } });
  unread.states.r = { ...idle, turn: 'running' };
  await assert.rejects(ruleChats({ live: unread.live, shown }), /\u201cUntitled chat\u201d works\. Archive it/);
  const started = { segments: [{ kind: 'acp:x', nativeId: 'a' }] };
  const { live } = liveOf({ a: started }, { folders: { a: null } });
  await assert.rejects(ruleChats({ live, shown }), /Archive it/);
  const lost = liveOf({ a: { ...started, meta: { title: 'A very long title that does not fit on a line' } } });
  lost.live.chatFolderOf = async () => {
    throw new Error('transcript gone');
  };
  await assert.rejects(ruleChats({ live: lost.live, shown }), /\u201cA very long title that \u2026\u201d/);
});

test("lsof's escapes are read back, and it is asked in a UTF-8 locale", async (t) => {
  const escaped = async () => `p${process.pid}\nfcwd\nn/w/\\xe4\\xb8\\xad a\\\\b\\tc\n`;
  assert.deepEqual(await processFolders({ platform: 'darwin', run: escaped }), ['/w/\u4e2d a\\b\tc']);
  const childProcess = require('node:child_process');
  let env: any;
  t.mock.method(childProcess, 'execFile', (_f: string, _a: string[], options: any, done: any) => {
    env = options.env;
    done(null, `p${process.pid}\nn/x\n`);
  });
  assert.deepEqual(await processFolders({ platform: 'darwin' }), ['/x']);
  assert.equal(env.LC_ALL, 'en_US.UTF-8');
});

test('the folders processes work in, and unreadable when this process is not among them', async () => {
  const lsof = async () => `p1\nfcwd\nn/a\np${process.pid}\nfcwd\nn/b\n`;
  assert.deepEqual(await processFolders({ platform: 'darwin', run: lsof }), ['/a', '/b']);
  assert.equal(await processFolders({ platform: 'darwin', run: async () => '' }), null);
  assert.equal(await processFolders({ platform: 'win32' }), null);
  const io = {
    readdir: async () => ['1', String(process.pid), 'self'],
    readlink: async (p: string) => {
      if (p === '/proc/1/cwd') throw new Error('EACCES');
      return '/here';
    },
  };
  assert.deepEqual(await processFolders({ platform: 'linux', io }), ['/here']);
  assert.equal(await processFolders({ platform: 'linux', io: { ...io, readdir: async () => ['2'] } }), null);
  const broken = {
    ...io,
    readdir: async () => {
      throw new Error('no /proc');
    },
  };
  assert.equal(await processFolders({ platform: 'linux', io: broken }), null);
  // the real read, on the platform the tests run on
  const real = await processFolders();
  assert.ok(real === null || real.includes(process.cwd()));
});

test('the battery is low under 20 percent unplugged, or when its level cannot be read', async () => {
  const on = () => true;
  const pm = (text: string) => ({ platform: 'darwin', run: async () => text });
  assert.equal(await batteryLow(() => false), false);
  assert.equal(await batteryLow(on, pm("Now drawing from 'Battery Power'\n -InternalBattery-0 19%; discharging")), true);
  assert.equal(await batteryLow(on, pm(' -InternalBattery-0 20%; discharging')), false);
  assert.equal(await batteryLow(on, pm('')), true);
  const linux = (read: () => Promise<string>) => ({ platform: 'linux', io: { readFile: read } });
  assert.equal(
    await batteryLow(
      on,
      linux(async () => '55\n'),
    ),
    false,
  );
  assert.equal(
    await batteryLow(
      on,
      linux(async () => ''),
    ),
    true,
  );
  assert.equal(
    await batteryLow(
      on,
      linux(async () => {
        throw new Error('no battery file');
      }),
    ),
    true,
  );
  assert.equal(await batteryLow(on, { platform: 'win32' }), true);
  assert.equal(typeof (await batteryLow(on)), 'boolean');
});

test('the IPC previews and runs over the live chats, notes a deleted chat and reports what a chat lost', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wtrules-ipc-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const at = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd }).toString();
  const repo = path.join(home, 'demo');
  fs.mkdirSync(repo);
  at(repo, 'init', '--quiet', '--initial-branch=main');
  at(repo, 'commit', '--quiet', '--allow-empty', '-m', 'first');
  const root = path.join(home, 'trees');
  const wt = (await gitPlatform.worktreeAdd(repo, { root })).worktree as string;
  const sent: string[] = [];
  const patched: any[] = [];
  const timers: (() => void)[] = [];
  let now = Date.now() + 2 * 3_600_000;
  const previous = installClock({
    ...clock,
    now: () => now,
    setTimeout: ((fn: () => void) => (timers.push(fn), { unref: () => timers.length })) as any,
    clearTimeout: () => {},
  });
  t.after(() => installClock(previous));
  const { live } = liveOf({ a: {} }, { folders: { a: wt, 'native-only': '/nowhere' } });
  live.chats.patchMeta = (id: string, patch: any) => (patched.push([id, patch]), true);
  live.chatDeletion = {};
  const handlers: Record<string, (...args: any[]) => any> = {};
  const quits: (() => void)[] = [];
  let focused = true;
  let away = 0;
  let battery = false;
  ipc.register(
    { handle: (name: string, fn: any) => (handlers[name] = fn) },
    {
      app: { getPath: () => path.join(home, 'data'), on: (_n: string, fn: () => void) => quits.push(fn) },
      live,
      readState: () => ({ prefs: { worktreeRoot: root, worktreeRules: { empty: true } } }),
      broadcastAll: (channel: string) => sent.push(channel),
      viewedBy: new Map(),
      webContents: { fromId: () => null },
      BrowserWindow: { getFocusedWindow: () => (focused ? {} : null) },
    },
    { power: () => ({ getSystemIdleTime: () => away, isOnBatteryPower: () => battery }) },
  );
  const call = (name: string, ...args: unknown[]) => handlers[`worktreeRules:${name}`]({}, ...args);
  if (!(await processFolders())) return;
  const items = await call('preview', { empty: true });
  assert.deepEqual(
    items.map((i: any) => i.path),
    [wt],
  );
  assert.deepEqual(await call('run', { empty: true }, 'not a list'), []);
  assert.equal(await call('cleaned', 7), null);
  // deleted chats: the worktree is noted while its folder still reads
  await live.chatDeletion.beforeDelete('a');
  await live.chatDeletion.beforeDelete('native-only');
  const folderOf = live.chatFolderOf;
  live.chatFolderOf = async () => null;
  await live.chatDeletion.beforeDelete('a');
  live.chatFolderOf = async () => {
    throw new Error('unreadable');
  };
  await live.chatDeletion.beforeDelete('a');
  live.chatFolderOf = folderOf;
  assert.equal((await call('preview', { deletedChat: true })).length, 0, 'the chat that was noted is not deleted');
  const isDeleted = live.chats.isDeleted;
  live.chats.isDeleted = () => true;
  assert.equal((await call('preview', { deletedChat: true })).length, 1);
  live.chats.isDeleted = isDeleted;
  // the hourly run: not while someone is at the computer, then once they are away
  now += 2 * 3_600_000;
  await live.worktreeRules.tick();
  assert.equal(fs.existsSync(wt), true);
  away = 61;
  live.controller.state.all = () => ['r'];
  live.controller.state.get = () => ({ ...idle, turn: 'running' });
  await live.worktreeRules.tick();
  assert.equal(fs.existsSync(wt), true);
  live.controller.state.all = () => [];
  focused = false;
  battery = false;
  live.chats.patchMeta = () => false;
  await live.worktreeRules.tick();
  assert.equal(fs.existsSync(wt), true, 'its project could not be noted on the chat');
  live.chats.patchMeta = (id: string, patch: any) => (patched.push([id, patch]), true);
  now += 2 * 3_600_000;
  assert.equal((await call('run', { empty: true }, [wt])).length, 1);
  assert.equal(fs.existsSync(wt), false);
  assert.deepEqual(patched, [['a', { worktreeOf: repo }]]);
  // with no power monitor, as outside Electron, a focused window means the app is not idle
  const other: any = { ...liveOf({}).live, chatDeletion: {} };
  ipc.register(
    { handle: () => {} },
    {
      app: { getPath: () => path.join(home, 'data2') },
      live: other,
      readState: () => ({ prefs: { worktreeRoot: root, worktreeRules: { empty: true } } }),
      broadcastAll: () => {},
      viewedBy: new Map(),
      webContents: { fromId: () => null },
      BrowserWindow: { getFocusedWindow: () => ({}) },
    },
  );
  await other.worktreeRules.tick();
  assert.deepEqual(other.worktreeRules.removals(), []);
  assert.deepEqual(sent, ['worktreeRules:changed']);
  assert.equal((await call('log')).blocked, null);
  assert.equal((await call('log')).removals[0].reason, 'No commits or changes');
  assert.equal((await call('cleaned', 'a')).path, wt);
  quits[0]();
  assert.ok(timers.length);
});

test('a deletion waits for the note, and a failing note costs nothing', async () => {
  const order: string[] = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wtrules-del-'));
  const chats = new ChatsStore(dir, { legacyMirror: false });
  const remove = { claude: async () => void order.push('removed'), codex: async () => void order.push('removed'), acp: async () => {} };
  for (const fail of [false, true]) {
    const deletion = new ChatDeletion({ store: chats, remove, broadcast: () => undefined });
    deletion.beforeDelete = async () => {
      order.push('noted');
      if (fail) throw new Error('no folder');
    };
    await deletion.delete(`t${fail}`);
  }
  assert.deepEqual(order, ['noted', 'removed', 'noted', 'removed']);
});

test('a turn whose folder is being removed waits, then restores it', async () => {
  const order: string[] = [];
  let there = true;
  const store = { records: new Map([['c', { meta: { worktreeOf: '/repo' } }]]) };
  const guard = chatFolderGuard({
    chatProject: async () => '/wt/a/repo',
    state: () => null,
    chats: () => store,
    exists: () => there,
    restore: async () => (order.push('restore'), { ok: true, restored: false }),
    live: {
      worktreeRules: {
        settled: async (cwd: string) => {
          order.push(`settled ${cwd}`);
          there = false;
        },
      },
    },
  });
  await guard({ chatId: 'c' });
  assert.deepEqual(order, ['settled /wt/a/repo', 'restore']);
});
