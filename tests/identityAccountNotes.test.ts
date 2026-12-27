// Main opens the Codex accounts and Claude Code's harness with the names, pauses and usage history kept in the app's data folder (electron/app/identity.cjs): the same stores the window's calls and Claude Code's logins use. The accounts, their relay and their providers are stubs here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const resolve = (p: string) => require.resolve(p);
const stubModule = (p: string, exports: unknown) => {
  const file = resolve(p);
  require.cache[file] = { id: file, filename: file, loaded: true, exports, children: [], paths: [] } as never;
};
const made: any[] = [];
class FakeAccounts {
  meta: unknown = null;
  history: unknown = null;
  constructor(o: unknown) {
    made.push([this, o]);
  }
  providerInput = () => null;
  keyInputs = () => [];
  replan = async () => undefined;
  startRelay = async () => () => ({});
  dispose = () => undefined;
  synced: unknown[] = [];
  syncDefault = () => void this.synced.push(this.meta);
}
stubModule('../electron/identity/codexAccounts.cjs', { Accounts: FakeAccounts });
stubModule('../electron/app/codexAutoPlan.cjs', { wireCodexAutoPlan: () => undefined });
const harnessOptions: any[] = [];
stubModule('../electron/harness/claude/index.cjs', { createClaudeHarness: (o: unknown) => (harnessOptions.push(o), {}) });
const { createClaudeHarness } = require('../electron/app/claudeHarness.cjs');
const { createIdentity } = require('../electron/app/identity.cjs');
const { accountMetaFor } = require('../electron/identity/accountMeta.cjs');
const { usageHistoryFor } = require('../electron/identity/usageHistory.cjs');

test('the Codex accounts are opened with the notes and the usage history of the data folder', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'identity-notes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const signIns = createIdentity({
    app: { getPath: () => dir, isPackaged: true, getVersion: () => '0.0.0' },
    shell: { openExternal: () => undefined },
    claude: {},
    server: {},
    codexBinary: () => 'codex',
    clientInfo: () => ({}),
    codexProviders: { sync: async () => undefined, forget: () => undefined },
    readState: () => ({}),
    STATE_FILE: () => path.join(dir, 'state.json'),
    patchPrefsSync: () => undefined,
    capsChanged: () => undefined,
    appWindows: { broadcastAll: () => undefined },
    live: { controller: {}, notifier: null },
  });
  await signIns.openAccounts(new AbortController().signal);
  const [accounts] = made[0];
  assert.equal(accounts.meta, accountMetaFor(dir));
  assert.equal(accounts.history, usageHistoryFor(dir));
  // the CLI's own login is read once more with the notes there, to see whether it is still the account they were for
  assert.deepEqual(accounts.synced, [accounts.meta]);
});

test("Claude Code's harness reads the same notes and history of the data folder", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-notes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  createClaudeHarness({ shell: { openExternal: () => undefined }, preferHighestCli: () => false });
  const notes = harnessOptions[0].accountNotes(dir);
  assert.equal(notes.meta, accountMetaFor(dir));
  assert.equal(notes.history, usageHistoryFor(dir));
});
