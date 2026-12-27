// The "Only run if" command's trust: the store signs the commands MoPilot wrote and lists the others as not trusted, a task with a command never reaches the Codex app's or Claude Desktop's folders (electron/platform/scheduleGateTrust.cjs, automationStore.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setup as storeSetup, base } from './support/automation-store/fixture.ts';

const require = createRequire(import.meta.url);
const { createGateTrust } = require('../electron/platform/scheduleGateTrust.cjs');
test('the store keeps a gate and its output switch, keeps the task out of the native apps, drops both with an empty command and refuses bad text', async (t) => {
  const m = storeSetup(t);
  const saved = await m.store.save({ ...base, id: 'g', name: 'G', precheck: ' test -f x ', precheck_output: true, harness: 'claude' });
  assert.equal(saved.precheck, 'test -f x');
  assert.equal(saved.precheck_output, true);
  assert.equal(saved.native_app, null);
  assert.equal(saved.claude_desktop, undefined);
  assert.equal(m.read('mopilot', 'g').precheck, 'test -f x');
  const codex = await m.store.save({ ...base, id: 'c', name: 'C', precheck: 'true' });
  assert.equal(codex.home, 'mopilot', 'the Codex app would run it ungated');
  await assert.rejects(m.store.update('g', { precheck: 'a\0b' }), /null character/);
  const cleared = await m.store.update('g', { precheck: '  ' });
  assert.equal(cleared.precheck, undefined);
  assert.equal(cleared.precheck_output, undefined);
  assert.equal(m.read('mopilot', 'g').precheck, undefined);
  assert.equal(m.read('mopilot', 'g').precheck_sig, undefined, 'no command, no signature');
});

const gatedFile = (id: string, extra = '') =>
  `id = "${id}"\nname = "Old"\nprompt = "p"\nprecheck = "true"\nrrule = "FREQ=DAILY"\nstatus = "ACTIVE"\n${extra}`;
const writeFolder = (root: string, which: string, id: string, text: string) => {
  const folder = path.join(root, which, id);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'automation.toml'), text);
};

test('a gated task found in the Codex app’s folder moves out to MoPilot’s, so the app never runs it ungated, and its command is not trusted', async (t) => {
  const m = storeSetup(t);
  writeFolder(m.root, 'codex', 'old', gatedFile('old'));
  writeFolder(m.root, 'codex', 'old2', gatedFile('old2', 'harness = "codex"\n'));
  assert.deepEqual((await m.store.migrate()).sort(), ['old', 'old2']);
  assert.equal(m.has('codex', 'old'), false);
  assert.equal(m.read('mopilot', 'old').precheck, 'true');
  assert.equal((await m.store.get('old')).precheck_trusted, false, 'a command nobody at MoPilot signed');
});

test('which files are trusted: only MoPilot’s own, signed for that very command; a hand edit, a copied file, the Codex app’s folder and another task’s signature are not', async (t) => {
  const m = storeSetup(t);
  const made = await m.store.save({ ...base, id: 'mine', name: 'Mine', precheck: 'git diff --quiet' });
  assert.equal(made.precheck_trusted, true);
  assert.match(m.read('mopilot', 'mine').precheck_sig, /^[0-9a-f]{64}$/);
  assert.equal('precheck_trusted' in m.read('mopilot', 'mine'), false, 'the flag is listed, never written');
  const sig = m.read('mopilot', 'mine').precheck_sig;
  // a hand edit of the command keeps the old signature, which is for another command
  writeFolder(m.root, 'mopilot', 'mine', gatedFile('mine', `precheck_sig = "${sig}"\n`));
  assert.equal((await m.store.get('mine')).precheck_trusted, false);
  // the same signature copied to another task
  writeFolder(m.root, 'mopilot', 'other', gatedFile('other', `precheck_sig = "${sig}"\n`));
  assert.equal((await m.store.get('other')).precheck_trusted, false);
  // no signature, a malformed one
  writeFolder(m.root, 'mopilot', 'bare', gatedFile('bare'));
  writeFolder(m.root, 'mopilot', 'odd', gatedFile('odd', 'precheck_sig = "xyz"\n'));
  assert.equal((await m.store.get('bare')).precheck_trusted, false);
  assert.equal((await m.store.get('odd')).precheck_trusted, false);
  // a task with no command carries no flag
  const plain = await m.store.save({ ...base, id: 'plain', name: 'Plain' });
  assert.equal('precheck_trusted' in plain, false);
  // the Codex app's folder is never trusted, signed or not
  const good = m.read('mopilot', 'mine');
  writeFolder(m.root, 'codex', 'incodex', gatedFile('incodex', `precheck_sig = "${sig}"\n`));
  assert.equal(good.precheck_sig, sig);
  assert.equal((await m.store.get('incodex')).precheck_trusted, false);
});

test('a command that is untrusted stays so through an edit that leaves it alone, and the dialog’s save (precheck_confirmed) or a changed command makes it the person’s', async (t) => {
  const m = storeSetup(t);
  writeFolder(m.root, 'mopilot', 'x', gatedFile('x'));
  assert.equal((await m.store.get('x')).precheck_trusted, false);
  // a chat or a pause that leaves the command alone does not vouch for it
  assert.equal((await m.store.update('x', { name: 'Renamed' })).precheck_trusted, false);
  assert.equal((await m.store.update('x', { status: 'PAUSED' })).precheck_trusted, false);
  // the dialog's save of the command it showed
  const confirmed = await m.store.update('x', { precheck_confirmed: true });
  assert.equal(confirmed.precheck_trusted, true);
  assert.equal('precheck_confirmed' in m.read('mopilot', 'x'), false, 'never written');
  // a changed command, saved by whoever the tool or the dialog is, is signed for that command
  writeFolder(m.root, 'mopilot', 'y', gatedFile('y'));
  assert.equal((await m.store.update('y', { precheck: 'false' })).precheck_trusted, true);
  // another build of MoPilot (the same key file) reads the same signature
  const keyFile = path.join(m.root, 'gate-key');
  const a = new (require('../electron/platform/automationStore.cjs').AutomationStore)({
    ...m.store.o,
    gateTrust: createGateTrust({ file: keyFile }),
  });
  const b = new (require('../electron/platform/automationStore.cjs').AutomationStore)({
    ...m.store.o,
    gateTrust: createGateTrust({ file: keyFile }),
  });
  await a.save({ ...base, id: 'shared', name: 'S', precheck: 'true' });
  assert.equal((await b.get('shared')).precheck_trusted, true);
});

test('the key is made once, kept owner-only, shared by builds that read the same file; a key that cannot be read proves nothing', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-key-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sub', 'key');
  const one = createGateTrust({ file });
  const sign = (command: string, id = 't', place: any = {}) => one.sign({ id, command, ...place });
  const sig = sign('cmd');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(createGateTrust({ file }).verify({ id: 't', command: 'cmd' }, sig), true);
  assert.equal(createGateTrust({ file }).verify({ id: 't', command: 'other' }, sig), false);
  assert.equal(createGateTrust({ file }).verify({ id: 'u', command: 'cmd' }, sig), false);
  assert.equal(one.verify({ id: 't', command: 'cmd' }, 5), false);
  assert.equal(one.verify({ id: 't', command: 'cmd' }, 'abc'), false);
  // a process-only key is its own
  assert.equal(createGateTrust().verify({ id: 't', command: 'cmd' }, sig), false);
  // another MoPilot made the file between our look and our write: its key stands
  const raced = path.join(dir, 'raced');
  const realWrite = fs.writeFileSync;
  const hex = 'ab'.repeat(32);
  const patched = ((f: any, d: any, o: any) => {
    if (f === raced) {
      realWrite(f, hex);
      return realWrite(f, d, o);
    }
    return realWrite(f, d, o);
  }) as any;
  fs.writeFileSync = patched;
  try {
    const key = createGateTrust({ file: raced });
    assert.equal(key.sign({ id: 't', command: 'c' }).length, 64);
  } finally {
    fs.writeFileSync = realWrite;
  }
  assert.equal(fs.readFileSync(raced, 'utf8'), hex, 'the key that was there first');
  // a folder the key can't be written in is no key at all
  const shut = path.join(dir, 'shut');
  fs.mkdirSync(shut);
  fs.chmodSync(shut, 0o500);
  try {
    if (process.getuid?.() !== 0)
      assert.throws(() => createGateTrust({ file: path.join(shut, 'key') }).sign({ id: 't', command: 'c' }), /EACCES/);
  } finally {
    fs.chmodSync(shut, 0o700);
  }
  // a key file that can't be read (a folder in its place) fails closed
  const broken = path.join(dir, 'broken');
  fs.mkdirSync(broken);
  const bad = createGateTrust({ file: broken });
  assert.equal(bad.verify({ id: 't', command: 'c' }, sig), false);
  assert.throws(() => bad.sign({ id: 't', command: 'c' }));
  // a short or damaged file is never a weaker key
  const short = path.join(dir, 'short');
  fs.writeFileSync(short, 'abcd');
  assert.throws(() => createGateTrust({ file: short }).sign({ id: 't', command: 'c' }), /damaged/);
  assert.equal(createGateTrust({ file: short }).verify({ id: 't', command: 'c' }, sig), false);
});

test('a task with a command never reaches the Codex app’s or Claude Desktop’s folders, also when the command is added later, and the person is told once', async (t) => {
  const m = storeSetup(t);
  // a new task: straight to MoPilot's folder, never to the Codex app
  const fresh = await m.store.save({ ...base, id: 'new', name: 'New', precheck: 'true' });
  assert.equal(m.has('codex', 'new'), false);
  assert.equal(fresh.home, 'mopilot');
  assert.equal(fresh.left_apps, undefined, 'it was never anywhere else');
  // a Codex task that was in the Codex app's folder: adding a command moves it out, and says so in the answer to that save only
  await m.store.save({ ...base, id: 'old', name: 'Old' });
  assert.equal(m.has('codex', 'old'), true);
  const moved = await m.store.update('old', { precheck: 'true' });
  assert.equal(m.has('codex', 'old'), false, 'the Codex app no longer holds it');
  assert.equal(m.has('mopilot', 'old'), true);
  assert.deepEqual(moved.left_apps, ['codex-app']);
  assert.equal((await m.store.update('old', { name: 'Again' })).left_apps, undefined, 'told once');
  assert.equal('left_apps' in m.read('mopilot', 'old'), false);
  // a Claude task Claude Desktop runs: adding a command removes it there
  await m.store.save({ ...base, id: 'cl', name: 'Cl', harness: 'claude' });
  assert.ok(m.desktop.tasks.some((x: any) => x.id === 'cl'));
  const left = await m.store.update('cl', { precheck: 'true' });
  assert.equal(
    m.desktop.tasks.some((x: any) => x.id === 'cl'),
    false,
    'Claude Desktop no longer holds it',
  );
  assert.deepEqual(left.left_apps, ['claude-desktop']);
  assert.equal(left.native_app, null);
});
