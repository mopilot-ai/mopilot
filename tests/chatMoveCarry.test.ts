// What a move brings along to the new session: each turn's id and saved diff, the folders earlier turns ran in, a Codex goal, and what a Read only chat may not do in the new folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TO, world } from './support/chat-move-world.ts';

const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'move-claude-'));
process.env.CLAUDE_CONFIG_DIR = configDir;
const require = createRequire(import.meta.url);
const { register } = require('../electron/app/ipc/chatMove.cjs');
const { createLinkedClaudeFork, projectFolder } = require('../electron/harness/claude/linkedFork.cjs');
const { savedTurnChanges, TurnSnapshots } = require('../electron/session/turnSnapshots.cjs');
const { startNative } = require('../electron/session/switchStarted.cjs');
const { permissionParams } = require('../electron/harness/codexParams.cjs');
const { outgoingRequest } = require('../electron/harness/codexOutgoing.cjs');

test.after(() => fs.rmSync(configDir, { recursive: true, force: true }));

const DIFF = 'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-one\n+two\n';

/** main's IPC (electron/app/ipc/chatMove.cjs) over a world, as the app wires it. */
function ipc(w: any, live: object = {}, claude: object = {}) {
  const handlers: Record<string, any> = {};
  register(
    { handle: (name: string, fn: any) => (handlers[name] = fn), on() {} } as any,
    {
      live: {
        controller: { remote: {}, state: { get: () => w.session }, drain() {} },
        switchRunner: w.runner,
        chats: w.chats,
        claudeTurns: { registerSession() {} },
        ...live,
      },
      claude: { scheduled: () => false, chatMoved() {}, ...claude },
    } as any,
  );
  return (to: object = TO) => handlers['chats:move']({}, 'chat', to);
}

const tempDiffs = (t: any) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'move-diffs-'));
  const changes = savedTurnChanges(dir);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, changes };
};
const keep = (changes: any, key: string, turnId: string, diff: string) => {
  const turns = changes.turnsOf(key, true);
  turns[turnId] = diff;
  changes.store.write(key, turns);
};

test('a moved Claude Code chat keeps its message ids, so its saved diffs, bookmarks and reading place still find them', async (t) => {
  const old = '11111111-1111-4111-8111-111111111111';
  const prompt = '22222222-2222-4222-8222-222222222222';
  const reply = '33333333-3333-4333-8333-333333333333';
  const from = path.join(configDir, 'projects', await projectFolder('/work/alpha'));
  fs.mkdirSync(from, { recursive: true });
  const source = path.join(from, `${old}.jsonl`);
  const entry = (type: string, uuid: string, parentUuid: string | null, at: number) => ({
    type,
    uuid,
    parentUuid,
    sessionId: old,
    cwd: '/work/alpha',
    timestamp: `2026-01-01T00:00:0${at}.000Z`,
    message: { role: type, content: [{ type: 'text', text: type }] },
  });
  fs.writeFileSync(source, [entry('user', prompt, null, 0), entry('assistant', reply, prompt, 1)].map((r) => JSON.stringify(r)).join('\n'));
  const forkLinkedSession = createLinkedClaudeFork({
    sdk: () => import('@anthropic-ai/claude-agent-sdk'),
    findTranscript: async () => source,
  });
  const w = world(t, 'claude', { turns: 1 });
  w.chats.commit({ ...w.record(), segments: [{ ...w.record().segments[0], nativeId: old }] });
  const bookmarks = [JSON.stringify([prompt, 0])];
  w.chats.patchMeta('chat', { navigationBookmarks: bookmarks, readingPlace: { message: bookmarks[0], last: bookmarks[0] } });
  const { dir, changes } = tempDiffs(t);
  keep(changes, `claude:${old}`, prompt, DIFF);

  const move = ipc(w, { codex: { turnChanges: changes } }, { forkLinkedSession });
  assert.deepEqual(await move(), { ok: true });

  const made = w.record().segments.at(-1).nativeId;
  assert.notEqual(made, old);
  const copy = fs
    .readFileSync(path.join(configDir, 'projects', await projectFolder(TO.cwd), `${made}.jsonl`), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((r) => r.type === 'user' || r.type === 'assistant');
  assert.deepEqual(
    copy.map((r) => [r.uuid, r.parentUuid, r.sessionId, r.cwd]),
    [
      [prompt, null, made, TO.cwd],
      [reply, prompt, made, TO.cwd],
    ],
  );
  // the card of the turn reads its diff under the new session, also after a restart
  changes.flush();
  const snapshots = new TurnSnapshots({ changes: savedTurnChanges(dir), state: {} });
  assert.deepEqual(snapshots.savedDiffs(`claude:${made}`, [`h-${prompt}`]), { [`h-${prompt}`]: DIFF });
  assert.deepEqual(w.record().meta.navigationBookmarks, bookmarks);
});

test("a moved Codex chat's copy takes the saved diffs, one still being read included, and a turn without any takes none", async (t) => {
  const w = world(t);
  const { changes } = tempDiffs(t);
  keep(changes, 'old', 't1', DIFF);
  // the last turn's diff is read after the turn ended: the move waits for it
  let done: () => void = () => {};
  changes.finishing.add({
    threadId: 'old',
    done: new Promise<void>((r) => (done = r)).then(() => keep(changes, 'old', 't2', `late ${DIFF}`)),
  });
  changes.finishing.add({ threadId: 'another', done: new Promise(() => {}) });
  setImmediate(done);
  const move = ipc(w, { codex: { turnChanges: changes, fork: async () => ({ thread: { id: 'x2' } }) } });
  assert.deepEqual(await move(), { ok: true });
  assert.equal(changes.saved('x2', 't1'), DIFF);
  assert.equal(changes.saved('x2', 't2'), `late ${DIFF}`);

  const none = world(t);
  const bare = tempDiffs(t).changes;
  assert.deepEqual(await ipc(none, { codex: { turnChanges: bare, fork: async () => ({ thread: { id: 'x3' } }) } })(), { ok: true });
  assert.equal(bare.saved('x3', 't1'), undefined);
});

test('the record keeps the folder the turns so far ran in, and each later move adds the one it left', async (t) => {
  const w = world(t, 'codex', { copy: { codex: async () => 'copied' } });
  const before = Date.now();
  await w.mover.move('chat', TO);
  await w.mover.move('chat', { ...TO, cwd: path.parse(TO.cwd).root });
  const ran = w.record().meta.movedTo.ran;
  assert.deepEqual(
    ran.map((r: any) => r.cwd),
    ['/work/alpha', TO.cwd],
  );
  assert.ok(ran[0].until >= before && ran[1].until >= ran[0].until);
});

test('a Codex goal goes into the copy without carrying on by itself', async (t) => {
  const w = world(t);
  const forks: any[] = [];
  const move = ipc(w, { codex: { fork: async (p: any) => (forks.push(p), { thread: { id: 'x2' } }) } });
  assert.deepEqual(await move(), { ok: true });
  assert.deepEqual(forks, [{ threadId: 'old', cwd: TO.cwd, deferGoalContinuation: true, trustFolder: true }]);
});

test('a chat that would need a new Codex session keeps its place while it has an unfinished goal', async (t) => {
  const back = (w: any) => {
    const [seg] = w.record().segments;
    const at = (kind: string, nativeId: string, start: number, count: number | null) => ({ ...seg, kind, nativeId, start, count });
    w.chats.commit({ ...w.record(), segments: [at('codex', 'old', 0, 1), at('acp:kimi', 'k', 1, 0), at('codex', 'old', 1, null)] });
  };
  const moveWith = async (answer: () => Promise<any>) => {
    const w = world(t);
    back(w);
    const asked: any[] = [];
    const out = await ipc(w, { codex: { request: async (m: string, p: any) => (asked.push([m, p]), answer()) } })();
    assert.deepEqual(asked, [['thread/goal/get', { threadId: 'old' }]]);
    return { out, started: w.log.some(([name]) => name === 'start') };
  };
  assert.deepEqual(await moveWith(async () => ({ goal: { status: 'paused' } })), {
    out: { ok: false, error: 'Clear the goal first' },
    started: false,
  });
  // a mover nobody told how to read goals takes the chat to have none
  const untold = world(t, 'codex', { turns: 0 });
  assert.deepEqual(await untold.mover.move('chat', TO), { ok: true });
  // none, one that is done, and a Codex that keeps no goals
  for (const answer of [
    async () => ({ goal: null }),
    async () => ({ goal: { status: 'complete' } }),
    () => Promise.reject(new Error('no')),
  ])
    assert.deepEqual(await moveWith(answer), { out: { ok: true }, started: true });
});

test('a Read only chat does not make the new folder trusted, by a copy or by a new session', async (t) => {
  const adapter = { server: { threadConfig: null }, threadProvider: () => null, keptProviders: () => ({}), userTrust: {}, tools: null };
  /** what Codex gets of a request of the app */
  const sent = (method: string, params: object) => outgoingRequest(adapter, { id: 1, method, params }, false, () => {}).params;
  const forkOf = async (config: object | null, prefs: object) => {
    const w = world(t, 'codex', { runner: { prefs: () => prefs, permissionParams } });
    w.chats.patchMeta('chat', { config });
    const forks: any[] = [];
    await ipc(w, { codex: { fork: async (p: any) => (forks.push(p), { thread: { id: 'x2' } }) } })();
    return sent('thread/fork', forks[0]);
  };
  for (const [config, prefs] of [
    [{ permission: 'read-only' }, { permission: 'default' }],
    [{ permission: 'plan', planBasePermission: 'read-only' }, {}],
    [null, { permission: 'read-only' }],
  ] as const) {
    const fork = await forkOf(config, prefs);
    assert.equal(fork.sandbox, 'read-only');
    assert.equal(fork.config?.projects, undefined);
  }
  const writing = await forkOf({ permission: 'default' }, { permission: 'read-only' });
  assert.equal(writing.sandbox, undefined);
  assert.ok(writing.config.projects[TO.cwd]);

  // the session the chat came back to can't be copied: the new one is opened as the chat is set
  const w = world(t, 'codex', { turns: 0 });
  const starts: any[] = [];
  Object.assign(w.runner, {
    prefs: () => ({ permission: 'full-access' }),
    permissionParams,
    isolated: () => false,
    chats: w.chats,
    codex: { startThread: async (p: any) => (starts.push(p), { thread: { id: 'x9' } }) },
    startNative: (...args: any[]) => (startNative as any)(w.runner, ...args),
  });
  w.chats.patchMeta('chat', { config: { permission: 'read-only' } });
  assert.deepEqual(await ipc(w, { codex: { request: async () => ({ goal: null }) } })(), { ok: true });
  assert.equal(starts[0].sandbox, 'read-only');
  assert.equal(sent('thread/start', starts[0]).config?.projects, undefined);
});
