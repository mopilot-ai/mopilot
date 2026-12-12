// orca.yaml scripts in main: reading them, what runs only once approved, the skipped-setup record, their IPC and a running script's output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseOrcaScripts, MAX_ORCA_YAML_BYTES, MAX_ORCA_YAML_FIELD_BYTES } from '../shared/vendor/orca-worktrees/orcaScripts.mjs';

const require = createRequire(import.meta.url);
const flags = require('../electron/platform/flags.cjs');
const { createScriptStore, scriptHash, scripts, HASHES_KEPT } = require('../electron/platform/worktreeScripts.cjs');
const { resolveEnvironment, convertToEnvironment } = require('../electron/platform/environmentSource.cjs');
const { setupScriptOf } = require('../electron/platform/chatStart.cjs');
const envScripts = require('../electron/platform/envScripts.cjs');
const environmentIpc = require('../electron/app/ipc/environment.cjs');

/** A project folder and a home of its own: nothing here reads or writes the machine's approvals. */
function project(t: any, yaml?: string) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orcaenv-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  t.mock.method(flags, 'isEnabled', (key: string) => key === 'shared.worktrees.flow');
  const repo = path.join(home, 'app');
  fs.mkdirSync(repo);
  if (yaml !== undefined) fs.writeFileSync(path.join(repo, 'orca.yaml'), yaml);
  return { home, repo };
}
const YAML = 'scripts:\n  setup: |\n    npm ci\n  archive: rm -rf dist\n';

test('an orca.yaml gives its trimmed setup and archive scripts, or says why none', () => {
  assert.deepEqual(parseOrcaScripts(YAML), { ok: true, setup: 'npm ci', archive: 'rm -rf dist' });
  for (const empty of ['', '# only a comment\n', 'issueCommand: x\n', 'scripts:\n  setup:\n'])
    assert.deepEqual(parseOrcaScripts(empty), { ok: true, setup: '', archive: '' });
  const why = (text: string) => (parseOrcaScripts(text) as { reason: string }).reason;
  assert.equal(why('- a list\n'), 'it is not a map of settings');
  assert.equal(why('scripts: npm ci\n'), '`scripts` is not a map');
  assert.equal(why('scripts:\n  setup: [npm]\n'), '`scripts.setup` is not text');
  assert.equal(why(`scripts:\n  archive: ${'x'.repeat(MAX_ORCA_YAML_FIELD_BYTES + 1)}\n`), '`scripts.archive` is larger than 64 KB');
  assert.equal(why(`# ${'x'.repeat(MAX_ORCA_YAML_BYTES)}\n`), 'it is larger than 256 KB');
  assert.equal(why(`# ${'é'.repeat(MAX_ORCA_YAML_BYTES / 2 + 1)}\n`), 'it is larger than 256 KB');
  // a key written twice is not valid YAML: neither script is taken
  assert.equal(why('scripts:\n  setup: a\n  setup: b\n'), 'it is not valid YAML (line 3)');
});

test('approvals are pinned to a script text, per repository and kind, and keep the latest few', (t) => {
  const { home } = project(t);
  const file = path.join(home, 'store', 'scripts.json');
  const store = createScriptStore({ file: () => file });
  assert.equal(store.isApproved('/r', 'setup', 'npm ci'), false);
  assert.equal(store.approvedBefore('/r', 'setup'), false);
  assert.equal(store.approve('/r', 'setup', scriptHash('npm ci')), true);
  assert.equal(store.isApproved('/r', 'setup', '  npm ci\n'), true);
  assert.equal(store.isApproved('/r', 'setup', 'npm ci --force'), false);
  assert.equal(store.isApproved('/r', 'cleanup', 'npm ci'), false);
  assert.equal(store.isApproved('/other', 'setup', 'npm ci'), false);
  assert.equal(store.approvedBefore('/r', 'setup'), true);
  assert.equal(store.approve('/r', 'run', scriptHash('x')), false);
  assert.equal(store.approve('/r', 'setup', 'not a hash'), false);
  for (let i = 0; i < HASHES_KEPT; i++) store.approve('/r', 'setup', scriptHash(`v${i}`));
  assert.equal(store.isApproved('/r', 'setup', 'npm ci'), false, 'the oldest fell off');
  assert.equal(store.isApproved('/r', 'setup', 'v0'), true);
});

test('skipped setups are remembered by worktree until cleared; a broken or unwritable file changes nothing', (t) => {
  const { home } = project(t);
  const file = path.join(home, 'scripts.json');
  const store = createScriptStore({ file: () => file });
  assert.equal(store.skippedRepo('/w'), null);
  assert.equal(store.noteSkipped('/w', '/r'), true);
  assert.equal(store.skippedRepo('/w/'), '/r');
  assert.equal(store.clearSkipped('/w'), true);
  assert.equal(store.skippedRepo('/w'), null);
  fs.writeFileSync(file, '{"approved":[],"skipped":{"/w":7}}');
  assert.equal(store.skippedRepo('/w'), null);
  fs.writeFileSync(file, '{"approved":{"/r\\nsetup":"x"}}');
  assert.equal(store.approvedBefore('/r', 'setup'), false);
  const blocked = createScriptStore({ file: () => path.join(file, 'under-a-file.json') });
  assert.equal(blocked.noteSkipped('/w', '/r'), false);
  const real = createScriptStore({ file: () => path.join(os.userInfo().homedir, '.mopilot', 'never-written-by-a-test.json') });
  assert.equal(real.noteSkipped('/w', '/r'), false);
});

test('only approved orca.yaml scripts reach `setup` and `cleanup`; the rest wait, and say when they changed', (t) => {
  const { repo } = project(t, YAML);
  const first = resolveEnvironment(repo);
  assert.equal(first.source, 'orca');
  assert.deepEqual(first.files, [path.join(repo, 'orca.yaml')]);
  assert.deepEqual([first.setup, first.cleanup], ['', '']);
  assert.deepEqual(first.pending.setup, { script: 'npm ci', hash: scriptHash('npm ci'), changed: false });
  scripts.approve(repo, 'setup', first.pending.setup.hash);
  const second = resolveEnvironment(repo);
  assert.equal(second.setup, 'npm ci');
  assert.deepEqual(Object.keys(second.pending), ['cleanup']);
  fs.writeFileSync(path.join(repo, 'orca.yaml'), 'scripts:\n  setup: npm install\n');
  const changed = resolveEnvironment(repo);
  assert.equal(changed.setup, '');
  assert.equal(changed.pending.setup.changed, true);
  assert.deepEqual(convertToEnvironment(repo), { ok: false, error: 'This project has no Conductor config to convert' });
});

test('orca.yaml supplies nothing without scripts, with the flow off, or beside another config', (t) => {
  const { repo } = project(t, 'issueCommand: x\n');
  assert.equal(resolveEnvironment(repo).source, null);
  fs.writeFileSync(path.join(repo, 'orca.yaml'), YAML);
  fs.writeFileSync(path.join(repo, 'conductor.json'), '{"scripts":{"setup":"make"}}');
  assert.equal(resolveEnvironment(repo).source, 'conductor-json');
  fs.rmSync(path.join(repo, 'conductor.json'));
  flags.isEnabled.mock.mockImplementation(() => false);
  assert.equal(resolveEnvironment(repo).source, null);
});

test("an orca.yaml that can't be read is said and runs nothing, without failing a start", (t) => {
  const { repo } = project(t, 'scripts: [\n');
  const broken = resolveEnvironment(repo);
  assert.equal(broken.error, null);
  assert.match(broken.notice, /^Couldn't read .*orca\.yaml: /);
  const warned: string[] = [];
  assert.equal(
    setupScriptOf(repo, process.platform, (_: string, e: Error) => warned.push(e.message)),
    '',
  );
  assert.equal(warned.length, 1);
  fs.rmSync(path.join(repo, 'orca.yaml'));
  fs.mkdirSync(path.join(repo, 'orca.yaml'));
  assert.match(resolveEnvironment(repo).notice, /EISDIR/);
});

test('a start with nobody to ask notes the worktree that went without its setup script', (t) => {
  const { repo, home } = project(t, YAML);
  const dir = path.join(home, 'wt');
  assert.equal(setupScriptOf(repo), '');
  assert.equal(scripts.skippedRepo(dir), null);
  assert.equal(setupScriptOf(repo, undefined, undefined, dir), '');
  assert.equal(scripts.skippedRepo(dir), repo);
  // a checkout pinned to a commit reads its own file under the project's approvals
  const pinned = path.join(home, 'pinned');
  fs.mkdirSync(pinned);
  fs.writeFileSync(path.join(pinned, 'orca.yaml'), YAML);
  assert.equal(setupScriptOf(pinned, undefined, undefined, dir, repo), '');
  assert.equal(scripts.skippedRepo(dir), repo);
  scripts.approve(repo, 'setup', scriptHash('npm ci'));
  assert.equal(setupScriptOf(pinned, undefined, undefined, dir, repo), 'npm ci');
  assert.equal(scripts.skippedRepo(dir), null, 'set up now: it no longer says it went without');
});

test('a window approves only the script waiting right now, and reads and clears a skipped setup', (t) => {
  const { repo, home } = project(t, YAML);
  const handlers = new Map<string, (...a: any[]) => any>();
  environmentIpc.register({ handle: (ch: string, f: any) => handlers.set(ch, f) });
  const call = (ch: string, ...a: any[]) => handlers.get(ch)!({}, ...a);
  const hash = scriptHash('npm ci');
  assert.equal(call('env:approve', 'rel', 'setup', hash), false);
  assert.equal(call('env:approve', repo, 'run', hash), false);
  assert.equal(call('env:approve', repo, 'setup', scriptHash('other')), false);
  assert.equal(call('env:approve', repo, 'setup', hash), true);
  assert.equal(call('env:approve', repo, 'setup', hash), false, 'nothing waits any more');
  const dir = path.join(home, 'wt');
  scripts.noteSkipped(dir, repo);
  assert.equal(call('env:skippedSetup', dir), repo);
  assert.equal(call('env:skippedSetup', 'rel'), null);
  assert.equal(call('env:clearSkippedSetup', 'rel'), false);
  assert.equal(call('env:clearSkippedSetup', dir), true);
  assert.equal(call('env:skippedSetup', dir), null);
});

test("a running script's output reaches the window that asked, at most every little while", async (t) => {
  let at = 1000;
  const sent: any[] = [];
  let gone = false;
  const to = envScripts.outputTo({ isDestroyed: () => gone, send: (...a: any[]) => sent.push(a) }, '/wt', () => at);
  to('a');
  to('ab');
  at += envScripts.OUTPUT_EVERY_MS;
  to('abc');
  gone = true;
  at += envScripts.OUTPUT_EVERY_MS;
  to('abcd');
  envScripts.outputTo(undefined, '/wt')('x');
  assert.deepEqual(sent, [
    ['env:scriptOutput', { cwd: '/wt', output: 'a' }],
    ['env:scriptOutput', { cwd: '/wt', output: 'abc' }],
  ]);
  const pty = require('../electron/platform/pty.cjs');
  t.mock.method(pty, 'spawn', (_id: string, _o: any, cb: any) => {
    setImmediate(() => {
      cb.onData('hello');
      cb.onExit({ exitCode: 0 });
    });
  });
  const heard: string[] = [];
  assert.deepEqual(await envScripts.runScript('/wt', 'echo', { onOutput: (o: string) => heard.push(o) }), { exitCode: 0, output: 'hello' });
  const handlers = new Map<string, (...a: any[]) => any>();
  envScripts.register({ handle: (ch: string, f: any) => handlers.set(ch, f) });
  const window: any[] = [];
  await handlers.get('env:runScript')!({ sender: { isDestroyed: () => false, send: (...a: any[]) => window.push(a) } }, '/wt', 'echo');
  assert.deepEqual(window, [['env:scriptOutput', { cwd: '/wt', output: 'hello' }]]);
});
