// Claude Code's own sessions on a Host's machine (#5576, Phase 4, slice 2): the adapter capability that finds them by lstat, names them only when asked and says which may run, and the discoverer that feeds the Host's native index on demand. Temp fixtures only: nothing here reads the real ~/.claude, and a transcript's content is never opened to list.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  createClaudeNativeSessions,
  appOfEntrypoint,
  encodeProject,
  foldersOfProject,
} = require('../electron/harness/claude/nativeSessions.cjs');

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const notRoot = process.getuid?.() !== 0;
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
const mkfifo = (file: string) => assert.equal(spawnSync('mkfifo', [file]).status, 0);

test('listing is by lstat alone, newest first, one row for a session in two folders, and names that are not sessions are ignored', async () => {
  const unreadable = transcript('-work-a', 1, 1_000);
  transcript('-work-a', 2, 3_000);
  transcript('-work-b', 3, 2_000);
  transcript('-work-b', 2, 500); // the same session in a second folder: the newer file is it
  fs.mkdirSync(path.join(root, 'projects', '-work-a', id(9)), { recursive: true }); // a folder named like a session
  fs.writeFileSync(path.join(root, 'projects', '-work-a', 'notes.txt'), 'x');
  fs.writeFileSync(path.join(root, 'projects', 'stray-file'), 'x'); // a file where a project folder is expected
  fs.writeFileSync(path.join(root, 'projects', '-work-a', `${id(8)}.jsonl.zst`), 'x');
  if (notRoot) fs.chmodSync(unreadable, 0o000); // listing never opens a transcript
  const { sessions, truncated } = await createClaudeNativeSessions().list();
  assert.deepEqual(
    sessions.map((s: any) => [s.id, s.updatedAt]),
    [
      [id(2), 3_000_000],
      [id(3), 2_000_000],
      [id(1), 1_000_000],
    ],
  );
  assert.equal(truncated, false);
  assert.ok(sessions.every((s: any) => s.createdAt > 0 && s.size > 0 && !('mayBeIn' in s)));
});

test('a link is never followed: a transcript that is a link, a project folder that is a link, a pipe by a session’s name; a hard link is just the file', async () => {
  const outside = fs.mkdtempSync(path.join(root, 'outside-'));
  fs.writeFileSync(path.join(outside, 'secret.jsonl'), 'x');
  fs.mkdirSync(path.join(root, 'projects', '-p'), { recursive: true });
  fs.symlinkSync(path.join(outside, 'secret.jsonl'), path.join(root, 'projects', '-p', `${id(1)}.jsonl`)); // a link to a file elsewhere
  fs.mkdirSync(path.join(outside, 'linked-project'));
  fs.writeFileSync(path.join(outside, 'linked-project', `${id(2)}.jsonl`), 'x');
  fs.symlinkSync(path.join(outside, 'linked-project'), path.join(root, 'projects', '-linked')); // a link to a folder elsewhere
  mkfifo(path.join(root, 'projects', '-p', `${id(3)}.jsonl`));
  fs.linkSync(path.join(outside, 'secret.jsonl'), path.join(root, 'projects', '-p', `${id(4)}.jsonl`));
  const { sessions } = await createClaudeNativeSessions().list();
  assert.deepEqual(
    sessions.map((s: any) => s.id),
    [id(4)],
    'only the plain file, which a hard link is',
  );
});

test('a long history is cut to the newest and says so, and a scan past its time budget stops and says so', async () => {
  for (let n = 1; n <= 6; n++) transcript(`-p${n}`, n, n * 100);
  const cap = createClaudeNativeSessions();
  const cut = await cap.list({ limit: 4 });
  assert.deepEqual(
    cut.sessions.map((s: any) => s.id),
    [6, 5, 4, 3].map(id),
  );
  assert.equal(cut.truncated, false, 'a window cut to the newest is complete: what is older is gone from it');
  let clock = 0;
  const slow = await cap.list({ budgetMs: 10, now: () => (clock += 6) });
  assert.equal(slow.truncated, true);
  assert.ok(slow.sessions.length < 6);
});

test('no projects folder, a folder another user owns, a session deleted mid-scan and a link to nothing are not errors', async () => {
  assert.deepEqual(await createClaudeNativeSessions().list(), { sessions: [], truncated: false });
  transcript('-mine', 1, 100);
  const theirs = path.join(root, 'projects', '-theirs');
  fs.mkdirSync(theirs);
  fs.writeFileSync(path.join(theirs, `${id(2)}.jsonl`), 'x');
  if (notRoot) fs.chmodSync(theirs, 0o000);
  fs.symlinkSync(path.join(root, 'gone'), path.join(root, 'projects', '-mine', `${id(3)}.jsonl`));
  try {
    const { sessions } = await createClaudeNativeSessions().list();
    assert.deepEqual(
      sessions.map((s: any) => s.id),
      [id(1)],
    );
  } finally {
    if (notRoot) fs.chmodSync(theirs, 0o755);
  }
  // a file that is there for the listing and gone for the stat
  const raced = createClaudeNativeSessions({ stat: async () => Promise.reject(Object.assign(new Error('gone'), { code: 'ENOENT' })) });
  assert.deepEqual((await raced.list()).sessions, []);
});

test('with a way to ask what the Host shares, each session says whether its working folder, found on disk from the project folder’s name, is shared; and a list cut to the newest is a complete window, not a truncated scan', async () => {
  const shared = path.join(root, 'work.d', 'app');
  const below = path.join(shared, 'sub-dir');
  const sibling = `${shared}x`;
  const lookalike = path.join(root, 'work.d', 'app-sub', 'dir'); // the same name as `sub-dir` below `app`: the encoding cannot tell them apart
  for (const d of [shared, below, sibling, lookalike]) fs.mkdirSync(d, { recursive: true });
  transcript(encodeProject(shared), 1, 100);
  transcript(encodeProject(below), 2, 200);
  transcript(encodeProject(sibling), 3, 300);
  transcript(encodeProject(lookalike), 4, 400);
  transcript(encodeProject(path.join(shared, 'deleted')), 5, 500); // a working folder that is gone
  transcript('not-a-path-name', 6, 600);
  const judged: string[] = [];
  const shares = async (f: string) => (judged.push(f), f === shared || f.startsWith(`${shared}${path.sep}`));
  const roots = async () => [root];
  const { sessions, truncated, unplaced } = await createClaudeNativeSessions().list({ shares, roots });
  const by = Object.fromEntries(sessions.map((s: any) => [s.id.slice(-1), s]));
  assert.deepEqual([by['1'].mayBeIn, by['1'].dir], [true, shared]);
  assert.deepEqual([by['2'].mayBeIn, by['2'].dir], [true, below]);
  // two folders that exist have this name (/app/sub-dir and /app-sub/dir): one is shared, so the session may be shown and its own folder decides when it is read
  assert.equal(by['4'].mayBeIn, true);
  assert.deepEqual(Object.keys(by).sort(), ['1', '2', '4'], 'sessions that cannot be inside are not in the answer');
  assert.equal(
    unplaced,
    1,
    'a folder that is gone (5) is counted, not mistaken for outside (3); a name that cannot be below a shared folder (6) is outside',
  );
  assert.ok(!('unplaced' in by['1']));
  assert.equal(truncated, false);
  assert.equal('unplaced' in (await createClaudeNativeSessions().list()), false, 'nothing is counted without a way to ask');
  // the newest three of six: a window, not a scan that was cut short; and sessions outside the shared folders never push shared ones out of it
  const cut = await createClaudeNativeSessions().list({ limit: 3 });
  assert.equal(cut.sessions.length, 3);
  assert.equal(cut.truncated, false);
  const shared2 = await createClaudeNativeSessions().list({ limit: 2, shares, roots });
  assert.deepEqual(shared2.sessions.map((x: any) => x.id).sort(), [id(2), id(4)], 'the window is cut among the shared');
  // only the time budget makes a scan truncated
  let clock = 0;
  assert.equal((await createClaudeNativeSessions().list({ budgetMs: 1, now: () => (clock += 6) })).truncated, true);
});

test('a project folder’s name is matched against folders that exist, level by level: both readings of an ambiguous name are found, a link is not followed, a name that is not a path is none', async () => {
  const a = path.join(root, 'amb', 'foo-bar');
  const b = path.join(root, 'amb', 'foo', 'bar');
  const viaLink = path.join(root, 'amb', 'linked');
  fs.mkdirSync(a, { recursive: true });
  fs.mkdirSync(b, { recursive: true });
  fs.symlinkSync(a, viaLink);
  fs.writeFileSync(path.join(root, 'amb', 'a file'), 'x');
  const listing = async (dir: string) => fs.promises.readdir(dir, { withFileTypes: true });
  assert.deepEqual((await foldersOfProject(encodeProject(a), listing)).sort(), [a, b].sort(), '/foo-bar and /foo/bar are one name');
  assert.deepEqual(await foldersOfProject(encodeProject(viaLink), listing), [], 'a link is not a working folder this scan follows');
  assert.deepEqual(await foldersOfProject(encodeProject(path.join(root, 'amb', 'a file')), listing), [], 'a file is not a working folder');
  assert.deepEqual(await foldersOfProject('no-leading-dash', listing), []);
  assert.deepEqual(await foldersOfProject('-no-such-top-level-folder-x', listing), []);
  // an unreadable folder is skipped, not an error
  assert.deepEqual(await foldersOfProject(encodeProject(a), async () => Promise.reject(new Error('EACCES')).catch(() => [])), []);
  // a name that many folders have (they differ only in the characters the encoding turns into `-`) is bounded
  const many = path.join(root, 'many');
  for (const sep of ['-', ' ', '.', '_', '+', '=', ',', '~', '!', '@', '#', '%'])
    fs.mkdirSync(path.join(many, `x${sep}y`), { recursive: true });
  assert.equal((await foldersOfProject(encodeProject(path.join(many, 'x-y')), listing)).length, 8);
  // a scan spends a bounded number of folder listings finding working folders, and a folder it cannot read is skipped
  const deep = path.join(root, 'deep', 'er', 'still');
  fs.mkdirSync(deep, { recursive: true });
  transcript(encodeProject(deep), 1, 100);
  const stingy = createClaudeNativeSessions({ listingsMax: 1 });
  const stingyAnswer = await stingy.list({ shares: async () => true, roots: async () => [root] });
  assert.deepEqual(
    [stingyAnswer.sessions.length, stingyAnswer.unplaced, stingyAnswer.unreached, stingyAnswer.truncated],
    [0, 0, 1, true],
    'out of listings: not placed, not read, but counted as not reached, and the scan is partial',
  );
  const closed = path.join(root, 'closed');
  fs.mkdirSync(path.join(closed, 'child'), { recursive: true });
  transcript(encodeProject(path.join(closed, 'child')), 2, 200);
  if (notRoot) fs.chmodSync(closed, 0o000);
  try {
    const got = await createClaudeNativeSessions().list({ shares: async () => true, roots: async () => [root] });
    assert.equal(
      got.sessions.some((x: any) => x.id === id(2)),
      false,
      'a folder that cannot be listed places nothing below it',
    );
    assert.ok(got.unplaced >= 1);
  } finally {
    if (notRoot) fs.chmodSync(closed, 0o755);
  }
});

test('the registry only says a session MAY run without a way to verify the process; with one, a live process is running or idle, and a reused number is not the session’s', async () => {
  registry(process.pid, { pid: process.pid, sessionId: id(1), entrypoint: 'cli', status: 'busy' });
  registry(1001, { pid: 1001, sessionId: id(2), entrypoint: 'claude-desktop', status: 'idle' });
  registry(1002, { pid: 1002, sessionId: id(3), entrypoint: 'sdk-ts' });
  registry(1003, { pid: 1003, sessionId: id(4), entrypoint: 'something-new' });
  registry(1004, { pid: 1004, sessionId: id(5) });
  registry(1005, { pid: 99999999, sessionId: id(6), entrypoint: 'cli' }); // the process is gone
  registry(1006, '{"pid": 1006, "sessionId": "'); // torn while the CLI wrote it
  registry(1007, { pid: 'x', sessionId: id(7) });
  registry(1008, { pid: 1008, sessionId: 7 });
  registry(1009, 'null');
  registry(1010, { pid: 1010, sessionId: id(8), pad: 'x'.repeat(70_000) }); // too big to be one
  for (const pid of [0, -1, 1.5, Number.NaN]) registry(2000 + Math.abs(Math.trunc(pid || 7)), { pid, sessionId: id(20) }); // not a process
  fs.writeFileSync(path.join(root, 'sessions', 'README.md'), 'not a registry file');
  const alive = (pid: number) => pid !== 99999999;
  const live = await createClaudeNativeSessions({ alive }).live();
  assert.deepEqual([...live.keys()].sort(), [id(1), id(2), id(3), id(4), id(5)]);
  assert.deepEqual(live.get(id(1)), { app: 'terminal', busy: null }, 'the CLI says busy, but nothing says this is that process');
  assert.deepEqual(live.get(id(2)), { app: 'desktop', busy: null });
  assert.equal(appOfEntrypoint(7), null);
  assert.equal(appOfEntrypoint('sdk-ts'), 'sdk');
  // with a start time to compare: the process that wrote the file is told from one that reused its number
  registry(1011, { pid: 1011, sessionId: id(9), procStart: 'old', entrypoint: 'cli', status: 'busy' });
  registry(1012, { pid: 1012, sessionId: id(10), procStart: 'same', entrypoint: 'cli', status: 'busy' });
  registry(1013, { pid: 1013, sessionId: id(11), procStart: 'same', entrypoint: 'cli', status: 'idle' });
  const verified = await createClaudeNativeSessions({ alive, startOf: async () => 'same' }).live();
  assert.equal(verified.has(id(9)), false);
  assert.deepEqual(verified.get(id(10)), { app: 'terminal', busy: true });
  assert.deepEqual(verified.get(id(11)), { app: 'terminal', busy: false });
  assert.deepEqual(verified.get(id(1)), { app: 'terminal', busy: null }, 'a registry without a start time cannot be verified');
  // the default probe: this process is alive, one that exited is not
  const dead = spawnSync(process.execPath, ['-e', '0']).pid;
  fs.rmSync(path.join(root, 'sessions'), { recursive: true });
  registry(process.pid, { pid: process.pid, sessionId: id(1), entrypoint: 'cli' });
  registry(dead!, { pid: dead, sessionId: id(2), entrypoint: 'cli' });
  assert.deepEqual([...(await createClaudeNativeSessions().live()).keys()], [id(1)]);
  fs.rmSync(path.join(root, 'sessions'), { recursive: true });
  assert.equal((await createClaudeNativeSessions().live()).size, 0);
});

test('a registry file that is a pipe or a link is never opened, so reading what runs cannot hang', async () => {
  fs.mkdirSync(path.join(root, 'sessions'), { recursive: true });
  mkfifo(path.join(root, 'sessions', '3001.json')); // opening it for reading would wait for a writer forever
  const real = path.join(root, 'elsewhere.json');
  fs.writeFileSync(real, JSON.stringify({ pid: process.pid, sessionId: id(1) }));
  fs.symlinkSync(real, path.join(root, 'sessions', '3002.json'));
  registry(process.pid, { pid: process.pid, sessionId: id(2), entrypoint: 'cli' });
  const live = await Promise.race([
    createClaudeNativeSessions().live(),
    new Promise<never>((_, no) => setTimeout(() => no(new Error('hung on a pipe')), 3000).unref()),
  ]);
  assert.deepEqual([...live.keys()], [id(2)]);
});

test('a project folder is looked for only from the folders the Host shares: nothing above or beside them is listed, and a link is never followed', async () => {
  const code = path.join(root, 'code');
  const app = path.join(code, 'app');
  const docs = path.join(root, 'Documents', 'GitHub', 'x');
  const elsewhere = path.join(root, 'elsewhere', 'real');
  for (const d of [app, docs, path.join(elsewhere, 'x')]) fs.mkdirSync(d, { recursive: true });
  fs.symlinkSync(elsewhere, path.join(code, 'link'));
  const listed: string[] = [];
  const listing = async (dir: string) => (listed.push(dir), fs.promises.readdir(dir, { withFileTypes: true }));
  assert.deepEqual(await foldersOfProject(encodeProject(docs), listing, [code]), [], 'a folder beside the shared one is not looked for');
  assert.deepEqual(await foldersOfProject(encodeProject(app), listing, [code]), [app]);
  assert.deepEqual(
    await foldersOfProject(encodeProject(path.join(code, 'link', 'x')), listing, [code]),
    [],
    'a link level is not followed',
  );
  assert.deepEqual(
    await foldersOfProject(encodeProject(code), listing, [code, code]),
    [code],
    'a shared folder is its own working folder, once',
  );
  assert.ok(
    listed.every((d) => d === code || d.startsWith(`${code}${path.sep}`)),
    `only the shared folder and what is in it is listed: ${listed.join(', ')}`,
  );
  assert.ok(!listed.includes(path.join(code, 'link')), 'a link is never listed');
  // through a scan: a session beside the shared folders is outside (no listing, not counted), one below a link is not found
  transcript(encodeProject(docs), 1, 100);
  transcript(encodeProject(app), 2, 200);
  transcript(encodeProject(path.join(code, 'link', 'x')), 3, 300);
  const shares = async (f: string) => f === code || f.startsWith(`${code}${path.sep}`);
  const got = await createClaudeNativeSessions().list({ shares, roots: async () => [code] });
  assert.deepEqual(
    got.sessions.map((s: any) => s.id),
    [id(2)],
  );
  assert.equal(got.unplaced, 1, 'the session below a link is not placed; the one beside the shared folder is simply outside');
  // a scan told no shared folder places nothing
  const none = await createClaudeNativeSessions().list({ shares: async () => true });
  assert.deepEqual([none.sessions.length, none.unplaced], [0, 0]);
});

test('the time budget is checked for every transcript, so one huge project folder cannot run past it', async () => {
  for (let n = 1; n <= 5; n++) transcript('-huge', n, n * 100);
  let clock = 0;
  const slow = createClaudeNativeSessions({
    stat: async () => ((clock += 100), { isFile: () => true, birthtimeMs: 1, mtimeMs: clock, size: 1 }),
  });
  const got = await slow.list({ budgetMs: 150, now: () => clock });
  assert.equal(got.truncated, true);
  assert.equal(got.sessions.length, 2, 'it stops at the first transcript past the budget');
});

test('a scan that spends every folder listing it may is partial: what it could not place is not reached, not gone', async () => {
  const deep = path.join(root, 'deep', 'er', 'still');
  fs.mkdirSync(deep, { recursive: true });
  transcript(encodeProject(deep), 1, 100);
  const roots = async () => [root];
  const stingy = await createClaudeNativeSessions({ listingsMax: 1 }).list({ shares: async () => true, roots });
  assert.deepEqual([stingy.truncated, stingy.unreached, stingy.unplaced], [true, 1, 0]);
  const enough = await createClaudeNativeSessions().list({ shares: async () => true, roots });
  assert.deepEqual([enough.truncated, enough.sessions.length], [false, 1]);
  assert.equal('unreached' in enough, false);
});

test('a scan its time budget cut short keeps the transcripts of the sessions it did not reach readable; a complete scan forgets a deleted one', async () => {
  transcript('-a', 1, 100, '{"x":1}\n');
  const gone = transcript('-b', 2, 200, '{"x":2}\n');
  const cap = createClaudeNativeSessions();
  await cap.list();
  // the clock passes the budget before the second project folder: session 2 is not reached, and the index keeps its row
  let clock = 0;
  const partial = await cap.list({ budgetMs: 2, now: () => ++clock });
  assert.deepEqual([partial.truncated, partial.sessions.map((s: any) => s.id)], [true, [id(1)]]);
  const read = async (n: number) => {
    const out: (string | null)[] = [];
    for await (const line of cap.lines(id(n))) out.push(line.text);
    return out;
  };
  assert.deepEqual(await read(2), ['{"x":2}'], 'a session the partial scan did not reach is still read from its file');
  fs.rmSync(gone);
  await cap.list();
  assert.throws(() => cap.lines(id(2)), { code: 'ENOENT' }, 'a complete scan that no longer finds it forgets it');
  assert.deepEqual(await read(1), ['{"x":1}']);
});

test('a partial scan keeps the transcripts of at most twice its window of sessions it did not reach, the newest, so the map never grows with every session ever made', async () => {
  for (let n = 1; n <= 5; n++) transcript(`-p${n}`, n, n * 100, `{"x":${n}}\n`);
  const cap = createClaudeNativeSessions();
  await cap.list({ limit: 1 });
  const readable = (n: number) => {
    try {
      cap.lines(id(n));
      return true;
    } catch {
      return false;
    }
  };
  assert.deepEqual([1, 2, 3, 4, 5].map(readable), [true, true, true, true, true], 'a complete scan keeps every session it found');
  // a scan out of time before its first folder reaches nothing: of the sessions it did not reach it keeps the newest two
  const partial = await cap.list({ limit: 1, budgetMs: -1, now: () => 0 });
  assert.deepEqual([partial.truncated, partial.sessions], [true, []]);
  assert.deepEqual([1, 2, 3, 4, 5].map(readable), [false, false, false, true, true]);
});

test('a session outside the shared folders keeps no file, so newer unshared sessions never push a listed one out of what a partial scan carries', async () => {
  const shared = path.join(root, 'b');
  const other = path.join(root, 'c');
  fs.mkdirSync(shared, { recursive: true });
  fs.mkdirSync(other, { recursive: true });
  transcript(encodeProject(shared), 1, 100, '{"x":1}\n');
  for (let n = 2; n <= 5; n++) transcript(encodeProject(other), n, n * 100, `{"x":${n}}\n`);
  const cap = createClaudeNativeSessions();
  const shares = async (f: string) => f === shared;
  const roots = async () => [shared];
  const readable = (n: number) => {
    try {
      cap.lines(id(n));
      return true;
    } catch {
      return false;
    }
  };
  const full = await cap.list({ limit: 1, shares, roots });
  assert.deepEqual(
    full.sessions.map((s: any) => s.id),
    [id(1)],
  );
  assert.deepEqual([1, 2, 3, 4, 5].map(readable), [true, false, false, false, false], 'only the listed session keeps its file');
  // a partial scan that reaches nothing carries at most two: the listed session is among them, whatever is newer outside
  const partial = await cap.list({ limit: 1, shares, roots, budgetMs: -1, now: () => 0 });
  assert.equal(partial.truncated, true);
  assert.equal(readable(1), true, 'the listed session stays readable');
});

test('a listed session a partial scan found but could not place for want of listings keeps its file', async () => {
  const deep = path.join(root, 'deep', 'er', 'still');
  fs.mkdirSync(deep, { recursive: true });
  transcript(encodeProject(deep), 1, 100, '{"x":1}\n');
  const cap = createClaudeNativeSessions({ listingsMax: 1 });
  const shares = async (f: string) => f === deep;
  // its own folder shared: placed with no listing
  const first = await cap.list({ limit: 5, shares, roots: async () => [deep] });
  assert.deepEqual(
    first.sessions.map((s: any) => s.id),
    [id(1)],
  );
  assert.doesNotThrow(() => cap.lines(id(1)));
  // a root above it: placing it needs more listings than the scan may spend, so it is found but not reached
  const second = await cap.list({ limit: 5, shares, roots: async () => [root] });
  assert.deepEqual([second.truncated, second.unreached], [true, 1]);
  assert.doesNotThrow(() => cap.lines(id(1)), 'the row the index keeps stays readable');
});
