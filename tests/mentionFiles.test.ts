// src/lib/mentionFiles.ts: which files the @ list offers and the parent folder a row shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MENTION_FILE_ROWS, mentionFiles, mentionablePath, parentFolder } from '../src/lib/mentionFiles.ts';

test('a path through an ignored folder is dropped, judged below the searched folder when it lies there', () => {
  assert.equal(mentionablePath('src/a.ts'), true);
  assert.equal(mentionablePath('node_modules/a/index.js'), false);
  assert.equal(mentionablePath('packages/x/dist/a.js'), false);
  assert.equal(mentionablePath('.git/config'), false);
  assert.equal(mentionablePath('/work/build/app/src/a.ts', '/work/build/app'), true);
  assert.equal(mentionablePath('/work/build/app/dist/a.ts', '/work/build/app/'), false);
  assert.equal(mentionablePath('/elsewhere/a.ts', '/work'), true);
  assert.equal(mentionablePath('build.ts'), true);
});

test('mentionFiles keeps the first 8 that pass', () => {
  const files = [{ path: 'dist/x' }, ...Array.from({ length: 20 }, (_, i) => ({ path: `f${i}` }))];
  const out = mentionFiles(files);
  assert.equal(out.length, MENTION_FILE_ROWS);
  assert.equal(out[0].path, 'f0');
});

test('parentFolder: the folder above, nothing at the top, a folder written with its slash', () => {
  assert.equal(parentFolder('a/b/c.md'), 'a/b');
  assert.equal(parentFolder('c.md'), '');
  assert.equal(parentFolder('a/b/'), 'a');
  assert.equal(parentFolder('/c.md'), '/');
  assert.equal(parentFolder('/a/c.md'), '/a');
});
