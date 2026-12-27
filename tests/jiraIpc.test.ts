// Jira's IPC in main (electron/app/ipc/jira.cjs): the connection is made, read and forgotten through main, which keeps the token, and the Jira tools reach the same connection through startSource.cjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { register } = require('../electron/app/ipc/jira.cjs');
const { currentJira, setJira } = require('../electron/platform/startSource.cjs');
// window.native.jira's types: a module of declarations only
await import('../src/lib/native/jira.ts');

const safe = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(`sealed:${Buffer.from(s).toString('base64')}`),
  decryptString: (b: Buffer) => Buffer.from(b.toString().replace(/^sealed:/, ''), 'base64').toString(),
};

test('connect, status and disconnect go through main, and the tools see the same connection', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-ipc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const handlers = new Map<string, (...a: any[]) => any>();
  const fetch = async (url: string) => ({
    ok: true,
    status: 200,
    json: async () => (url.endsWith('/myself') ? { displayName: 'Ada' } : { fields: { summary: 'S', status: {} } }),
  });
  register(
    { handle: (name: string, fn: (...a: any[]) => any) => handlers.set(name, fn) },
    { app: { getPath: () => dir } },
    { safeStorage: safe, fetch },
  );
  const call = (name: string, ...a: unknown[]) => handlers.get(name)!({}, ...a);
  assert.deepEqual(await call('jira:status'), { connected: false, site: null, last4: null, name: null });
  // an email that isn't text counts as none: a Server or Data Center token
  assert.deepEqual(await call('jira:connect', 'https://jira.corp', 7, 'pat-9876'), { ok: true, name: 'Ada' });
  assert.deepEqual(await call('jira:status'), { connected: true, site: 'https://jira.corp', last4: '9876', name: 'Ada' });
  assert.equal((await currentJira().find('ENG-1', { bare: true })).state, '', 'a status without a name reads as none');
  assert.deepEqual(await call('jira:disconnect'), { ok: true });
  assert.equal((await call('jira:status')).connected, false);
  setJira(null);
});

test('the IPC registers with Electron’s own keychain and fetch when none is given', () => {
  const handlers = new Map<string, unknown>();
  register({ handle: (name: string, fn: unknown) => handlers.set(name, fn) }, { app: { getPath: () => os.tmpdir() } });
  assert.deepEqual([...handlers.keys()].sort(), ['jira:connect', 'jira:disconnect', 'jira:issue', 'jira:status']);
  setJira(null);
});
