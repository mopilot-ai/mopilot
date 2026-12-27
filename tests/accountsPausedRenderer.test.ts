// The pauses and names in the renderer's own lists: the account list every surface reads (once and as a hook), the offer of another
// login that skips a paused one, and the notes main could not read.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createElement as h, act } from 'react';
import { createRoot } from 'react-dom/client';
import './support/dom.ts';
import { fakeNative, installNativeStub } from './support/ports/native.ts';

const require = createRequire(import.meta.url);
const { AccountMeta } = require('../electron/identity/accountMeta.cjs');
const { metaKey } = require('../shared/accountMeta.mjs');

// main answers with every note it holds
const saved: Record<string, unknown> = {};
installNativeStub(
  fakeNative({
    mopilot: {
      status: async () => ({ signedIn: false, signingIn: false, user: null, balanceMicros: null, shareUsageData: null, modelCaps: null }),
      onEvent: () => () => undefined,
      refresh: async () => undefined,
    },
    claude: { apiKey: async () => ({ mode: 'subscription', set: false }) },
    accountMeta: {
      list: async () => ({ ...saved }),
      set: async (harness: string, id: string, patch: any) => Object.assign(saved, { [metaKey(harness, id)]: patch }),
      onChanged: () => () => undefined,
    },
  }),
);
const { useStore } = await import('../src/store/core.ts');
const meta = await import('../src/session/harness/accountMeta.ts');
const { harnessAccounts, useHarnessAccounts } = await import('../src/session/harness/harnessAccounts.ts');
const billing = await import('../src/session/harness/billing.ts');

const chatgpt = (id: string) => ({
  id,
  email: `${id}@example.test`,
  planType: 'plus',
  kind: 'chatgpt',
  baseUrl: null,
  isDefault: false,
  status: 'ok',
  error: null,
  chats: 0,
  limits: null,
});
afterEach(() => {
  for (const k of Object.keys(saved)) delete saved[k];
  meta.resetAccountMeta();
});

test('the account list carries the names and pauses, once and as a hook, for both harnesses', async () => {
  useStore.setState({
    accounts: { active: 'a', autoSwitch: true, pool: 'spread', relay: false, login: null, accounts: [chatgpt('a'), chatgpt('b')] },
    claudeAccounts: {
      active: 'x',
      autoSwitch: true,
      accounts: [{ id: 'x', email: 'x@example.test', authMethod: 'claude.ai', loggedIn: true }],
    },
  } as never);
  await meta.setAccountMeta('codex', 'b', { name: 'Side', paused: true });
  await meta.setAccountMeta('claude', 'x', { paused: true });
  const codex = harnessAccounts('codex');
  assert.deepEqual(
    codex.accounts.map((a) => [a.id, a.name, a.paused]),
    [
      ['a', undefined, undefined],
      ['b', 'Side', true],
    ],
  );
  assert.equal(harnessAccounts('claude').accounts.find((a) => a.id === 'x')?.paused, true);
  const seen: Record<string, any> = {};
  function Probe() {
    seen.codex = useHarnessAccounts('codex');
    seen.claude = useHarnessAccounts('claude');
    return null;
  }
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(h(Probe)));
  assert.equal(seen.codex.accounts.find((a: any) => a.id === 'b').name, 'Side');
  assert.equal(seen.claude.accounts.find((a: any) => a.id === 'x').paused, true);
  await act(async () => root.unmount());
});

test('a login the user paused is never offered as the one to move to', () => {
  useStore.setState({
    accounts: { active: 'a', autoSwitch: true, pool: 'spread', relay: false, login: null, accounts: [chatgpt('a'), chatgpt('b')] },
    claudeAccounts: {
      active: 'x',
      autoSwitch: true,
      accounts: [
        { id: 'x', email: 'x@example.test', authMethod: 'claude.ai', loggedIn: true },
        { id: 'y', email: 'y@example.test', authMethod: 'claude.ai', loggedIn: true },
      ],
    },
  } as never);
  const flags = (h: 'codex' | 'claude') => billing.limitInstances(h).candidates.map((c) => [c.id, c.paused]);
  assert.deepEqual(flags('codex'), [
    ['a', false],
    ['b', false],
  ]);
  return meta
    .setAccountMeta('codex', 'b', { paused: true })
    .then(() => meta.setAccountMeta('claude', 'y', { paused: true }))
    .then(() => {
      assert.deepEqual(flags('codex'), [
        ['a', false],
        ['b', true],
      ]);
      assert.deepEqual(flags('claude'), [
        ['x', false],
        ['y', true],
      ]);
    });
});

test('a notes file that cannot be read starts empty, an unknown login has none, and the notes stay out of the way of a bad entry', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'account-meta-bad-'));
  const file = path.join(dir, 'meta.json');
  fs.writeFileSync(file, '{not json');
  const broken = new AccountMeta({ file });
  assert.deepEqual(broken.list(), {});
  assert.equal(broken.get('claude', 'nobody'), null);
  fs.writeFileSync(
    file,
    JSON.stringify({ version: 1, entries: { [metaKey('claude', 'a')]: { paused: true }, [metaKey('claude', 'b')]: 'nope' } }),
  );
  assert.deepEqual(new AccountMeta({ file }).list(), { [metaKey('claude', 'a')]: { paused: true } });
});
