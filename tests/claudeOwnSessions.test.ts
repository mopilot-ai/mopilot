// MoPilot's mark on the Claude Code sessions it starts (#5576, Phase 4): a new chat's session is marked before its CLI starts (in the app's and the Host's harness, never a side chat's, a resumed or a temporary one), and the Host's native-session list leaves marked transcripts out by their id alone while unmarked ones (a person's, or MoPilot's from before the mark) stay listed. Temp folders only: nothing here touches the real ~/.claude.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { base, configDir, setup, keyOf, idle } from './support/host/claudeKit.ts';
// @ts-ignore: plain ESM without declarations
import { createFakeClaudeSdk } from './support/fakeClaudeSdk.mjs';

const require = createRequire(import.meta.url);
const { markOwnSession, unmarkOwnSession, ownSessionIds, keepOnDisk, MARKS } = require('../electron/harness/claude/ownSessions.cjs');
const { createClaudeNativeSessions } = require('../electron/harness/claude/nativeSessions.cjs');
const { createForks } = require('../electron/harness/claude/forks.cjs');
const { createLinkedClaudeFork } = require('../electron/harness/claude/linkedFork.cjs');
const { createClaudeHarness } = require('../electron/harness/claude/index.cjs');
const { createDeleteSession } = require('../electron/harness/claude/delete.cjs');
const { headTitle, HEAD_MAX } = require('../electron/harness/claude/nativeTitle.cjs');

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** A config folder of its own, standing in for a login's CLAUDE_CONFIG_DIR. */
const freshConfig = () => fs.mkdtempSync(path.join(base, 'cfg-'));
const marks = (config: string) => {
  try {
    return fs.readdirSync(path.join(config, MARKS)).sort();
  } catch {
    return [];
  }
};
/** A transcript in a config folder: a first prompt, then an answer. */
function transcript(config: string, sid: string, prompt = 'fix the build') {
  const dir = path.join(config, 'projects', '-work-a');
  fs.mkdirSync(dir, { recursive: true });
  const user = { type: 'user', cwd: '/work/a', message: { role: 'user', content: prompt } };
  const answer = { type: 'assistant', message: { model: 'm', content: [{ type: 'text', text: 'secret answer' }] } };
  fs.writeFileSync(path.join(dir, `${sid}.jsonl`), `${JSON.stringify(user)}\n${JSON.stringify(answer)}\n`);
}

test('a new session is named by MoPilot and marked in the shared Claude folder; a side chat, a resumed and a temporary chat are not marked, and a harness that does not ask marks nothing', async () => {
  const before = marks(configDir);
  const fresh: any = {};
  assert.equal(await keepOnDisk(fresh, { sessionId: id(1) }, true), false);
  assert.equal(fresh.sessionId, id(1));
  assert.equal(fresh.persistSession, undefined);
  // the side chat branches off and writes nothing
  const fork: any = {};
  assert.equal(await keepOnDisk(fork, { sessionId: id(2), forkFrom: id(1) }, true), true);
  assert.deepEqual([fork.resume, fork.forkSession, fork.persistSession, fork.sessionId], [id(1), true, false, undefined]);
  // a resumed chat goes on in its own session, which is not marked now (one from before the mark stays listed)
  const resumed: any = {};
  assert.equal(await keepOnDisk(resumed, { sessionId: id(3), resume: true }, true), false);
  assert.deepEqual([resumed.resume, resumed.sessionId], [id(3), undefined]);
  // a temporary chat keeps nothing on disk
  const temp: any = {};
  assert.equal(await keepOnDisk(temp, { sessionId: id(4), ephemeral: true }, true), true);
  assert.deepEqual([temp.sessionId, temp.persistSession], [id(4), false]);
  // a harness made without the app's or the Host's ask (a helper, a test) marks nothing
  const unasked: any = {};
  assert.equal(await keepOnDisk(unasked, { sessionId: id(5) }), false);
  assert.equal(unasked.sessionId, id(5));
  assert.deepEqual(
    marks(configDir).filter((n) => !before.includes(n)),
    [id(1)],
  );
  // the mark is an empty file only its owner reads
  const st = fs.statSync(path.join(configDir, MARKS, id(1)));
  assert.equal(st.size, 0);
  assert.equal(st.mode & 0o777, 0o600);
});

test('a chat on another login (its own CLAUDE_CONFIG_DIR, whose projects link to the shared ones) is marked in the shared folder the native list reads, so its transcript is never listed', async () => {
  // a second subscription's or an API-key login's folder (accounts.cjs): `projects` is a link to the shared projects
  const login = freshConfig();
  fs.mkdirSync(path.join(configDir, 'projects'), { recursive: true });
  fs.symlinkSync(path.join(configDir, 'projects'), path.join(login, 'projects'));
  const sid = crypto.randomUUID();
  const options: any = { env: { CLAUDE_CONFIG_DIR: login } };
  await keepOnDisk(options, { sessionId: sid }, true);
  // the CLI writes through the login's link, so the transcript lands in the shared projects
  transcript(login, sid, 'a chat on the API-key login');
  assert.ok(fs.existsSync(path.join(configDir, 'projects', '-work-a', `${sid}.jsonl`)));
  assert.ok(marks(configDir).includes(sid));
  assert.deepEqual(marks(login), []);
  assert.ok((await ownSessionIds()).has(sid));
  const ids = (await createClaudeNativeSessions().list()).sessions.map((s: any) => s.id);
  assert.ok(!ids.includes(sid));
});

test('by default the mark goes to this user’s shared Claude folder, where the native list reads; a name that is not a session id is never written, and a mark that cannot be written leaves the chat as it is', async () => {
  const shared = freshConfig();
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = shared;
  try {
    await markOwnSession(id(7));
    await markOwnSession(id(8), undefined);
    // a name that could reach another folder is not one
    await markOwnSession('../../escape');
    await markOwnSession('not-a-session');
    assert.deepEqual(marks(shared), [id(7), id(8)]);
    assert.deepEqual([...(await ownSessionIds())].sort(), [id(7), id(8)]);
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
  }
  // a file where the marks' folder should be: nothing is thrown, nothing is marked
  const blocked = freshConfig();
  fs.writeFileSync(path.join(blocked, MARKS), 'x');
  await markOwnSession(id(1), blocked);
  assert.equal(fs.readFileSync(path.join(blocked, MARKS), 'utf8'), 'x');
  // a link where the mark should be is not followed: its target is never created or touched
  const linked = freshConfig();
  fs.mkdirSync(path.join(linked, MARKS));
  const target = path.join(linked, 'elsewhere');
  fs.symlinkSync(target, path.join(linked, MARKS, id(2)));
  await markOwnSession(id(2), linked);
  assert.equal(fs.existsSync(target), false);
});

test('marks are read by one listing: none there, a file in the folder’s place and names that are not session ids are no marks', async () => {
  const none = freshConfig();
  assert.equal((await ownSessionIds(none)).size, 0);
  const blocked = freshConfig();
  fs.writeFileSync(path.join(blocked, MARKS), 'x');
  assert.equal((await ownSessionIds(blocked)).size, 0);
  const some = freshConfig();
  fs.mkdirSync(path.join(some, MARKS));
  for (const n of [id(1), 'notes.txt', `${id(2)}.jsonl`]) fs.writeFileSync(path.join(some, MARKS, n), '');
  // a mark's content is never read: one no one may open is still a mark
  fs.chmodSync(path.join(some, MARKS, id(1)), 0o000);
  assert.deepEqual([...(await ownSessionIds(some))], [id(1)]);
});

test('the native list leaves out marked sessions by their id and still lists unmarked ones (a person’s, MoPilot’s from before the mark) with their titles, read no further than before', async () => {
  const config = freshConfig();
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  try {
    transcript(config, id(1), 'a chat MoPilot started');
    transcript(config, id(2), 'a session typed in a terminal');
    transcript(config, id(3), 'a MoPilot chat from before the mark');
    await markOwnSession(id(1));
    // a marked transcript is never opened: listing it would fail on one no one may read
    fs.chmodSync(path.join(config, 'projects', '-work-a', `${id(1)}.jsonl`), 0o000);
    const native = createClaudeNativeSessions();
    const { sessions } = await native.list();
    assert.deepEqual(sessions.map((s: any) => s.id).sort(), [id(2), id(3)]);
    const titles = await native.titles([id(1), id(2), id(3)]);
    assert.deepEqual(titles.get(id(1)), { format: 'unknown' });
    assert.equal(titles.get(id(2))?.title, 'a session typed in a terminal');
    assert.equal(titles.get(id(3))?.title, 'a MoPilot chat from before the mark');
    // R2: the head read still stops at the first prompt; the answer after it is never part of what is read
    const opened: number[] = [];
    const open = async (file: string, flags: number) => {
      const fh = await fs.promises.open(file, flags);
      const read = fh.read.bind(fh);
      (fh as any).read = (buf: Buffer, off: number, len: number, pos: number) => (opened.push(pos + len), read(buf, off, len, pos));
      return fh;
    };
    const head = await headTitle(path.join(config, 'projects', '-work-a', `${id(2)}.jsonl`), { open });
    assert.equal(head?.title, 'a session typed in a terminal');
    assert.ok(opened.every((end) => end <= HEAD_MAX));
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
  }
});

test('the Host: a new chat’s session is marked before its CLI writes, so the native list never shows it beside the chat, while a session started outside MoPilot is listed', async () => {
  const fake = createFakeClaudeSdk({ configDir });
  // whether each new session was marked when its CLI was started
  const markedAtStart: boolean[] = [];
  const sdk = fake.sdk;
  fake.sdk = async () => {
    const real = await sdk();
    return {
      ...real,
      query: (a: any) => (a.options.canUseTool && markedAtStart.push(marks(configDir).includes(a.options.sessionId)), real.query(a)),
    };
  };
  const h = setup(undefined, fake);
  try {
    const key = keyOf();
    const sid = key.slice('claude:'.length);
    await h.sessions.chatRuntime.send({ key, text: 'hello there', cwd: h.dir });
    await idle(h, key);
    assert.deepEqual(markedAtStart, [true]);
    // the CLI wrote the chat's transcript where native sessions are looked for
    assert.ok(fs.existsSync(path.join(configDir, 'projects', 'fake-project', `${sid}.jsonl`)));
    const outside = crypto.randomUUID();
    transcript(configDir, outside);
    const ids = (await createClaudeNativeSessions().list()).sessions.map((s: any) => s.id);
    assert.ok(ids.includes(outside));
    assert.ok(!ids.includes(sid));
  } finally {
    await h.close();
  }
});

test('the app: its Claude Code harness asks for the mark', async () => {
  const made: any[] = [];
  const index = mock.module(require.resolve('../electron/harness/claude/index.cjs'), {
    exports: { createClaudeHarness: (o: any) => (made.push(o), { made: true }) },
  });
  try {
    const { createClaudeHarness } = require('../electron/app/claudeHarness.cjs');
    assert.deepEqual(createClaudeHarness({ shell: { openExternal: () => undefined }, preferHighestCli: () => false }), { made: true });
    assert.equal(made[0].markOwn, true);
  } finally {
    index.restore();
  }
});

test('"Fork chat from here": the SDK’s new session is marked in the shared folder when the harness asks for marks; without the ask, or with no new session, nothing is marked', async () => {
  const made = crypto.randomUUID();
  const state = (markOwn: boolean, forked: unknown) => ({
    sdk: async () => ({ forkSession: async () => forked, getSessionMessages: async () => [] }),
    sessions: new Map(),
    retiring: new Map(),
    resumeAt: new Map(),
    markOwn,
  });
  const forksOf = (s: any) =>
    createForks(
      s,
      () => null,
      async () => true,
    );
  assert.deepEqual(await forksOf(state(true, { sessionId: made })).fork(id(1)), { sessionId: made });
  assert.ok(marks(configDir).includes(made));
  const unasked = crypto.randomUUID();
  await forksOf(state(false, { sessionId: unasked })).fork(id(1));
  assert.ok(!marks(configDir).includes(unasked));
  const before = marks(configDir);
  assert.equal(await forksOf(state(true, null)).fork(id(1)), null);
  assert.deepEqual(marks(configDir), before);
});

test('a linked fork (a side chat’s, a harness switch’s, an automation’s) is marked as soon as the SDK names it, through the app’s and the Host’s harness; an invalid id is never marked', async () => {
  const project = path.join(configDir, 'projects', '-linked-parent');
  fs.mkdirSync(project, { recursive: true });
  const parent = crypto.randomUUID();
  fs.writeFileSync(
    path.join(project, `${parent}.jsonl`),
    `${JSON.stringify({ type: 'user', cwd: '/parent', message: { content: 'hi' } })}\n`,
  );
  const sdkFor = (child: string) => async () => ({
    forkSession: async () => {
      if (child.length === 36)
        fs.writeFileSync(path.join(project, `${child}.jsonl`), fs.readFileSync(path.join(project, `${parent}.jsonl`)));
      return { sessionId: child };
    },
  });
  const findTranscript = async () => path.join(project, `${parent}.jsonl`);
  const cwd = fs.mkdtempSync(path.join(base, 'child-'));
  const child = crypto.randomUUID();
  assert.deepEqual(await createLinkedClaudeFork({ sdk: sdkFor(child), findTranscript, mark: true })(parent, cwd), { sessionId: child });
  assert.ok(marks(configDir).includes(child));
  // a linked fork made without the ask is not marked
  const unasked = crypto.randomUUID();
  await createLinkedClaudeFork({ sdk: sdkFor(unasked), findTranscript })(parent, cwd);
  assert.ok(!marks(configDir).includes(unasked));
  const before = marks(configDir);
  await assert.rejects(
    createLinkedClaudeFork({ sdk: sdkFor('not-a-session'), findTranscript, mark: true })(parent, cwd),
    /invalid new session id/,
  );
  assert.deepEqual(marks(configDir), before);
  // the harness the app and the Host make (markOwn) marks its linked forks; one made for anything else does not
  for (const markOwn of [true, false]) {
    const viaHarness = crypto.randomUUID();
    const harness = createClaudeHarness({ markOwn, sdk: sdkFor(viaHarness) });
    assert.deepEqual(await harness.forkLinkedSession(parent, cwd), { sessionId: viaHarness });
    assert.equal(marks(configDir).includes(viaHarness), markOwn);
  }
});

test('deleting a session MoPilot marked takes its mark away once the transcript is gone; a failed delete, a harness that never marks, a missing mark and a name that is not a session id leave the folder as it is', async () => {
  const del = (markOwn: boolean, sdkDelete: (id: string) => Promise<unknown>) =>
    createDeleteSession(
      { retiring: new Map(), sessions: new Map(), endedTips: new Map(), markOwn, sdk: async () => ({ deleteSession: sdkDelete }) },
      { retire: async () => undefined },
      () => undefined,
    );
  const gone = crypto.randomUUID();
  await markOwnSession(gone);
  assert.equal(await del(true, async () => true)(gone), true);
  assert.ok(!marks(configDir).includes(gone));
  // the SDK could not delete the transcript: it is still MoPilot's, so its mark stays
  const kept = crypto.randomUUID();
  await markOwnSession(kept);
  await assert.rejects(del(true, async () => Promise.reject(new Error('busy')))(kept), /busy/);
  assert.ok(marks(configDir).includes(kept));
  // a harness made for anything else never touches the marks
  assert.equal(await del(false, async () => true)(kept), true);
  assert.ok(marks(configDir).includes(kept));
  // a session with no mark (one from before the marks) is deleted as before
  assert.equal(await del(true, async () => true)(crypto.randomUUID()), true);
  const before = marks(configDir);
  await unmarkOwnSession('../../escape');
  assert.deepEqual(marks(configDir), before);
  // no marks' folder at all: nothing is thrown
  await unmarkOwnSession(kept, freshConfig());
});
