// Settings' worktree lists (electron/platform/git.cjs) refuse a worktree root that cannot be read, rather than listing nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const git = require('../electron/platform/git.cjs');

test('Settings is refused a worktree root that cannot be read; a missing one is empty, and pruning is unchanged', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'worktree-list-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const file = path.join(d, 'not-a-folder');
  fs.writeFileSync(file, '');
  const handlers = new Map<string, (...a: any[]) => any>();
  git.register({ handle: (channel: string, fn: any) => handlers.set(channel, fn) });
  const call = async (channel: string, ...a: any[]) => handlers.get(channel)!({}, ...a);
  await assert.rejects(call('git:worktreeList', file), /ENOTDIR/);
  await assert.rejects(call('git:worktreeCleanupList', file, []), /ENOTDIR/);
  assert.deepEqual(await call('git:worktreeList', path.join(d, 'missing')), []);
  assert.deepEqual(git.listWorktrees(file), []);
  assert.deepEqual(await call('git:worktreePrune', file, 1, []), []);
});
