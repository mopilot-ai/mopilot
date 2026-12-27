// What the kept session rows never hold: the start of a cut secret, an answer a failed read gave, and a hand-over the
// SDK passes over.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { syncBuiltinESMExports } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {
  createSessionRows,
  rowCache,
  MOST_ASKED,
  findSessionCwd,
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
  EVERY,
  lister,
  of,
} from './support/session-rows-kit.ts';

test('the start of a saved secret, left by the cut of a long prompt, is never in the file', async (t) => {
  reset();
  const data = path.join(config, 'data-cut');
  const file = path.join(data, 'claude-session-rows.json');
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const long = 'zq7Kd0-Wm2xPa9Lr4Tc8Bn1Vf6Hs3Jg5Ye0UiQo';
  const short = 'Xy9#kQ2m!v7Z';
  const words = 'correct horse battery staple';
  put('-w-a', 1, line(1, { text: `${'a'.repeat(170)} ${long} and more` }));
  put('-w-a', 2, line(2, { text: `${'b'.repeat(188)} ${short} and more` }));
  put('-w-a', 3, line(3, { text: `${'c'.repeat(191)} ${words} and more` }));
  const make = () => lister({ cache: rowCache(() => root, { dir: () => data }) });
  const text = () => fs.readFileSync(file, 'utf8');
  await make().same('before they are secrets');
  await appWriter.flush();
  assert.match(text(), /zq7Kd0-Wm2/);
  redactor.add('LONG', long);
  redactor.add('SHORT', short);
  redactor.add('WORDS', words);
  assert.equal(fs.existsSync(file), false, 'the file goes the moment a value is saved');
  await appWriter.flush();
  for (const start of [/zq7K/, /Xy9#/, /c corr/]) assert.doesNotMatch(text(), start);
  const next = make();
  await next.same('the next run reads them again');
  await appWriter.flush();
  for (const start of [/zq7K/, /Xy9#/, /c corr/]) assert.doesNotMatch(text(), start);
});

/** `file` cannot be opened, for this module and for the SDK, until the returned function is called. */
function unopenable(file: string, only = Number.POSITIVE_INFINITY) {
  const open = fs.promises.open;
  let left = only;
  const patched = mock.method(fs.promises, 'open', async (p: any, ...rest: any[]) => {
    if (String(p).endsWith(file) && left-- > 0) throw Object.assign(new Error('too many open files'), { code: 'EMFILE' });
    return (open as any)(p, ...rest);
  });
  syncBuiltinESMExports();
  return () => {
    patched.mock.restore();
    syncBuiltinESMExports();
  };
}

test('a saved secret in a pasted diff is not in the file either, though a diff keeps its file names', async (t) => {
  reset();
  const data = path.join(config, 'data-diff');
  const file = path.join(data, 'claude-session-rows.json');
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const value = 'mR4-made-up-value-7Qx';
  put('-w-a', 1, line(1, { text: `diff --git a/.env b/.env\n+TOKEN=${value}` }));
  await lister({ cache: rowCache(() => root, { dir: () => data }) }).same('before it is a secret');
  await appWriter.flush();
  assert.ok(fs.readFileSync(file, 'utf8').includes(value));
  redactor.add('TOKEN_IN_DIFF', value);
  await appWriter.flush();
  assert.equal(fs.readFileSync(file, 'utf8').includes(value), false);
  assert.equal(redactor.holds('diff --git a/x b/x'), false);
});

test('a read that failed never keeps a session out of the list', async () => {
  for (const when of ['first pass', 'one ask']) {
    reset();
    const data = path.join(config, `data-failed-${when.replace(' ', '-')}`);
    put('-w-a', 1);
    put('-w-a', 2);
    const make = () => lister({ cache: rowCache(() => root, { dir: () => data }) });
    const one = make();
    if (when === 'one ask') {
      await one.same('before');
      put('-w-a', 3);
    }
    const i = when === 'one ask' ? 3 : 1;
    const restore = unopenable(`${id(i)}.jsonl`);
    assert.equal(of(await one.list(), i), undefined, 'the SDK leaves out what it cannot read');
    restore();
    assert.ok(of(await one.same(`${when}: readable again`), i));
    await appWriter.flush();
    assert.ok(of(await make().same(`${when}: the next run`), i));
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test('an answer lost to one failed read is asked once more, and one only the listing lost is not believed', async () => {
  reset();
  put('-w-a', 1);
  let lost = 0;
  const flaky = { getSessionInfo: async (i: string, o: any) => (lost-- > 0 ? undefined : sdk.getSessionInfo(i, o)) };
  const rows = createSessionRows();
  const without = async (n: number) => (await sdk.listSessions(EVERY)).filter((r: any) => r.sessionId !== id(n));
  const list = () => rows.all(flaky, () => without(0));
  await list();
  put('-w-a', 2);
  lost = 1;
  assert.ok(of(await list(), 2));
  // the listing fails to read one this process can read: not kept, and asked alone next pass
  reset();
  put('-w-a', 1);
  put('-w-a', 2);
  const other = createSessionRows();
  assert.equal(of(await other.all(sdk, () => without(2)), 2), undefined);
  assert.ok(of(await other.all(sdk, () => without(2)), 2));
  // also when a row of it was kept and another transcript's change brought the listing
  for (let i = 10; i <= 10 + MOST_ASKED; i++) put('-w-a', i);
  await other.all(sdk, () => without(1));
  assert.ok(of(await other.all(sdk, () => without(1)), 1));
});

test('a name file that could not be read leaves no row without its name', async () => {
  reset();
  put('-w-a', 1);
  put('-w-a', 2);
  fs.mkdirSync(path.join(root, '-w-a', id(1)));
  const name = path.join(root, '-w-a', id(1), 'custom-title.json');
  fs.writeFileSync(name, JSON.stringify({ customTitle: 'beside' }));
  const nameless = async () => (await sdk.listSessions(EVERY)).map((r: any) => ({ ...r, customTitle: undefined }));
  let full = 0;
  const rows = createSessionRows();
  await rows.all(sdk, () => (full++, nameless()));
  assert.equal(of(await rows.all(sdk, () => (full++, nameless())), 1).customTitle, 'beside');
  assert.equal(full, 1);
  // one that cannot be read at all is asked for again, and a damaged one names nothing
  fs.rmSync(name);
  fs.mkdirSync(name);
  const again = lister();
  await again.same('unreadable name');
  await again.same('still unreadable');
  assert.deepEqual(again.s.count, { full: 1, one: 1 });
  fs.rmdirSync(name);
  fs.writeFileSync(name, '{');
  await again.same('damaged');
  await again.same('kept');
  assert.equal(again.s.count.one, 2);
});

test('a folder that could not be looked for is looked for again', async () => {
  reset();
  put('-w-a', 1, line(1, { cwd: null }));
  const rows = createSessionRows();
  const lacking = async () => (await rows.all(sdk, () => sdk.listSessions(EVERY)))[0];
  assert.equal(
    await rows.folder(await lacking(), async (failed: () => void) => {
      failed();
      return undefined;
    }),
    undefined,
  );
  assert.equal(await rows.folder(await lacking(), async () => '/w/found'), '/w/found');
  const said: string[] = [];
  const failed = () => said.push('failed');
  assert.equal(await findSessionCwd(id(1), null, failed), undefined);
  const restore = unopenable(`${id(1)}.jsonl`);
  assert.equal(await findSessionCwd(id(1), at('-w-a', 1), failed), undefined);
  restore();
  assert.equal(said.length, 2);
  assert.equal(await findSessionCwd(id(1), at('-w-a', 1), failed), undefined);
  assert.equal(said.length, 2, 'a transcript that names no folder was looked through');
});

test('a hand-over the conversation went on after costs one ask, as the SDK passes over it', async () => {
  reset();
  put('-w-a', 1);
  put('-w-a', 2);
  const answer = `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', content: [] } })}\n`;
  fs.appendFileSync(at('-w-a', 1), continuedTo(1, 2) + answer);
  const { s, same } = lister();
  assert.ok(of(await same('first pass'), 1));
  for (let pass = 0; pass < 8; pass++) {
    fs.appendFileSync(at('-w-a', 2), line(40 + pass));
    await same(`the other one is written, pass ${pass}`);
  }
  assert.deepEqual(s.count, { full: 1, one: 8 });
  // each of these lines, after a hand-over, is read as the SDK reads it
  const user = (content: any, extra: any = {}) => JSON.stringify({ type: 'user', message: { role: 'user', content }, ...extra });
  const said = (o: any) => JSON.stringify({ type: 'assistant', ...o });
  const after = [
    user('go on'),
    user([{ type: 'text', text: 'go on' }]),
    user([
      { type: 'tool_result', content: 'x' },
      { type: 'text', text: 'go on' },
    ]),
    user('meta', { isMeta: true }),
    user('summary', { isCompactSummary: true }),
    user('<local-command-stdout>x</local-command-stdout>'),
    user('[Request interrupted by user]'),
    user([{ type: 'image' }]),
    JSON.stringify({ type: 'user' }),
    said({ message: { stop_reason: null } }),
    said({ isApiErrorMessage: true, message: { stop_reason: 'stop_sequence' } }),
    said({}),
    JSON.stringify({ type: 'continued-in', continuedInSessionId: 'nowhere' }),
    JSON.stringify({ type: 'progress', note: '"type":"continued-in"' }),
    '{"type":"user", cut',
  ];
  for (const [n, text] of after.entries()) {
    fs.writeFileSync(at('-w-a', 1), line(1) + continuedTo(1, 2) + `${text}\n`);
    await same(`case ${n}: ${text}`);
    fs.appendFileSync(at('-w-a', 2), line(60 + n));
    await same(`case ${n}, the other one grown`);
  }
});

test('a listed or unlisted hand-over is kept only as far as this process can tell it too', async () => {
  reset();
  put('-w-a', 1);
  put('-w-a', 2);
  fs.appendFileSync(at('-w-a', 1), continuedTo(1, 2));
  const both = async () =>
    [1, 2].map((i) => ({
      sessionId: id(i),
      summary: 's',
      lastModified: fs.statSync(at('-w-a', i)).mtime.getTime(),
      fileSize: fs.statSync(at('-w-a', i)).size,
    }));
  const rows = createSessionRows();
  // listed although its conversation went elsewhere (the SDK could not read that one): asked again
  await rows.all(sdk, both);
  assert.equal(of(await rows.all(sdk, () => sdk.listSessions(EVERY)), 1), undefined);
});

test('a mark that hands nothing over, and a left-out transcript in a folder that cannot be asked, are kept', async () => {
  reset();
  put('-w-a', 1);
  fs.appendFileSync(at('-w-a', 1), `${JSON.stringify({ type: 'progress', data: { type: 'continued-in' } })}\n`);
  put('C--Users-x', 2, line(2, { extra: { isSidechain: true } }));
  // a tail with the mark and no message at all
  put('-w-a', 3, `${JSON.stringify({ type: 'summary', summary: 'only', data: { type: 'continued-in' } })}\n`);
  const { s, same } = lister();
  await same('first pass');
  await same('again');
  assert.deepEqual(s.count, { full: 1, one: 1 }, 'the left-out one was confirmed once');
});

test('rows of an SDK that cannot be told apart are kept in memory alone', async () => {
  reset();
  put('-w-a', 1);
  const data = path.join(config, 'data-untold');
  const { s: asked, same } = lister({ cache: rowCache(() => root, { dir: () => data, version: () => null }) });
  await same('first pass');
  await same('again');
  await appWriter.flush();
  assert.equal(asked.count.full, 1);
  assert.equal(fs.existsSync(data), false);
});

test('a session the SDK lists and no transcript here explains stays in the list: nothing is kept until there is none', async () => {
  reset();
  put('-w-a', 1);
  const { s, rows } = lister();
  let elsewhere = [{ sessionId: id(99), lastModified: 1, summary: 'kept somewhere else' }];
  const pass = () => rows.all(s, async () => [...(await s.listSessions(EVERY)), ...elsewhere]);
  for (const n of [1, 2]) {
    assert.deepEqual(
      (await pass()).map((r: any) => r.sessionId),
      [id(1), id(99)],
    );
    assert.equal(s.count.full, n);
  }
  elsewhere = [];
  for (let n = 0; n < 2; n++)
    assert.deepEqual(
      (await pass()).map((r: any) => r.sessionId),
      [id(1)],
    );
  assert.equal(s.count.full, 3, 'the kept rows serve again');
});
