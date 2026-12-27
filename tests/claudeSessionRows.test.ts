// The kept rows of the Claude Code session list (electron/harness/claude/sessionRows.cjs) against the real SDK: the same
// rows as its own listing in every field and in order, at the cost of what changed.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createSessionRows,
  rowCache,
  sdkVersion,
  MOST_ASKED,
  createSessionList,
  createTranscripts,
  appWriter,
  redactor,
  config,
  sdk,
  root,
  id,
  line,
  at,
  put,
  continuedTo,
  reset,
  counted,
  EVERY,
  lister,
  of,
} from './support/session-rows-kit.ts';

test('no change asks nothing, one change asks once, and a hundred and one changes list in full', async () => {
  reset();
  for (let i = 1; i <= MOST_ASKED + 5; i++) put('-w-a', i);
  const { s, list, same } = lister();
  await same('first pass');
  assert.deepEqual(s.count, { full: 1, one: 0 });
  await same('nothing changed');
  assert.deepEqual(s.count, { full: 1, one: 0 });
  fs.appendFileSync(at('-w-a', 1), `${JSON.stringify({ type: 'custom-title', customTitle: 'renamed', sessionId: id(1) })}\n`);
  assert.equal(of(await same('one change'), 1).customTitle, 'renamed');
  assert.deepEqual(s.count, { full: 1, one: 1 });
  put('-w-a', 500);
  await same('a new one');
  assert.deepEqual(s.count, { full: 1, one: 2 });
  for (let i = 1; i <= MOST_ASKED; i++) put('-w-a', i, line(i, { text: `again ${i}` }));
  await list();
  assert.deepEqual(s.count, { full: 1, one: 2 + MOST_ASKED });
  for (let i = 1; i <= MOST_ASKED + 1; i++) put('-w-a', i, line(i, { text: `once more ${i}` }));
  await same('over the limit');
  assert.deepEqual(s.count, { full: 2, one: 2 + MOST_ASKED });
});

test('every case the listing has its own rule for reads as the SDK reads it', async () => {
  reset();
  const long = `-w-${'x'.repeat(230)}`;
  put('-w-a', 1);
  put('-w-a', 2);
  put('-w-a', 3, line(3, { text: 'older copy' }));
  put('-w-b', 3, line(3, { text: 'newer copy', cwd: '/w/b' }));
  put('-w-a', 4, line(4, { cwd: null }));
  put('-w-a', 5, line(5, { extra: { isSidechain: true } }));
  put('-w-a', 6, '');
  put(long, 7, line(7, { cwd: `/w/${'x'.repeat(230)}` }));
  put('-w-a', 8, line(8, { extra: { entrypoint: 'sdk-ts' } }));
  put('-w-a', 9);
  fs.mkdirSync(path.join(root, '-w-a', id(9)));
  put('-w-a', 10);
  put('-w-a', 11);
  put('-opt', 12, line(12, { cwd: null }));
  // not transcripts
  fs.writeFileSync(path.join(root, 'stray'), '');
  fs.writeFileSync(path.join(root, '-w-a', 'notes.jsonl'), '{}');
  fs.symlinkSync(path.join(root, 'nowhere'), at('-w-a', 13));
  const { s, same } = lister();
  await same('first pass');
  put('-w-a', 2, line(2, { text: 'p' }));
  await same('shrunk');
  const before = fs.statSync(at('-w-a', 2));
  fs.writeFileSync(at('-w-a', 2), line(2, { text: 'q' }));
  fs.utimesSync(at('-w-a', 2), before.atime, before.mtime);
  assert.equal(of(await same('same size, old mtime'), 2).firstPrompt, 'q');
  fs.writeFileSync(path.join(root, '-w-a', id(9), 'custom-title.json'), JSON.stringify({ customTitle: 'beside' }));
  assert.equal(of(await same('name file added'), 9).customTitle, 'beside');
  put('-opt', 12, line(12, { cwd: null, text: 'still no folder' }));
  await same('no folder of its own');
  fs.rmSync(at('-w-b', 3));
  assert.equal(of(await same('newer copy removed'), 3).firstPrompt, 'older copy');
  assert.equal(s.count.full, 1, 'none of these needed the full listing');
  put('-w-b', 3, line(3, { text: 'back again', cwd: '/w/b' }));
  await same('a copy again');
  put(long, 7, line(7, { text: 'long name changed' }));
  await same('a long folder name');
  assert.equal(s.count.full, 2);
  // a sidechain or an empty file that appears is left out without the listing
  put('-w-a', 14, line(14, { extra: { isSidechain: true } }));
  put('-w-a', 15, '');
  await same('left out');
  assert.equal(s.count.full, 2);
  // a row that goes is the listing's to judge
  put('-w-a', 1, line(1, { extra: { isSidechain: true } }));
  await same('became a sidechain');
  assert.equal(s.count.full, 3);
});

test('a transcript continued in another one is judged by the listing, and only when that could change', async () => {
  reset();
  put('-w-a', 1);
  put('-w-a', 2);
  put('-w-a', 3);
  const { s, same } = lister();
  await same('first pass');
  fs.appendFileSync(at('-w-a', 1), continuedTo(1, 2));
  assert.equal(of(await same('handed over'), 1), undefined);
  assert.equal(s.count.full, 2);
  fs.appendFileSync(at('-w-a', 2), line(20));
  await same('the one it went to grows');
  assert.deepEqual(s.count, { full: 2, one: 1 });
  fs.rmSync(at('-w-a', 2));
  assert.ok(of(await same('that one is gone'), 1));
  assert.equal(s.count.full, 3);
  await same('still gone');
  assert.equal(s.count.full, 3);
  put('-w-a', 2);
  assert.equal(of(await same('it came'), 1), undefined);
  assert.equal(s.count.full, 4);
  // handed to one with no content yet: any change of that one may decide
  fs.appendFileSync(at('-w-a', 3), continuedTo(3, 4));
  put('-w-a', 4, '');
  assert.ok(of(await same('nothing there yet'), 3));
  await same('unchanged');
  const full = s.count.full;
  put('-w-a', 4);
  assert.equal(of(await same('content arrived'), 3), undefined);
  assert.equal(s.count.full, full + 1);
  // a changed one that says it was continued goes to the listing
  fs.appendFileSync(at('-w-a', 3), line(30));
  await same('the handed one written again');
  assert.equal(s.count.full, full + 2);
});

test('an answer that may be about something else is left to the listing', async () => {
  reset();
  put('-w-a', 1);
  put('-w-a', 2);
  const count = { full: 0 };
  let answer: any = async (i: string, o: any) => sdk.getSessionInfo(i, o);
  const fake = { getSessionInfo: (i: string, o: any) => answer(i, o) };
  const rows = createSessionRows();
  const list = () => rows.all(fake, () => (count.full++, sdk.listSessions(EVERY)));
  await list();
  put('-w-a', 1, line(1, { text: 'changed' }));
  answer = async () => ({ sessionId: id(1), lastModified: 1, fileSize: 3 });
  await list();
  assert.equal(count.full, 2, 'another file answered for it');
  // written while it was asked: the newer row is taken, and asked for again next pass
  put('-w-a', 1, line(1, { text: 'writing' }));
  answer = async (i: string, o: any) => {
    fs.appendFileSync(at('-w-a', 1), line(10));
    return sdk.getSessionInfo(i, o);
  };
  await list();
  assert.equal(count.full, 2);
});

test('a folder name that does not lead back to its folder is never asked alone', async (t) => {
  reset();
  put('C--Users-x', 1);
  put('-w-a', 2);
  const { s, same } = lister();
  await same('first pass');
  put('C--Users-x', 1, line(1, { text: 'windows' }));
  await same('a Windows name');
  assert.deepEqual(s.count, { full: 2, one: 0 });
  const realpath = mock.method(fs.promises, 'realpath', async () => '/private/w-a');
  t.after(() => mock.restoreAll());
  put('-w-a', 2, line(2, { text: 'linked' }));
  await same('a link in the way');
  assert.deepEqual(s.count, { full: 3, one: 0 });
  realpath.mock.mockImplementation(async (p: any) => p);
  put('-w-a', 2, line(2, { text: 'there' }));
  await same('a folder that is there');
  assert.equal(s.count.one, 1);
});

test('a transcript and a folder that cannot be read are passed over', async () => {
  reset();
  put('-w-a', 1);
  put('-w-a', 2);
  fs.chmodSync(at('-w-a', 1), 0);
  const { same, list } = lister();
  await same('unreadable');
  reset();
  assert.deepEqual(await list(), []);
});

test('the next run reads only what changed, and a deleted chat leaves the file', async (t) => {
  reset();
  const data = path.join(config, 'data-1');
  const file = path.join(data, 'claude-session-rows.json');
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const make = () => lister({ cache: rowCache(() => root, { dir: () => data }) });
  put('-w-a', 1);
  put('-w-a', 2, line(2, { text: 'the deleted one' }));
  await make().same('first run');
  await appWriter.flush();
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const next = make();
  await next.same('next run');
  assert.deepEqual(next.s.count, { full: 0, one: 0 });
  fs.rmSync(at('-w-a', 2));
  await next.same('deleted');
  await appWriter.flush();
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /the deleted one/);
  fs.writeFileSync(file, '{"v":1,');
  const damaged = make();
  await damaged.same('damaged');
  assert.equal(damaged.s.count.full, 1);
  await appWriter.flush();
  // another SDK reads everything again
  const newer = lister({ cache: rowCache(() => root, { dir: () => data, version: () => '9.9.9' }) });
  await newer.same('another SDK');
  assert.equal(newer.s.count.full, 1);
});

test('another Claude config folder never shows the rows of the first', async (t) => {
  reset();
  put('-w-a', 1);
  let from = root;
  const other = path.join(config, 'other', 'projects');
  t.after(() => fs.rmSync(path.join(config, 'other'), { recursive: true, force: true }));
  const data = path.join(config, 'data-2');
  const rows = createSessionRows({ root: () => from, cache: rowCache(() => from, { dir: () => data }) });
  const fake = { getSessionInfo: async () => undefined };
  assert.equal((await rows.all(fake, () => sdk.listSessions(EVERY))).length, 1);
  from = other;
  assert.deepEqual(await rows.all(fake, async () => []), []);
  await appWriter.flush();
  assert.doesNotMatch(fs.readFileSync(path.join(data, 'claude-session-rows.json'), 'utf8'), new RegExp(id(1)));
});

test('a saved secret is never in the file, also when saved after its row was written', async (t) => {
  reset();
  const data = path.join(config, 'data-3');
  const file = path.join(data, 'claude-session-rows.json');
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const secret = 'sk-"quoted"-9f8e7d6c5b4a';
  put('-w-a', 1, line(1, { text: `use ${secret} please` }));
  put('-w-a', 2);
  put('-w-a', 3, line(3, { extra: { isSidechain: true } }));
  const make = () => lister({ cache: rowCache(() => root, { dir: () => data }) });
  const one = make();
  await one.same('before it is a secret');
  await appWriter.flush();
  assert.match(fs.readFileSync(file, 'utf8'), /9f8e7d6c5b4a/);
  redactor.add('TOKEN', secret);
  assert.equal(fs.existsSync(file), false, 'the file goes the moment the value is saved');
  await appWriter.flush();
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /9f8e7d6c5b4a/);
  const next = make();
  await next.same('the next run reads that one again');
  assert.deepEqual(next.s.count, { full: 0, one: 1 });
  await appWriter.flush();
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /9f8e7d6c5b4a/);
});

test('an SDK whose version cannot be read keeps nothing on disk', () => {
  assert.match(sdkVersion(), /^\d+\.\d+/);
  assert.equal(
    sdkVersion(() => {
      throw new Error('not installed');
    }),
    null,
  );
});

test('typing eight letters does no full listing, and a new or renamed chat is found at once', async () => {
  reset();
  put('-w-a', 1, line(1, { text: 'alpha' }));
  put('-w-a', 2, line(2, { text: 'beta', cwd: null }));
  const s = counted();
  const claude = createTranscripts({ sdk: async () => s, sessions: new Map() }, null);
  await claude.listSessions(200, 0);
  assert.equal(s.count.full, 1);
  for (const q of ['q', 'qj', 'qjx', 'qjxk', 'qjxkv', 'qjxkvw', 'qjxkvwq', 'qjxkvwqj'])
    assert.deepEqual(await claude.searchSessions(q), []);
  assert.deepEqual(s.count, { full: 1, one: 0 });
  put('-w-a', 3, line(3, { text: 'gamma new' }));
  assert.equal((await claude.searchSessions('gamma'))[0].sessionId, id(3));
  fs.appendFileSync(at('-w-a', 1), `${JSON.stringify({ type: 'custom-title', customTitle: 'delta', sessionId: id(1) })}\n`);
  assert.equal((await claude.searchSessions('delta'))[0].sessionId, id(1));
  assert.equal(s.count.full, 1);
});

test('the folder a row lacks is looked for once while its transcript stays the same', async () => {
  reset();
  put('-w-a', 1, line(1, { cwd: null }));
  put('-w-a', 2);
  const { rows, list } = lister();
  let looks = 0;
  let found: string | undefined;
  const look = async () => (looks++, found);
  const lacking = async () => of(await list(), 1);
  assert.equal(await rows.folder(await lacking(), look), undefined);
  assert.equal(await rows.folder(await lacking(), look), undefined);
  assert.equal(looks, 1, 'also when it has none');
  put('-w-a', 1, line(1, { cwd: null, text: 'more' }));
  found = '/w/found';
  assert.equal(await rows.folder(await lacking(), look), '/w/found');
  assert.equal(await rows.folder(await lacking(), look), '/w/found');
  assert.equal(looks, 2);
  assert.equal(await rows.folder({ sessionId: id(9) }, look), '/w/found', 'a row of no pass is simply looked for');
});

test('the pages stay cut from their first listing while a search looks again', async () => {
  let n = 0;
  const release: (() => void)[] = [];
  const list = createSessionList(
    async () => ({ listSessions: () => new Promise((done) => release.push(() => done([{ sessionId: `s${++n}` }]))) }),
    async () => {},
  );
  const tick = () => new Promise((done) => setImmediate(done));
  const first = list(1, 0);
  const searching = list.all();
  await tick();
  assert.equal(release.length, 1, 'one pass shared');
  release.shift()?.();
  assert.deepEqual(await first, [{ sessionId: 's1' }]);
  await searching;
  const again = list.all();
  await tick();
  release.shift()?.();
  assert.deepEqual(await again, [{ sessionId: 's2' }]);
  assert.deepEqual(await list(0, 1), [], 'a later page is of the first listing');
});

test('copies of one session and sessions of one moment keep the listing order', async () => {
  reset();
  const long = `-w-${'y'.repeat(230)}`;
  put('-w-a', 1, line(1), 1_767_100_000);
  put('-w-b', 1, line(1), 1_767_100_000);
  put('-w-a', 3, line(3), 1_767_100_000);
  put('-w-a', 2, line(2), 1_767_100_000);
  put(long, 4, line(4, { text: 'older, in a long folder' }), 1_767_000_000);
  put('-w-a', 4, line(4), 1_767_100_001);
  const { same, s } = lister();
  await same('first pass');
  await same('again');
  // the older copy's row cannot be asked for, so each pass goes to the listing, as with no kept rows
  assert.equal(s.count.full, 2);
  fs.rmSync(at(long, 4));
  await same('without it');
  await same('and the kept rows sorted');
  assert.equal(s.count.full, 2);
});

test('a row lacking its folder whose transcript is gone, and hits by title and by text, keep what they have', async () => {
  reset();
  put('-w-a', 1, line(1, { cwd: null, text: 'first words' }));
  put('-w-a', 2, line(2, { cwd: null }) + line(21, { cwd: null, text: 'needle deep inside' }));
  const gone = { sessionId: id(9), summary: 'gone', lastModified: 1 };
  const fake = createTranscripts(
    { sdk: async () => ({ listSessions: async () => [gone], getSessionInfo: async () => undefined }), sessions: new Map() },
    null,
  );
  reset();
  assert.deepEqual(await fake.listSessions(1, 0), [{ ...gone, cwd: undefined }]);
  put('-w-a', 1, line(1, { cwd: null, text: 'first words' }));
  put('-w-a', 2, line(2, { cwd: null }) + line(21, { cwd: null, text: 'needle deep inside' }));
  const claude = createTranscripts({ sdk: async () => sdk, sessions: new Map() }, null);
  assert.equal((await claude.searchSessions('first words'))[0].sessionId, id(1));
  assert.equal((await claude.searchSessions('needle deep'))[0]?.sessionId, id(2));
});
