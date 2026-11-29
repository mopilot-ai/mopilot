// Composer drafts without audio: a reload gets its own back, a restart's first window takes the last run's, the last writer wins per chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createComposerDrafts } = require('../electron/platform/composerDrafts.cjs');

function root(t: any) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'composer-drafts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return () => path.join(dir, 'user-data');
}
const d = (text: string, extra: any = {}) => ({ text, attachments: [], ...extra });
const file = (r: () => string) => path.join(r(), 'composer-drafts.json');

test('a restart hands the last run’s drafts to the first window that asks, once', (t) => {
  const r = root(t);
  const run = createComposerDrafts(r);
  run.set('chat', d('Half a thought'), 1);
  run.set('home', d('', { goal: true }), 2);
  run.set('file', { text: '', attachments: [{ kind: 'file', path: '/n.md', name: 'n.md' }] }, 2);
  const next = createComposerDrafts(r);
  assert.deepEqual(next.drafts(7), {
    chat: d('Half a thought'),
    home: d('', { goal: true }),
    file: { text: '', attachments: [{ kind: 'file', path: '/n.md', name: 'n.md' }] },
  });
  assert.deepEqual(next.drafts(8), {}, 'a second window does not get them too');
  assert.equal(next.drafts(7).chat.text, 'Half a thought', 'a reload of the first window gets them back');
});

test('the last window to type in a chat is the one whose draft is kept, never both joined', (t) => {
  const r = root(t);
  const run = createComposerDrafts(r);
  run.set('chat', d('fix the bug'), 1);
  run.set('chat', d('fix the bug in parser'), 2);
  assert.deepEqual(createComposerDrafts(r).drafts(9), { chat: d('fix the bug in parser') });
});

test('a closed window’s drafts go to the next window that asks', (t) => {
  const run = createComposerDrafts(root(t));
  run.set('chat', d('left behind'), 1);
  assert.deepEqual(run.drafts(2), {});
  run.close(1);
  assert.deepEqual(run.drafts(2), { chat: d('left behind') });
  assert.deepEqual(run.drafts(1), {}, 'now window 2 owns it');
});

test('an empty draft, a sent one or a deleted chat’s leaves the file', (t) => {
  const r = root(t);
  const run = createComposerDrafts(r);
  run.set('blank', d('   '), 1);
  assert.equal(fs.existsSync(file(r)), false, 'nothing to keep, nothing written');
  run.set('sent', d('hello'), 1);
  run.set('deleted', d('bye'), 1);
  run.set('sent', d(''), 1);
  run.delete('deleted');
  run.delete('never');
  run.set('never', d(''), 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file(r), 'utf8')), { version: 1, records: {} });
  assert.deepEqual(createComposerDrafts(r).drafts(), {});
});

test('a draft with no text field counts by its attachments', (t) => {
  const run = createComposerDrafts(root(t));
  run.set('k', { attachments: [] }, 1);
  assert.deepEqual(run.drafts(1), {});
});

test('bad input is refused; a newer build’s file is left alone and refused', (t) => {
  const r = root(t);
  const run = createComposerDrafts(r);
  assert.throws(() => run.set('', d('x')), /Invalid composer draft/);
  assert.throws(() => run.set('k', null), /Invalid composer draft/);
  assert.throws(() => run.set('k', { text: 'x' }), /Invalid composer draft/);
  fs.mkdirSync(r(), { recursive: true });
  fs.writeFileSync(file(r), '{"version":2,"records":{}}');
  const newer = createComposerDrafts(r);
  assert.throws(() => newer.drafts(), /newer version/);
  assert.throws(() => newer.set('k', d('x')), /newer version/);
  assert.throws(() => newer.delete('k'), /newer version/);
  assert.equal(fs.readFileSync(file(r), 'utf8'), '{"version":2,"records":{}}');
  fs.writeFileSync(file(r), '{"version":1,"records":null}');
  assert.deepEqual(createComposerDrafts(r).drafts(), {});
  fs.writeFileSync(file(r), '{"version":1}');
  assert.deepEqual(createComposerDrafts(r).drafts(), {});
  fs.writeFileSync(file(r), '{"version":1,"records":"not a map"}');
  assert.deepEqual(createComposerDrafts(r).drafts(), {});
});
