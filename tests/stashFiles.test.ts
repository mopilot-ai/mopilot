// The files a stashed prompt owns (electron/platform/stashFiles.cjs): copied out of the temp folder when it is stashed, so the
// temp folder's day-old prune cannot take them, copied back on restore, deleted with the entry, and swept when no entry holds them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createStashFiles } = require('../electron/platform/stashFiles.cjs');
const { createPastedTexts } = require('../electron/platform/pastedTexts.cjs');
const { register } = require('../electron/app/ipc/files.cjs');

function world(t: any) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stash-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tmp = path.join(dir, 'tmp');
  const root = path.join(dir, 'prompt-stash');
  fs.mkdirSync(tmp);
  const pastes = path.join(dir, 'pasted-text');
  const files = createStashFiles({ root: () => root, pasted: () => pastes, tmp: () => tmp });
  const paste = (name: string, bytes = name) => {
    const file = path.join(tmp, name);
    fs.writeFileSync(file, bytes);
    return file;
  };
  const own = path.join(dir, 'mine.txt');
  fs.writeFileSync(own, 'mine');
  return { dir, tmp, root, pastes, files, paste, own };
}
const img = (p: string) => ({ kind: 'image', path: p, name: 'p.png' });

test('a pasted picture and a temp file are copied into the entry folder, the person’s own file stays a reference, and the copy outlives the prune', async (t) => {
  const w = world(t);
  const pasted = w.paste('paste-1.png');
  const temp = w.paste('clip.txt');
  const gone = path.join(w.tmp, 'paste-gone.png');
  const sel = { kind: 'selection', path: '', name: 's', text: 'quote' };
  const [a, b, c, d, e] = await w.files.keep('e1', [
    img(pasted),
    { kind: 'file', path: temp, name: 'clip.txt' },
    img(w.own),
    img(gone),
    sel,
  ]);
  assert.ok(a.path.startsWith(w.root) && a.path.endsWith('paste-1.png'));
  assert.ok(b.path.startsWith(w.root) && b.path.endsWith('clip.txt'));
  assert.equal(c.path, w.own, 'a file of the person’s own is not copied');
  assert.equal(d.path, gone, 'a file already gone stays as it was');
  assert.deepEqual(e, sel);
  assert.equal(fs.readFileSync(a.path, 'utf8'), 'paste-1.png');
  assert.equal(fs.statSync(a.path).mode & 0o077, 0, 'private');
  // the temp folder is pruned: the copy is still there
  fs.rmSync(pasted);
  assert.equal(fs.readFileSync(a.path, 'utf8'), 'paste-1.png');
  // the same bytes twice are one file
  const again = w.paste('paste-2.png', 'paste-1.png');
  const [x] = await w.files.keep('e1', [img(again)]);
  assert.equal(path.dirname(x.path), path.dirname(a.path));
});

test('a large pasted text outlives its thirty days in the stash, and a restore puts it back among the pastes', async (t) => {
  const w = world(t);
  const pastes = createPastedTexts({ root: () => w.pastes });
  const file = await pastes.save('a long log');
  const chip = { kind: 'file', path: file, name: 'pasted-text.txt' };
  const [kept] = await w.files.keep('e1', [chip]);
  assert.ok(kept.path.startsWith(w.root));
  // thirty-one days on, the next paste clears what no draft can still hold
  const old = Date.now() / 1000 - 31 * 86_400;
  fs.utimesSync(file, old, old);
  await pastes.save('another paste');
  assert.equal(fs.existsSync(file), false);
  const [back] = await w.files.release('e1', [kept]);
  assert.equal(fs.readFileSync(back.path, 'utf8'), 'a long log');
  assert.ok(pastes.owns(back.path), 'sent, it is copied to its chat like any paste');
  assert.equal(fs.statSync(back.path).mode & 0o077, 0, 'private');
  assert.equal(back.name, 'pasted-text.txt');
});

test('a directory in the temp folder and an unreadable file are left as they were', async (t) => {
  const w = world(t);
  fs.mkdirSync(path.join(w.tmp, 'folder'));
  const dirAtt = { kind: 'file', path: path.join(w.tmp, 'folder'), name: 'folder' };
  const unreadable = w.paste('paste-3.png');
  fs.chmodSync(unreadable, 0);
  const out = await w.files.keep('e1', [dirAtt, img(unreadable)]);
  fs.chmodSync(unreadable, 0o600);
  assert.deepEqual(out, [dirAtt, img(unreadable)]);
});

test('a restore copies the entry’s files back to the temp folder, and only the entry’s own', async (t) => {
  const w = world(t);
  const [kept] = await w.files.keep('e1', [img(w.paste('paste-1.png'))]);
  const [other] = await w.files.keep('e2', [img(w.paste('paste-9.png'))]);
  const [back, foreign, mine] = await w.files.release('e1', [kept, other, img(w.own)]);
  assert.ok(back.path.startsWith(w.tmp) && path.basename(back.path).startsWith('paste-') && back.path.endsWith('-paste-1.png'));
  assert.equal(fs.readFileSync(back.path, 'utf8'), 'paste-1.png');
  assert.equal(foreign.path, other.path, 'another entry’s file is not this one’s to move');
  assert.equal(mine.path, w.own);
  await w.files.drop('e1');
  assert.equal(fs.existsSync(kept.path), false, 'the entry’s copy goes with it');
  assert.equal(fs.existsSync(back.path), true, 'what a restored prompt holds stays');
  assert.equal(fs.existsSync(other.path), true);
  await w.files.drop('never-kept');
});

test('a restore leaves a chip without a path, a folder, and a file that is already gone as they were', async (t) => {
  const w = world(t);
  const [kept] = await w.files.keep('e1', [img(w.paste('paste-1.png'))]);
  const folder = path.join(path.dirname(kept.path), 'sub');
  fs.mkdirSync(folder);
  const noPath = { kind: 'selection', name: 'quote', text: 'q' };
  const aFolder = { kind: 'file', path: folder, name: 'sub' };
  fs.rmSync(kept.path);
  const missing = { kind: 'file', path: kept.path, name: 'gone.png' };
  assert.deepEqual(await w.files.release('e1', [noPath, null, aFolder, missing]), [noPath, null, aFolder, missing]);
});

test('a folder no entry holds is swept at start, but not one made a moment ago, and a root not made yet is fine', async (t) => {
  const w = world(t);
  await w.files.sweep([]);
  const [one] = await w.files.keep('live', [img(w.paste('paste-1.png'))]);
  const [two] = await w.files.keep('dead', [img(w.paste('paste-2.png'))]);
  await w.files.sweep(['live']);
  assert.equal(fs.existsSync(two.path), true, 'made a moment ago: its entry may be saving');
  await w.files.sweep(['live'], Date.now() + 11 * 60_000);
  assert.equal(fs.existsSync(two.path), false);
  assert.equal(fs.existsSync(one.path), true);
  fs.writeFileSync(path.join(w.dir, 'not-a-folder'), '');
  const blocked = createStashFiles({ root: () => path.join(w.dir, 'not-a-folder', 'x'), tmp: () => w.tmp });
  await assert.rejects(blocked.sweep([]), /ENOTDIR/);
  await assert.doesNotReject(w.files.keep('after', []), 'a failed sweep does not stop the next work');
});

test('the IPC handlers reach the same files and ignore a call that names no entry', async (t) => {
  const w = world(t);
  const handlers = new Map<string, any>();
  register(
    { handle: (n: string, f: any) => handlers.set(n, f) } as any,
    { app: { getPath: () => w.dir }, BrowserWindow: {}, dialog: {}, live: {} } as any,
  );
  const call = (n: string, ...a: unknown[]) => handlers.get(n)({}, ...a);
  const os_ = path.join(os.tmpdir(), 'sage-codex-attachments');
  fs.mkdirSync(os_, { recursive: true });
  const pasted = path.join(os_, `paste-test-${process.pid}.png`);
  fs.writeFileSync(pasted, 'ipc');
  t.after(() => fs.rmSync(pasted, { force: true }));
  const [kept] = await call('stash:keep', 'id1', [img(pasted)]);
  assert.ok(kept.path.startsWith(path.join(w.dir, 'prompt-stash')));
  const [back] = await call('stash:release', 'id1', [kept]);
  assert.ok(back.path.startsWith(os_));
  fs.rmSync(back.path, { force: true });
  assert.deepEqual(await call('stash:keep', '', [img(pasted)]), [img(pasted)]);
  assert.deepEqual(await call('stash:release', 7, 'nope'), []);
  assert.equal(await call('stash:drop', ''), undefined);
  await call('stash:drop', 'id1');
  assert.equal(fs.existsSync(kept.path), false);
  await call('stash:sweep', 'not a list');
  await call('stash:sweep', ['', 'id2']);
});
