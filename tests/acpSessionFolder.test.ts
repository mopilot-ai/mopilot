// A chat's ACP session opens only in a folder its harness can work in (electron/harness/acp/sessionFolder.cjs): opencode, which reads a percent escape in its folder's path as the character it stands for, is refused with that reason before session/new, rather than failing later as "can't give it computer and browser control".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setup, KEY, dir as tmp } from './support/acp-host/fixture';

const require = createRequire(import.meta.url);
const opencode = require('../electron/harness/quirks/opencode.cjs');
const { assertSessionFolder } = require('../electron/harness/acp/sessionFolder.cjs');

test('opencode names a folder whose path holds a percent escape; any other folder is fine', () => {
  const reason = opencode.folderProblem('/home/u/app.worktrees/mopilot%2fe167d298');
  assert.match(reason, /^opencode can't work in \/home\/u\/app\.worktrees\/mopilot%2fe167d298: it reads "%2f"/);
  assert.match(opencode.folderProblem('/w/a%2Fb'), /"%2F"/);
  for (const ok of ['/home/u/app.worktrees/mopilot~2fe167d298', '/w/100%', '/w/a%zz', '/w/a%b', '/w/sp ace'])
    assert.equal(opencode.folderProblem(ok), null, ok);
});

test('assertSessionFolder: the harness’s reason, an isolated chat’s instructions check, nothing for quirks without one', () => {
  assert.throws(() => assertSessionFolder({ folderProblem: () => 'no folder like that' }, '/w', false), /^Error: no folder like that$/);
  assert.doesNotThrow(() => assertSessionFolder({ folderProblem: () => null }, '/w', false));
  assert.doesNotThrow(() => assertSessionFolder(null, '/w', false));
  const ws = fs.mkdtempSync(path.join(tmp, 'folder-'));
  fs.writeFileSync(path.join(ws, 'AGENTS.md'), 'x');
  assert.throws(() => assertSessionFolder({}, ws, true), /would load .*AGENTS\.md/);
  assert.doesNotThrow(() => assertSessionFolder({}, ws, false));
});

test('a chat on a harness that can’t work in its folder fails to open with the reason, and opens no session or tools', async () => {
  const quirks = { label: 'Fake', args: ['acp'], folderProblem: opencode.folderProblem };
  const t = setup({ quirks: (id: string) => (id === 'fake' ? quirks : null) });
  const bad = fs.mkdtempSync(path.join(tmp, 'wt%2f'));
  await assert.rejects(
    t.host.ensure(KEY, { cwd: bad }),
    /opencode can't work in .*: it reads "%2f" in a folder's path as an escaped character/,
  );
  assert.equal(t.prepared.length, 0, 'no tool session was opened');
  assert.ok(!t.sp.procs.some((p: any) => p.received.some((m: any) => m.method === 'session/new')), 'no session/new was sent');
  const good = fs.mkdtempSync(path.join(tmp, 'wt~2f'));
  const chat = await t.host.ensure('acp:fake:c2', { cwd: good });
  assert.equal(chat.cwd, good);
  t.host.closeAll();
});
