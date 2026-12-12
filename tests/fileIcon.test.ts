// src/lib/fileIcon.ts and src/components/ui/FileTypeIcon.tsx: one path -> kind -> icon lookup for every file mention surface.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fileBaseName, fileKind } from '../src/lib/fileIcon.ts';
import { FileTypeIcon, fileIcon } from '../src/components/ui/FileTypeIcon.tsx';

const TABLE: [string, string][] = [
  ['a.html', 'html'],
  ['a.HTM', 'html'],
  ['九州行程方案汇总.html', 'html'],
  ['a.ts', 'typescript'],
  ['a.tsx', 'react'],
  ['a.jsx', 'react'],
  ['a.mjs', 'javascript'],
  ['a.py', 'python'],
  ['a.rs', 'rust'],
  ['a.scss', 'css'],
  ['a.go', 'code'],
  ['a.java', 'code'],
  ['a.json', 'json'],
  ['a.md', 'markdown'],
  ['a.pdf', 'pdf'],
  ['a.png', 'image'],
  ['a.svg', 'image'],
  ['a.xlsx', 'spreadsheet'],
  ['a.csv', 'spreadsheet'],
  ['a.docx', 'word'],
  ['a.pptx', 'slides'],
  ['a.ipynb', 'notebook'],
  ['a.sh', 'shell'],
  ['Dockerfile', 'shell'],
  ['a.yaml', 'config'],
  ['a.toml', 'config'],
  ['.env', 'config'],
  ['a.zip', 'archive'],
  ['Makefile', 'build'],
  ['a.sha256', 'hash'],
  ['a.txt', 'text'],
  ['.gitignore', 'text'],
  ['docs/', 'folder'],
  ['a.unknown', 'file'],
  ['README', 'file'],
  ['src/.hidden', 'file'],
];

test('every kind of the table maps from its extensions, case-insensitively, by name for extensionless files', () => {
  for (const [path, kind] of TABLE) assert.equal(fileKind(path), kind, path);
});

test('a folder is a folder with or without its trailing slash, whatever its name looks like', () => {
  assert.equal(fileKind('src', true), 'folder');
  assert.equal(fileKind('weird.pdf', true), 'folder');
  assert.equal(fileKind('weird.pdf/'), 'folder');
});

test('fileBaseName: the last segment, a folder without its slash, a lone slash kept', () => {
  assert.equal(fileBaseName('a/b/c.md'), 'c.md');
  assert.equal(fileBaseName('c.md'), 'c.md');
  assert.equal(fileBaseName('a/b/'), 'b');
  assert.equal(fileBaseName('/'), '/');
  assert.equal(fileBaseName('/Users/me/九州 行程.html'), '九州 行程.html');
});

test('kinds draw distinct glyphs where the table separates them, and the same lookup serves the component', () => {
  assert.notEqual(fileIcon('a.html'), fileIcon('a.pdf'));
  assert.notEqual(fileIcon('a.xlsx'), fileIcon('a.png'));
  assert.notEqual(fileIcon('a/'), fileIcon('a.txt'));
  assert.equal(fileIcon('src', true), fileIcon('src/'));
  const html = renderToStaticMarkup(h(FileTypeIcon, { path: 'x/a.pdf' }));
  assert.match(html, /data-kind="pdf"/);
  assert.match(html, /aria-hidden="true"/);
  assert.match(html, /width="15"/);
  const folder = renderToStaticMarkup(h(FileTypeIcon, { path: 'x', isDir: true, size: 12 }));
  assert.match(folder, /data-kind="folder"/);
  assert.match(folder, /width="12"/);
});
