// The Host wiring of the native-session discoverers and the Host's own folder rule (#5576, Phase 4, slice 2), over a fake adapter and over a fixture machine with the real folder rule. Temp fixtures only: nothing here reads the real ~/.claude.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import { createNativeDiscoverer } from '../host/src/native/discoverer.mjs';
import { createClaudeFamily } from '../host/src/claudeFamily.mjs';
import { createNativeIndex } from '../host/src/nativeIndex.mjs';
import { nativeSessionsFor } from '../host/src/nativeWiring.mjs';
import { createHostFs } from '../host/src/hostFs.mjs';
import { chatScopeOf } from '../host/src/chatScope.mjs';

const require = createRequire(import.meta.url);
const { createClaudeNativeSessions, encodeProject } = require('../electron/harness/claude/nativeSessions.cjs');

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let root: string;
let before: string | undefined;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'native-claude-')));
  before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = root;
});
afterEach(() => {
  if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = before;
  fs.rmSync(root, { recursive: true, force: true });
});
/** A transcript with the given last write; its content is junk on purpose: listing must not care. */
function transcript(project: string, n: number, mtime: number, content = 'not json at all\n{"torn":') {
  const dir = path.join(root, 'projects', project);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id(n)}.jsonl`);
  fs.writeFileSync(file, content);
  fs.utimesSync(file, mtime, mtime);
  return file;
}
const registry = (pid: number, doc: unknown) => {
  fs.mkdirSync(path.join(root, 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(root, 'sessions', `${pid}.json`), typeof doc === 'string' ? doc : JSON.stringify(doc));
};

// ---- the discoverer, with a fake capability ----

const fakeCap = (over: Record<string, any> = {}) => {
  const calls = { list: [] as any[], titles: [] as string[][], live: 0 };
  const cap = {
    family: 'claude' as const,
    sessions: [] as any[],
    truncated: false,
    found: new Map<string, any>(),
    liveMap: new Map<string, any>(),
    async list(o: any) {
      calls.list.push(o);
      return { sessions: cap.sessions, truncated: cap.truncated };
    },
    async titles(ids: string[]) {
      calls.titles.push(ids);
      return new Map(ids.map((i) => [i, cap.found.get(i) ?? {}]));
    },
    async live() {
      calls.live++;
      return cap.liveMap;
    },
    ...over,
  };
  return { cap, calls };
};
const row = (n: number, updatedAt = n * 10, over: object = {}) => ({ id: id(n), createdAt: 1, updatedAt, size: 1, ...over });
const scope = chatScopeOf(undefined)({ principal: () => ({ kind: 'desktop', fingerprint: 'f' }) });
const listedIn = (index: any) => index.page({ limit: 100 }, scope).chats;

test('the Host wiring is off without its switch; with it nothing is scanned until a client asks, a watch starts the timers and the last one to end rests them', async () => {
  const { cap, calls } = fakeCap();
  cap.sessions = [row(1)];
  cap.found.set(id(1), { title: 'x', folder: '/share/a/b' });
  const hostFs = { shares: async (p: string) => p.startsWith('/share'), roots: async () => ['/share'] };
  for (const env of [{}, { MOPILOT_HOST_NATIVE_SESSIONS: '0' }]) {
    const off = nativeSessionsFor({ env, caps: [cap], hostFs });
    assert.equal(off.option, undefined, 'no option: the protocol offers no native feature');
    off.close();
  }
  const index = createNativeIndex({});
  const ticks: unknown[] = [];
  const stops: unknown[] = [];
  const wired = nativeSessionsFor({
    env: { MOPILOT_HOST_NATIVE_SESSIONS: '1' },
    caps: [cap],
    hostFs,
    tune: { every: (fn: () => void) => (ticks.push(fn), {}), stopEvery: (t: unknown) => void stops.push(t) },
  })!;
  const consumer = wired.option!.attach(index);
  assert.equal(calls.list.length, 0, 'attaching scans nothing: no one has asked');
  assert.equal(index.size, 0);
  await consumer.demand();
  assert.equal(calls.list.length, 1);
  assert.deepEqual(await calls.list[0].roots(), ['/share'], 'the adapter looks for working folders only from what the Host shares');
  assert.deepEqual(consumer.notes(), [], 'nothing is wrong');
  assert.deepEqual(
    listedIn(index).map((c: any) => c.title),
    ['x'],
    'a folder under a shared root is placed there',
  );
  assert.equal(ticks.length, 0);
  const a = consumer.watching();
  const b = consumer.watching();
  assert.equal(ticks.length, 1, 'the first watcher starts the timers');
  a();
  a();
  assert.equal(stops.length, 0, 'one still watches');
  b();
  assert.equal(stops.length, 1, 'the last one to end rests them');
  consumer.watching()();
  assert.equal(ticks.length, 2);
  wired.close();
  wired.close();
});

test('the Host’s own rule for what it shares: real paths, this system’s case rules, denied folders, and a folder that is gone is judged where it was', async () => {
  const shared = path.join(root, 'shared');
  const denied = path.join(shared, 'host-data');
  fs.mkdirSync(path.join(shared, 'proj'), { recursive: true });
  fs.mkdirSync(denied);
  fs.mkdirSync(path.join(root, 'outside'));
  fs.symlinkSync(path.join(root, 'outside'), path.join(shared, 'link-out'));
  fs.symlinkSync(shared, path.join(root, 'alias'));
  const hostFs = createHostFs({ roots: [shared], denied: [denied] });
  assert.equal(await hostFs.shares(path.join(shared, 'proj')), true);
  assert.equal(await hostFs.shares(path.join(shared, 'proj', 'deleted', 'deeper')), true, 'gone, but where it was is inside');
  assert.equal(await hostFs.shares(path.join(root, 'outside')), false);
  assert.equal(await hostFs.shares(path.join(root, 'outside', 'gone')), false);
  assert.equal(await hostFs.shares(path.join(shared, 'link-out')), false, 'a link out of the folders is judged by where it leads');
  assert.equal(await hostFs.shares(path.join(root, 'alias', 'proj')), true, 'a link into them is inside');
  assert.equal(await hostFs.shares(path.join(shared, 'proj', '..', '..', 'outside')), false, 'a .. is resolved');
  assert.equal(await hostFs.shares(denied), false, 'a folder the Host denies is not shared, whatever the roots say');
  assert.equal(await hostFs.shares(path.join(denied, 'inside')), false);
  if (process.platform === 'darwin' || process.platform === 'win32')
    assert.equal(await hostFs.shares(path.join(shared, 'PROJ')), true, 'the case rules of this system');
  assert.equal(
    await createHostFs({ roots: [path.join(root, 'no-such-root')] }).shares(shared),
    false,
    'a root that does not exist bounds nothing',
  );
  assert.equal(await hostFs.shares('/'), false);
  assert.equal(await hostFs.shares('\0bad'), false, 'a path that cannot be judged is not shared');
});

test('end to end on a fixture machine with the Host’s real folder rule: files, registry and the Claude capability become native rows only inside what the Host shares', async () => {
  const shared = path.join(root, 'shared');
  const inside = path.join(shared, 'app');
  const outside = path.join(root, 'private');
  fs.mkdirSync(inside, { recursive: true });
  fs.mkdirSync(outside);
  const prompt = (text: string, cwd: string) => `${JSON.stringify({ type: 'user', cwd, message: { content: text } })}\n`;
  transcript(encodeProject(inside), 1, 5_000, prompt('title 1', inside));
  transcript(encodeProject(inside), 2, 6_000, prompt('title 2', inside));
  const outsideFile = transcript(encodeProject(outside), 3, 7_000, prompt('title 3', outside));
  if (process.getuid?.() !== 0) fs.chmodSync(outsideFile, 0o000); // listing and placing never open it
  transcript(encodeProject(inside), 4, 4_000);
  registry(process.pid, { pid: process.pid, sessionId: id(2), entrypoint: 'cli', status: 'busy' });
  const cap = createClaudeNativeSessions();
  const index = createNativeIndex({});
  const wired = nativeSessionsFor({ env: { MOPILOT_HOST_NATIVE_SESSIONS: '1' }, caps: [cap], hostFs: createHostFs({ roots: [shared] }) })!;
  const consumer = wired.option!.attach(index);
  await consumer.demand();
  assert.deepEqual(
    listedIn(index).map((c: any) => [c.chatId, c.title, c.state, c.app]),
    [
      [`native:claude:${id(2)}`, 'title 2', 'unknown', 'terminal'],
      [`native:claude:${id(1)}`, 'title 1', 'idle', undefined],
    ],
    'running is unknown with no way to verify the process; the session outside is not listed and the unreadable one has no folder',
  );
  fs.rmSync(path.join(root, 'projects', encodeProject(inside), `${id(1)}.jsonl`));
  wired.close();
});

test('equal last writes list in id order, and a system with no birth time dates a session by its last write', async () => {
  for (const n of [3, 1, 2]) transcript('-tie', n, 500);
  const { sessions } = await createClaudeNativeSessions().list();
  assert.deepEqual(
    sessions.map((s: any) => s.id),
    [1, 2, 3].map(id),
  );
  const noBirth = createClaudeNativeSessions({ stat: async () => ({ isFile: () => true, birthtimeMs: 0, mtimeMs: 777, size: 3 }) });
  assert.ok((await noBirth.list()).sessions.every((s: any) => s.createdAt === 777 && s.updatedAt === 777));
});

test('every shown field of a found session reaches its row, and a scan that cannot be applied is a failed scan', async () => {
  const { cap } = fakeCap();
  cap.sessions = [row(1), row(2), row(3)];
  cap.found.set(id(1), { title: 't', folder: '/f', folderMissing: true });
  cap.found.set(id(2), { format: 'unknown', app: 'desktop' });
  cap.liveMap.set(id(3), { app: null, busy: false });
  const index = createNativeIndex({});
  const said: string[] = [];
  await createNativeDiscoverer({ cap, index, report: (m) => void said.push(m) }).scan();
  const rows = Object.fromEntries(listedIn(index).map((c: any) => [c.chatId.slice(-1), c]));
  assert.equal(rows['1'].folderMissing, true);
  assert.equal(rows['2'].format, 'unknown');
  assert.equal(rows['2'].app, 'desktop', 'the app the agent says made it, when nothing runs it');
  assert.equal(rows['3'].state, 'idle');
  assert.equal('app' in rows['3'], false);
  const broken = createNativeDiscoverer({
    cap,
    index: {
      replace: () => {
        throw new Error('index closed');
      },
    },
    report: (m) => void said.push(m),
  });
  assert.equal(await broken.scan(), false);
  assert.match(said.at(-1)!, /index closed/);
});

test('the Claude family titles a session from the head of its transcript, and neither starts a session nor asks the SDK to do it', async () => {
  const sdk = async () => {
    throw new Error('the SDK is not asked');
  };
  const family = createClaudeFamily({ sdk } as any);
  transcript('-w', 1, 100, `${JSON.stringify({ type: 'user', cwd: '/w', message: { content: 'named' } })}\n`);
  await family.nativeSessions.list();
  const got = await family.nativeSessions.titles([id(1)]);
  assert.deepEqual(got.get(id(1)), { title: 'named', folder: '/w', folderMissing: true });
});
