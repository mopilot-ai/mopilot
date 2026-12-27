// A large paste is kept in the app's own data folder, not the temp folder macOS empties after three days: private, pruned after 30 days, copied to its chat when sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createPastedTexts, PASTED_TEXT_KEEP_MS } = require('../electron/platform/pastedTexts.cjs');
const { createChatPictures } = require('../electron/platform/chatPictures.cjs');

function world(t: any) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pasted-texts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let now = Date.now();
  const root = path.join(dir, 'pasted-text');
  const texts = createPastedTexts({ root: () => root, now: () => now });
  return { dir, root, texts, advance: (ms: number) => (now += ms), at: () => now };
}

test('a paste is written 0600 in a 0700 folder under the data folder, named once per paste', async (t) => {
  const w = world(t);
  const [a, b] = [await w.texts.save('one'), await w.texts.save('two')];
  assert.notEqual(a, b, 'two pastes in the same millisecond get their own files');
  assert.equal(path.dirname(a), w.root);
  assert.match(path.basename(a), /^pasted-text-\d+-[0-9a-f]{6}\.txt$/);
  assert.equal(fs.readFileSync(a, 'utf8'), 'one');
  assert.equal(fs.statSync(a).mode & 0o777, 0o600);
  assert.equal(fs.statSync(w.root).mode & 0o777, 0o700);
});

test('a non-string or an oversize paste is refused and writes nothing', async (t) => {
  const w = world(t);
  assert.equal(await w.texts.save(42), null);
  assert.equal(await w.texts.save('a'.repeat(8 * 1024 * 1024 + 1)), null);
  assert.equal(fs.existsSync(w.root), false);
});

test('an unsent paste stays 30 days: a 29-day-old one survives the next paste, a 31-day-old one and only it goes', async (t) => {
  const w = world(t);
  const keep = await w.texts.save('keep');
  const gone = await w.texts.save('gone');
  const stray = path.join(w.root, 'notes.txt');
  fs.writeFileSync(stray, 'mine');
  const age = (file: string, days: number) => {
    const when = (w.at() - days * 86_400_000) / 1000;
    fs.utimesSync(file, when, when);
  };
  assert.equal(PASTED_TEXT_KEEP_MS, 30 * 86_400_000);
  age(keep, 29);
  age(gone, 31);
  age(stray, 90);
  await w.texts.save('next');
  assert.equal(fs.existsSync(keep), true);
  assert.equal(fs.existsSync(gone), false);
  assert.equal(fs.existsSync(stray), true, 'only its own files are pruned');
});

test('a file another paste removed between the listing and the look is skipped, any other failure is raised', async (t) => {
  const w = world(t);
  fs.mkdirSync(w.root, { recursive: true });
  // a dangling link lists but cannot be looked at
  fs.symlinkSync(path.join(w.dir, 'nowhere'), path.join(w.root, 'pasted-text-1-aaaaaa.txt'));
  assert.ok(await w.texts.save('fine'));
  const blocked = createPastedTexts({ root: () => path.join(w.dir, 'not-a-folder', 'x') });
  fs.writeFileSync(path.join(w.dir, 'not-a-folder'), '');
  await assert.rejects(() => blocked.save('x'));
  // a stat error that is not "gone" is raised
  const loop = path.join(w.root, 'pasted-text-2-bbbbbb.txt');
  fs.symlinkSync(loop, loop);
  await assert.rejects(() => w.texts.save('again'), { code: 'ELOOP' });
});

test('owns tells its own files from any other path', (t) => {
  const w = world(t);
  assert.equal(w.texts.owns(path.join(w.root, 'pasted-text-1.txt')), true);
  assert.equal(w.texts.owns(path.join(w.root, 'sub', 'a.txt')), true);
  assert.equal(w.texts.owns(w.root), false);
  assert.equal(w.texts.owns(path.join(w.root, '..', 'other.txt')), false);
  assert.equal(w.texts.owns(path.join(w.dir, 'chat-pictures', 'a.png')), false);
  assert.equal(w.texts.owns(undefined), false);
  assert.equal(w.texts.owns(42), false);
});

test('a sent paste is copied into its chat folder and the chat keeps it when the unsent file is pruned', async (t) => {
  const w = world(t);
  const kept = path.join(w.dir, 'chat-pictures');
  const pictures = createChatPictures({ root: () => kept, pasted: (f: string) => w.texts.owns(f) });
  const file = await w.texts.save('the whole log');
  const chip = { kind: 'file', path: file, name: 'pasted-text.txt', bytes: 13 };
  const mine = path.join(w.dir, 'mine.txt');
  fs.writeFileSync(mine, 'x');
  assert.equal(pictures.wants([chip]), true);
  assert.equal(pictures.wants([{ kind: 'file', path: mine, name: 'mine.txt' }]), false, "the user's own file keeps its path");
  assert.equal(pictures.wants([{ kind: 'image', path: file, name: 'a.png' }]), false, 'an image there is not a paste');
  const [sent] = await pictures.keep('chat-1', [chip]);
  assert.ok(sent.path.startsWith(kept), 'in the chat folder');
  assert.equal(path.basename(sent.path), 'pasted-text-' + path.basename(file).slice('pasted-text-'.length));
  assert.equal(sent.bytes, 13);
  assert.equal(sent.name, 'pasted-text.txt');
  assert.equal(fs.readFileSync(sent.path, 'utf8'), 'the whole log');
  assert.equal(fs.statSync(sent.path).mode & 0o777, 0o600);
  fs.rmSync(file);
  assert.equal(fs.readFileSync(sent.path, 'utf8'), 'the whole log');
  // the chat's deletion takes it
  await pictures.remove('chat-1');
  assert.equal(fs.existsSync(sent.path), false);
});
