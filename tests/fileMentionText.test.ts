// shared/fileMentionText.mjs: the one scanner for `@path`, `@"path with space"` and `[label](path)` file references.
import { test } from 'node:test';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import {
  defaultKnown,
  fileLink,
  fileMentionPath,
  mentionLabel,
  mentionToken,
  scanFileMentions,
  withFileLinks,
} from '../shared/fileMentionText.mjs';

const paths = (text: string, links = false) => scanFileMentions(text, { links }).map((m) => m.path);

test('a quoted mention holds spaces and Chinese; its span covers the quotes; a bare one after it still reads', () => {
  const text = '看 @"docs/My Notes 九州.pdf" 和 @b.ts。';
  assert.deepEqual(scanFileMentions(text), [
    { start: 2, end: 25, token: '@"docs/My Notes 九州.pdf"', path: 'docs/My Notes 九州.pdf' },
    { start: 28, end: 33, token: '@b.ts', path: 'b.ts' },
  ]);
  assert.equal(text.slice(2, 25), '@"docs/My Notes 九州.pdf"');
});

test('a quote that is never closed, a quoted word that is no file, and a folder with spaces', () => {
  assert.deepEqual(paths('@"foo.ts'), []);
  assert.deepEqual(paths('@"just words" and @"my dir/"'), ['my dir/']);
});

test('link form is read only on request, and an @ inside a link stays the link’s', () => {
  const text = 'see [My Notes.pdf](docs/My Notes.pdf) and [x](https://a.test/b.pdf) and [t](mopilot-tab://app?tabId=1)';
  assert.deepEqual(paths(text), []);
  assert.deepEqual(scanFileMentions(text, { links: true }), [
    { start: 4, end: 37, token: '[My Notes.pdf](docs/My Notes.pdf)', path: 'docs/My Notes.pdf', label: 'My Notes.pdf' },
  ]);
  assert.deepEqual(paths('[a@b.ts](c/d.ts)', true), ['c/d.ts']);
  assert.deepEqual(paths('no at, no link'), []);
});

test('escapes in a link: `)`, `\\` and brackets read back as written', () => {
  const link = fileLink('a [b]', 'dir/f(1).ts');
  assert.equal(link, '[a \\[b\\]](dir/f(1\\).ts)');
  assert.deepEqual(scanFileMentions(link, { links: true }), [
    { start: 0, end: link.length, token: link, path: 'dir/f(1).ts', label: 'a [b]' },
  ]);
});

test('mentionToken quotes a name with whitespace only; mentionLabel is the last segment', () => {
  assert.equal(mentionToken('a/b.ts'), '@a/b.ts');
  assert.equal(mentionToken('my dir', true), '@"my dir/"');
  assert.equal(mentionToken('src', true), '@src/');
  assert.equal(mentionToken('a/My File.pdf'), '@"a/My File.pdf"');
  assert.equal(mentionToken('a/My\tFile.pdf'), '@"a/My\tFile.pdf"');
  assert.equal(mentionToken('a/we"ird name.pdf'), '@"a/weird name.pdf"');
  assert.equal(mentionLabel('a/b/c.md'), 'c.md');
  assert.equal(mentionLabel('a\\b\\c.md'), 'c.md');
  assert.equal(mentionLabel('src/lib/'), 'lib');
  assert.equal(mentionLabel('x'), 'x');
  assert.equal(mentionLabel('/'), '');
});

test('withFileLinks: each @ file becomes a link, a link already there is kept, names and mail stay text', () => {
  assert.deepEqual(withFileLinks('read @"docs/My Notes.pdf" and @九州.html, ask @john.doe or me@x.com, [k](a/k.ts)'), {
    text: 'read [My Notes.pdf](docs/My Notes.pdf) and [九州.html](九州.html), ask @john.doe or me@x.com, [k](a/k.ts)',
    files: [
      { label: 'My Notes.pdf', path: 'docs/My Notes.pdf' },
      { label: '九州.html', path: '九州.html' },
      { label: 'k', path: 'a/k.ts' },
    ],
  });
  assert.deepEqual(withFileLinks('nothing here'), { text: 'nothing here', files: [] });
});

test('known types and path rules: bare names need a known type, URLs and long words are not files', () => {
  assert.equal(defaultKnown('a.ts'), true);
  assert.equal(defaultKnown('a.pdf'), true);
  assert.equal(defaultKnown('a.txt'), true);
  assert.equal(defaultKnown('a.doe'), false);
  assert.equal(fileMentionPath('john.doe'), false);
  assert.equal(fileMentionPath('a/john.doe'), true);
  assert.equal(fileMentionPath('https://x.test/a.pdf'), false);
  assert.equal(fileMentionPath(`a/${'x'.repeat(1030)}.ts`), false);
  assert.equal(fileMentionPath('/'), false);
});

test('Codex input: an @ file goes as its link; a message with no text sends what an empty one does', () => {
  const { buildInput } = createRequire(import.meta.url)('../electron/harness/codexParams.cjs');
  assert.equal(buildInput('read @src/a.ts')[0].text, 'read [a.ts](src/a.ts)');
  assert.deepEqual(buildInput(undefined), buildInput(''));
  assert.deepEqual(buildInput(null), buildInput(''));
});
