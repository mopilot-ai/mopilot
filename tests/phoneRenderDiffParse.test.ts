// The diff reader: git and plain unified diffs become files, hunks and numbered lines; text that is not a diff is refused; a long diff is cut to a window of lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const parsePath = '../mobile/src/ui/render/diffParse';
const { parseDiff, windowFiles } = await import(parsePath);

const GIT = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 111..222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,3 +1,3 @@ function f()',
  ' keep',
  '-old',
  '+new',
  ' end',
  '\\ No newline at end of file',
].join('\n');

test('a git diff gives its path, counts and numbered lines (removed lines by old number, the rest by new)', () => {
  const [file, ...rest] = parseDiff(GIT)!;
  assert.deepEqual(rest, []);
  assert.deepEqual(
    { old: file.oldPath, new: file.newPath, added: file.added, removed: file.removed, binary: file.binary },
    { old: 'src/a.ts', new: 'src/a.ts', added: 1, removed: 1, binary: false },
  );
  assert.deepEqual(
    file.hunks.map((h: any) => [h.header, h.from, h.to]),
    [['@@ -1,3 +1,3 @@ function f()', 1, 3]],
  );
  assert.deepEqual(
    file.hunks[0].lines.map((l: any) => [l.kind, l.text, l.no]),
    [
      ['ctx', 'keep', 1],
      ['del', 'old', 2],
      ['add', 'new', 2],
      ['ctx', 'end', 3],
      ['note', 'No newline at end of file', 0],
    ],
  );
});

test('a plain diff has its paths from the --- and +++ lines, /dev/null means none, timestamps and quotes are cut', () => {
  const files = parseDiff(
    '--- /dev/null\t2026-01-01\n+++ b/new.txt\n@@ -0,0 +1,2 @@\n+a\n+b\n--- "a/gone.txt"\n+++ /dev/null\n@@ -1 +0,0 @@\n-x',
  )!;
  assert.deepEqual(
    files.map((f: any) => [f.oldPath, f.newPath, f.added, f.removed]),
    [
      [null, 'new.txt', 2, 0],
      ['gone.txt', null, 0, 1],
    ],
  );
  assert.deepEqual(files[1].hunks[0].lines, [{ id: 0, kind: 'del', text: 'x', no: 1 }]);
});

test('two plain files with no hunk between them, and a removed line that reads like a file header, stay what they are', () => {
  const twice = parseDiff('--- a/one\n+++ b/one\n--- a/two\n+++ b/two\n@@ -1 +1 @@\n--- not a header\n+++ nor this')!;
  assert.deepEqual(
    twice.map((f: any) => f.newPath),
    ['one', 'two'],
  );
  assert.deepEqual(
    twice[1].hunks[0].lines.map((l: any) => [l.kind, l.text]),
    [
      ['del', '-- not a header'],
      ['add', '++ nor this'],
    ],
  );
});

test('a rename, a copy of header lines the reader ignores, a binary file and a pure mode change', () => {
  const files = parseDiff(
    [
      'diff --git a/old.ts b/new.ts',
      'similarity index 90%',
      'rename from old.ts',
      'rename to new.ts',
      'diff --git a/img.png b/img.png',
      'Binary files a/img.png and b/img.png differ',
      'diff --git a/run.sh b/run.sh',
      'old mode 100644',
      'new mode 100755',
      'diff --git a/blob b/blob',
      'GIT binary patch',
      'literal 3',
    ].join('\n'),
  )!;
  assert.deepEqual(
    files.map((f: any) => [f.oldPath, f.newPath, f.binary, f.hunks.length]),
    [
      ['old.ts', 'new.ts', false, 0],
      ['img.png', 'img.png', true, 0],
      ['run.sh', 'run.sh', false, 0],
      ['blob', 'blob', true, 0],
    ],
  );
});

test('a diff line that git cannot name (spaces, odd shapes) still opens a file, and a hunk with no header opens one too', () => {
  const odd = parseDiff('diff --cc merged\n@@ -1 +1 @@\n x')!;
  assert.deepEqual([odd[0].oldPath, odd[0].newPath, odd[0].hunks[0].lines.length], [null, null, 1]);
  const bare = parseDiff('@@ -5,2 +7,2 @@\n a\n-b\n+c\n')!;
  assert.deepEqual(
    bare[0].hunks[0].lines.map((l: any) => [l.kind, l.no]),
    [
      ['ctx', 7],
      ['del', 6],
      ['add', 8],
    ],
  );
});

test('a hunk reads by its counts: blank context lines, CRLF, a count of zero, a diff cut short', () => {
  const [file] = parseDiff('@@ -1,3 +1,3 @@\r\n a\r\n\r\n+b\r\n-c\r\n')!;
  assert.deepEqual(
    file.hunks[0].lines.map((l: any) => [l.kind, l.text, l.no]),
    [
      ['ctx', 'a', 1],
      ['ctx', '', 2],
      ['add', 'b', 3],
      ['del', 'c', 3],
    ],
  );
  const [empty] = parseDiff('@@ -0,0 +0,0 @@')!;
  assert.deepEqual([empty.hunks[0].from, empty.hunks[0].to, empty.hunks[0].lines], [0, 0, []]);
  assert.equal(parseDiff('@@ -1,9 +1,9 @@\n a')!.length, 1, 'a cut-short hunk keeps what it has');
});

test('text that is not a diff gives null: empty, prose, a bad hunk, a bad body line, a stray note, a lone --- line', () => {
  for (const text of [
    '',
    '\n',
    'just some words',
    '@@ nonsense @@',
    '@@ -1 +1 @@\n?bad',
    '\\ No newline',
    '--- only one',
    '--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\nstray words',
    'x\n--- a/x',
  ])
    assert.equal(parseDiff(text), null, JSON.stringify(text));
  // a stray line inside the header block of a file that has no hunk yet is ignored
  assert.equal(parseDiff('diff --git a/x b/x\nsomething new')!.length, 1);
});

test('windowFiles keeps the first lines, counts hunk headers, drops what does not fit and counts what is left', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: 'add', text: `l${i}`, no: i + 1 }));
  const hunk = (n: number) => ({ header: '@@', from: 1, to: n, lines: lines(n) });
  const file = (...sizes: number[]) => ({ oldPath: 'a', newPath: 'a', binary: false, added: 0, removed: 0, hunks: sizes.map(hunk) });
  const bare = { ...file(), binary: true };
  const all = [file(4, 4), file(3), bare];
  const whole = windowFiles(all, 100);
  assert.deepEqual([whole.hidden, whole.files.length], [0, 3]);
  const cut = windowFiles(all, 7);
  // 5 + 2: the first hunk (header and 4 lines), then the second hunk's header and 1 line
  assert.deepEqual([cut.hidden, cut.files.length, cut.files[0].hunks.map((h: any) => h.lines.length)], [3 + 4, 2, [4, 1]]);
  const early = windowFiles(all, 5);
  assert.deepEqual([early.hidden, early.files.length, early.files[0].hunks.length, early.files[1] === bare], [5 + 4, 2, 1, false]);
  assert.equal(early.files[1].binary, true, 'a file with no lines at all is never lost');
});
