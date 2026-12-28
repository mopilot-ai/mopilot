// electron/platform/messagePath.cjs: a path a reply names resolves to the file or folder there ("~" is home, a
// relative path is in the chat's folder), or null for nothing there, an unreadable path or text that is no path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolveMessagePath, MAX_PATH } = require('../electron/platform/messagePath.cjs');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'message-path-')));
const home = path.join(tmp, 'home');
const repo = path.join(tmp, 'repo');
fs.mkdirSync(path.join(home, 'Downloads', 'film v2'), { recursive: true });
fs.writeFileSync(path.join(home, 'Downloads', 'film_9x16.mp4'), '');
fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
fs.writeFileSync(path.join(repo, 'src', 'a.ts'), '');

test('"~" is the home folder: a folder (its trailing slash dropped), a file, home itself', async () => {
  assert.deepEqual(await resolveMessagePath('~/Downloads/film v2/', repo, home), {
    path: path.join(home, 'Downloads', 'film v2'),
    kind: 'dir',
    opens: true,
  });
  assert.deepEqual(await resolveMessagePath('~/Downloads/film_9x16.mp4', null, home), {
    path: path.join(home, 'Downloads', 'film_9x16.mp4'),
    kind: 'file',
    opens: true,
  });
  assert.deepEqual(await resolveMessagePath('~', null, home), { path: home, kind: 'dir', opens: true });
  // "~user" is no home folder of ours: a relative name in the chat's folder, which has none
  assert.equal(await resolveMessagePath('~Downloads', repo, home), null);
});

test('a relative path is in the chat folder and needs one; an absolute path needs none', async () => {
  assert.deepEqual(await resolveMessagePath('src/a.ts', repo, home), { path: path.join(repo, 'src', 'a.ts'), kind: 'file', opens: true });
  assert.deepEqual(await resolveMessagePath('./src/../src/', repo, home), { path: path.join(repo, 'src'), kind: 'dir', opens: true });
  assert.equal(await resolveMessagePath('src/a.ts', null, home), null);
  assert.equal(await resolveMessagePath('src/a.ts', 'relative/cwd', home), null);
  assert.deepEqual(await resolveMessagePath(path.join(repo, 'src', 'a.ts'), undefined, home), {
    path: path.join(repo, 'src', 'a.ts'),
    kind: 'file',
    opens: true,
  });
  assert.deepEqual(await resolveMessagePath('/', null), { path: '/', kind: 'dir', opens: true });
});

test('nothing there, something that is neither file nor folder, and text that is no path are null', async () => {
  assert.equal(await resolveMessagePath('src/missing.ts', repo, home), null);
  assert.equal(await resolveMessagePath('/dev/null', repo, home), null);
  for (const text of ['', 'a\0b', 'x'.repeat(MAX_PATH + 1), 42, null, undefined])
    assert.equal(await resolveMessagePath(text, repo, home), null);
  // the real home folder is the default
  assert.equal((await resolveMessagePath('~', null))?.path, os.homedir());
});

test('a stat that never answers (a stalled network mount) reads as nothing there after the timeout', async () => {
  const hung = () => new Promise<never>(() => {});
  assert.equal(await resolveMessagePath('/Volumes/NAS/film.mp4', null, home, { stat: hung, timeoutMs: 5 }), null);
  // a stat that answers in time is used as is
  const quick = async () => fs.statSync(repo);
  assert.deepEqual(await resolveMessagePath('/elsewhere', null, home, { stat: quick, timeoutMs: 1000 }), {
    path: '/elsewhere',
    kind: 'dir',
    // its real path was not found: nothing says it is safe to open
    opens: false,
  });
  // a look inside that never answers says nothing either
  const slowInside = (p: string) => (p === repo ? quick() : hung());
  assert.deepEqual(await resolveMessagePath(repo, null, home, { stat: slowInside, timeoutMs: 50 }), {
    path: repo,
    kind: 'dir',
    opens: false,
  });
});

test('only a document or a plain folder opens at a click: a script, a program or an app, or a link to one, does not', async () => {
  const at = (name: string) => path.join(repo, 'named', name);
  // a dot in a folder's name says nothing; an app is one by its name, any other bundle by what is in it
  const folders = ['.', '0.4.186', '.github', 'socket.io', 'my.project'];
  const bundles = ['MyApp.app', 'Resize.workflow'];
  for (const name of [...folders, 'MyApp.app', 'Resize.workflow/Contents']) fs.mkdirSync(at(name), { recursive: true });
  // a file by that name is no bundle
  fs.writeFileSync(at('my.project/Contents'), '');
  const documents = [
    'notes.md',
    'a.log',
    'page.html',
    'pic.PNG',
    'raw.heic',
    'doc.pdf',
    'sheet.xlsx',
    'deck.key',
    'main.tsx',
    'board.canvas.tsx',
  ];
  // no extension: text, unless it may be run
  documents.push('README', 'Makefile', '.zshrc');
  const programs = ['setup.command', 'run', 'build.js', 'tool.bat', 'a.ps1', 'b.py', 'c.sh', 'x.zip', 'y.dmg', 'z.terminal', 'u.webloc'];
  for (const name of [...documents, ...programs]) fs.writeFileSync(at(name), '');
  fs.chmodSync(at('run'), 0o755);
  fs.symlinkSync(at('setup.command'), at('readme.md'));
  fs.symlinkSync(at('MyApp.app'), at('docs'));
  const opens = async (name: string) => (await resolveMessagePath(at(name), null))?.opens;
  for (const name of [...documents, ...folders]) assert.equal(await opens(name), true, name);
  for (const name of [...programs, ...bundles, 'readme.md', 'docs']) assert.equal(await opens(name), false, name);
});
