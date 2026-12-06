// Each Claude Code login's plan usage as the Host reports it (host/src/claudeLoginUsage.mjs, host/src/claudeLogins.mjs): what the schedule last answered, kept for `status`, asked again in the background one read at a time, never a key's or a signed-out login's, and the CLI the Host names used for the read (electron/harness/claude/identityApi.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createLoginUsage } from '../host/src/claudeLoginUsage.mjs';
import { claudeLoginsOf } from '../host/src/claudeLogins.mjs';
import { deferred } from './support/async-scenarios.ts';

const require = createRequire(import.meta.url);
const { createIdentityApi } = require('../electron/harness/claude/identityApi.cjs');
const tick = () => new Promise((r) => setImmediate(r));
const live = (usedPercent: number) => ({ windows: [{ label: 'Weekly', usedPercent, resetsAt: 1_900_000_000 }], at: 5 });

test('a login’s windows come from its last answer: none before it, a read at a time, and an answer that names none, a retired one or a failure leaves none', async () => {
  const asked: string[] = [];
  const reported: unknown[] = [];
  let answer = deferred<any>();
  const usage = createLoginUsage({ read: (login) => (asked.push(login), answer.promise), report: (what, e) => reported.push([what, e]) });
  assert.equal(usage.of('a'), undefined);
  // a status while the read is under way joins it
  assert.equal(usage.of('a'), undefined);
  assert.deepEqual(asked, ['a']);
  answer.resolve({
    state: 'success',
    text: 'Current session: 30% used\nCurrent week (all models): 20% used',
    measuredAt: 1,
    live: live(55),
  });
  await tick();
  answer = deferred();
  const windows = usage.of('a');
  assert.deepEqual(
    windows?.map((w) => [w.label, w.usedPercent]),
    [
      ['5h', 30],
      ['Weekly', 55],
    ],
  );
  // only the wire's fields: no measurement time or printed reset text
  assert.deepEqual(Object.keys(windows![1]).sort(), ['label', 'resetsAt', 'usedPercent']);
  assert.equal(windows![1].resetsAt, 1_900_000_000);
  assert.deepEqual(asked, ['a', 'a']);
  answer.resolve({ state: 'retired' });
  await tick();
  answer = deferred();
  assert.equal(usage.of('a'), undefined);
  answer.resolve({ state: 'error', error: 'refused', live: live(80) });
  await tick();
  answer = deferred();
  // a failed read still has what turns reported
  assert.deepEqual(
    usage.of('a')?.map((w) => w.usedPercent),
    [80],
  );
  answer.resolve(null);
  await tick();
  answer = deferred();
  assert.equal(usage.of('a'), undefined);
  answer.reject(new Error('no CLI'));
  await tick();
  assert.equal(usage.of('a'), undefined);
  assert.equal((reported[0] as [string, Error])[0], "read a Claude Code login's plan usage");
  assert.equal((reported[0] as [string, Error])[1].message, 'no CLI');
});

test('a reading of another server account than the login is now is never reported for it: signed in again in place, or signed out and in as someone else', async () => {
  let answer: any = { state: 'success', text: 'Current week (all models): 85% used', measuredAt: 1, account: 'acct-a' };
  const usage = createLoginUsage({ read: async () => answer, report: () => undefined });
  usage.of('default', 'acct-a');
  await tick();
  assert.deepEqual(
    usage.of('default', 'acct-a')?.map((w) => w.usedPercent),
    [85],
  );
  // not yet known who the login is: its last reading stands, as the app's own rows hold
  assert.deepEqual(
    usage.of('default', null)?.map((w) => w.usedPercent),
    [85],
  );
  await tick();
  // the CLI signed in as B with no sign-out between: A's reading, kept by the schedule until its next read, is not B's
  assert.equal(usage.of('default', 'acct-b'), undefined);
  await tick();
  // a reading that names no account is never another's known one
  answer = { state: 'success', text: 'Current week (all models): 10% used', measuredAt: 2 };
  usage.of('default', 'acct-b');
  await tick();
  assert.equal(usage.of('default', 'acct-b'), undefined);
  assert.deepEqual(
    usage.of('default')?.map((w) => w.usedPercent),
    [10],
  );
  await tick();
  answer = { state: 'success', text: 'Current week (all models): 20% used', measuredAt: 3, account: 'acct-b' };
  usage.of('default', 'acct-b');
  await tick();
  assert.deepEqual(
    usage.of('default', 'acct-b')?.map((w) => w.usedPercent),
    [20],
  );
});

test('the Host’s logins carry the windows of a signed-in subscription only, and none when it has none', () => {
  const asked: unknown[][] = [];
  const usageOf = (id: string, serverId?: string | null) => (
    asked.push([id, serverId]), id === 'work' ? [{ label: 'Weekly', usedPercent: 9, resetsAt: null }] : []
  );
  const logins = claudeLoginsOf(
    {
      active: 'work',
      accounts: [
        { id: 'default', isDefault: true, loggedIn: true, authMethod: 'claude.ai' },
        { id: 'work', email: 'w@x.com', loggedIn: true, authMethod: 'claude.ai', serverId: 'acct-w' },
        { id: 'old', loggedIn: false, authMethod: 'claude.ai' },
        { id: 'key', loggedIn: true, authMethod: 'api_key' },
      ],
    },
    usageOf,
  );
  // each with the server account it is now, so a reading of another account is not its
  assert.deepEqual(asked, [
    ['default', null],
    ['work', 'acct-w'],
  ]);
  assert.deepEqual(
    logins.map((l) => l.usage),
    [undefined, [{ label: 'Weekly', usedPercent: 9, resetsAt: null }], undefined, undefined],
  );
  assert.equal('usage' in logins[0], false);
});

test('a usage read uses the CLI the caller names when there is one', async () => {
  const found: unknown[] = [];
  const api = createIdentityApi({
    state: {},
    auth: { configIdOf: (a: string) => a },
    cli: { findBinary: async (hint?: string) => (found.push(hint), hint ?? '/usr/bin/claude') },
    usageSchedule: {
      usage: async (bin: string, account: string, reason: string) => ({ state: 'success', text: `${bin} ${account} ${reason}` }),
    },
  });
  assert.deepEqual(await api.readUsageResult('a', 'background', '/opt/claude'), { state: 'success', text: '/opt/claude a background' });
  assert.deepEqual(await api.readUsageResult('a'), { state: 'success', text: '/usr/bin/claude a surface' });
  assert.deepEqual(found, ['/opt/claude', undefined]);
});
