// `status` names the login each harness holds as `account` (host/src/harnessState.mjs): Claude Code from its CLI record, an ACP agent from its quirk's `accountEmail`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { acpAccountRecord, reportedHarness } from '../host/src/harnessState.mjs';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-account-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));

const deps = (home: string) => ({
  codex: { models: async () => [] },
  sessions: { modelsOf: () => [] },
  leases: { has: () => false },
  env: { HOME: home },
});

test('account: an ACP agent signed in reports the email its quirk reads; signed out reports none', async () => {
  const home = fs.mkdtempSync(path.join(base, 'agy-'));
  const dir = path.join(home, '.gemini', 'antigravity-cli', 'log');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'acp-server-1.log'), 'x applyAuthResult: email=me@example.com, y\n');
  const on = await reportedHarness({ id: 'antigravity', detected: true, signedIn: true }, deps(home));
  assert.deepEqual((on as any).account, { email: 'me@example.com' });
  assert.equal((on as any).loginAccount, undefined);
  const off = await reportedHarness({ id: 'antigravity', detected: true, signedIn: false }, deps(home));
  assert.equal((off as any).account, undefined);
  const other = await reportedHarness({ id: 'opencode', detected: true, signedIn: true }, deps(home));
  assert.equal((other as any).account, undefined);
});

test('account: Claude Code mirrors loginAccount', async () => {
  const home = fs.mkdtempSync(path.join(base, 'claude-'));
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { displayName: 'Ada', planDisplayName: 'Max' } }));
  const r: any = await reportedHarness({ id: 'claude', detected: true, signedIn: true }, deps(home));
  assert.deepEqual(r.account, { name: 'Ada', plan: 'Max' });
  assert.deepEqual(r.loginAccount, r.account);
});

test('account: an unreadable or throwing quirk, or a blank email, is no account', () => {
  assert.equal(
    acpAccountRecord('x', {}, () => ({
      accountEmail: () => {
        throw new Error('boom');
      },
    })),
    null,
  );
  assert.equal(
    acpAccountRecord('x', {}, () => ({ accountEmail: () => '  ' })),
    null,
  );
  assert.equal(
    acpAccountRecord('x', {}, () => undefined),
    null,
  );
  assert.deepEqual(
    acpAccountRecord('x', { HOME: '/h' }, () => ({ accountEmail: ({ home }) => `${home}@a.b` })),
    { email: '/h@a.b' },
  );
  assert.equal(acpAccountRecord('antigravity', { HOME: path.join(base, 'none') }), null);
});
