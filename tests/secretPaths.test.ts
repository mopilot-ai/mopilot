// A file's path that holds a saved value stays a path: what an edit's card opens and undoes by is the real one, live and read back,
// for each harness's edits. What stands beside it is covered.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mk, asst, use, res } from './support/claude-translator-kit.ts';
import { fileChangePatch } from '../src/lib/fileChangePatch.ts';
import { parseUnifiedDiff } from '../src/lib/diff.ts';
import { toolItem } from '../shared/acpItems/toolItems.mjs';

const require = createRequire(import.meta.url);
const { redactor, createRedactor, DOTS } = require('../shared/secretRedact.cjs');
const { createInbound } = require('../shared/secretInbound.cjs');
const { register } = require('../electron/app/ipc/files.cjs');

const VALUE = 'acme-shop';
const SHOWN = `DB_PASSWORD ${DOTS}`;
redactor.add('DB_PASSWORD', VALUE);

const handlers = new Map<string, (...a: any[]) => any>();
const run = async (cmd: string, args: string[], { cwd }: { cwd: string }) => {
  try {
    return { ok: true, code: 0, stdout: execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: 'pipe' }), stderr: '' };
  } catch (e: any) {
    return { ok: false, code: e.status, stdout: '', stderr: String(e.stderr) };
  }
};
register({ handle: (name: string, fn: any) => handlers.set(name, fn) }, { run, live: {} as any, app: { getPath: () => tmpdir() } });
const undo = (cwd: string, patch: string) => handlers.get('git:applyPatch')!({}, cwd, patch, true, 'chat');

/** A repository whose folder is named as the value, with db.ini changed. */
function project() {
  const cwd = path.join(mkdtempSync(path.join(tmpdir(), 'secret-paths-')), VALUE);
  mkdirSync(cwd);
  execFileSync('git', ['init', '-q'], { cwd });
  const file = path.join(cwd, 'db.ini');
  const [before, after] = [`user=${VALUE}\nport=1\n`, `user=${VALUE}\nport=2\n`];
  writeFileSync(file, after);
  return { cwd, file, before, after };
}

const patchOf = { oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [` user=${VALUE}`, '-port=1', '+port=2'] };

// older Claude Code tools say file_path, newer ones path; a sub-agent's are its own chat's
for (const field of ['file_path', 'path'])
  test(`a live Claude edit (${field}) opens and undoes its real file, and its lines are covered`, async () => {
    const { cwd, file, before } = project();
    const { tr, items } = mk();
    const inbound = createInbound(redactor);
    const input = { [field]: file, old_string: `user=${VALUE}\nport=1`, new_string: `user=${VALUE}\nport=2` };
    const result = res('e1', `The file ${file} has been updated`, {
      tool_use_result: { filePath: file, originalFile: before, structuredPatch: [patchOf] },
    });
    for (const msg of [asst([use('Edit', input, 'e1')]), result]) for (const m of inbound.claude('k', msg)) tr.onMessage(m);
    const [running] = items('item/started')[0].changes;
    const [change] = items('item/completed').at(-1).changes;
    assert.deepEqual([running.path, change.path], [file, file]);
    const patch = fileChangePatch(change, cwd);
    assert.ok(patch.includes(`user=${SHOWN}`) && !patch.includes(VALUE), patch);
    assert.equal((await undo(cwd, patch)).ok, true);
    assert.equal(readFileSync(file, 'utf8'), before);
  });

test('an ACP edit named in its input or its patch opens and undoes its real file', async () => {
  const inbound = createInbound(redactor);
  const input = (file: string) => ({ path: file, oldString: 'port=1', newString: 'port=2' });
  const metadata = (file: string, cwd: string) => ({
    diff: `Index: ${file}\n${'='.repeat(67)}\n--- ${file}\n+++ ${file}\n@@ -1,2 +1,2 @@\n user=${path.basename(cwd)}\n-port=1\n+port=2\n`,
  });
  for (const how of ['input', 'patch']) {
    const { cwd, file, before } = project();
    const call = { sessionUpdate: 'tool_call', toolCallId: 'a', kind: 'edit', status: 'completed', title: `Edit ${file}` };
    const [shown] = inbound.acp(
      'k',
      how === 'input' ? { ...call, rawInput: input(file) } : { ...call, rawInput: {}, rawOutput: { metadata: metadata(file, cwd) } },
    );
    assert.ok(!shown.title.includes(VALUE));
    const [change] = (toolItem(shown, cwd) as any).changes;
    assert.equal(change.path, file, how);
    assert.ok(!change.diff.includes(VALUE), how);
    assert.equal((await undo(cwd, fileChangePatch(change, cwd))).ok, true, how);
    assert.equal(readFileSync(file, 'utf8'), before, how);
  }
});

test("a turn's diff names its files as they are, and only its lines are covered", () => {
  const { cwd, file } = project();
  execFileSync('git', ['add', '.'], { cwd });
  mkdirSync(path.join(cwd, VALUE));
  execFileSync('git', ['mv', 'db.ini', `${VALUE}/db.ini`], { cwd });
  writeFileSync(path.join(cwd, 'a.txt'), `--- ${VALUE}\n`);
  execFileSync('git', ['add', '.'], { cwd });
  const diff = execFileSync('git', ['diff', '--cached', '--no-prefix'], { cwd, encoding: 'utf8' });
  const shown = redactor.value(diff);
  const names = (d: string) => parseUnifiedDiff(d).map((f: any) => f.path);
  assert.deepEqual(names(shown), names(diff));
  assert.ok(names(shown).includes(`${VALUE}/db.ini`), file);
  assert.ok(shown.includes(`\n+--- ${SHOWN}\n`));
  // a line taken out that reads like a file's name is a line
  const lines = `diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n--- ${VALUE}\n+++ ${VALUE}\n`;
  assert.equal(redactor.text(lines), lines.replace(`--- ${VALUE}\n+++ ${VALUE}`, `--- ${SHOWN}\n+++ ${SHOWN}`));
  // only a line of = under it makes it a patch's
  assert.equal(redactor.text(`Index: ${VALUE}\n===`), `Index: ${VALUE}\n===`);
  assert.equal(redactor.text(`Index: ${VALUE}\n`), `Index: ${SHOWN}\n`);
  assert.equal(redactor.text(`the diff --git ${VALUE}`), `the diff --git ${SHOWN}`);
});

test("another tool's path may be an address: it is covered, and so is all else a file tool is given", () => {
  const { value } = createRedactor();
  assert.deepEqual(value({ input: { path: VALUE } }), { input: { path: VALUE } });
  const at = `/v1/${VALUE}`;
  const covered = `/v1/${SHOWN}`;
  assert.equal(redactor.value({ type: 'tool_use', name: 'mcp__api__get', input: { path: at } }).input.path, covered);
  assert.equal(redactor.value({ kind: 'other', rawInput: { path: at } }).rawInput.path, covered);
  const grep = redactor.value({ toolName: 'Grep', input: { path: at, pattern: VALUE, edits: [{ path: at, role: 'user', text: VALUE }] } });
  assert.deepEqual(grep.input, { path: at, pattern: SHOWN, edits: [{ path: at, role: 'user', text: SHOWN }] });
});
