// The IPC behind Settings' provider connection (electron/app/ipc/providers.cjs): what a window sends is checked, and only a harness whose
// quirks connect providers gets a service, started from its admitted binary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { createRequire } from 'node:module';
import { useFakeClock } from './support/ports/clock.ts';

const require = createRequire(import.meta.url);
const { register, resolver } = require('../electron/app/ipc/providers.cjs');

test('the IPC checks what a window sends and serves only a harness whose quirks connect providers', async () => {
  const handlers = new Map<string, (...a: any[]) => unknown>();
  const calls: unknown[][] = [];
  const service = new Proxy(
    {},
    {
      get:
        (_t, name) =>
        (...a: unknown[]) => (calls.push([name, ...a]), Promise.resolve(name)),
    },
  );
  const quitting: (() => void)[] = [];
  register(
    {},
    {
      handle: (c: string, f: any) => handlers.set(c, f),
      live: {},
      shellEnv: { childEnv: () => ({}) },
      app: { on: (_e: string, f: () => void) => quitting.push(f) },
    },
    { service: () => service },
  );
  const call = (c: string, ...a: unknown[]) => handlers.get(c)!(...a);
  await call('providers:catalog', 'opencode');
  await call('providers:list', 'opencode');
  await call('providers:setKey', 'opencode', 'openai', 'k');
  await call('providers:setKey', 'opencode', 7, 'k');
  await call('providers:setKey', 'opencode', 'openai', 7);
  await call('providers:disconnect', 'opencode', 'openai');
  await call('providers:signIn', 'opencode', 'openai', '2');
  await call('providers:finishSignIn', 'opencode', 'openai', 1, 'code');
  await call('providers:finishSignIn', 'opencode', 'openai', 1);
  assert.deepEqual(calls, [
    ['catalog'],
    ['providers'],
    ['setKey', 'openai', 'k'],
    ['setKey', '', 'k'],
    ['setKey', 'openai', ''],
    ['disconnect', 'openai'],
    ['signIn', 'openai', 2],
    ['finishSignIn', 'openai', 1, 'code'],
    ['finishSignIn', 'openai', 1, null],
  ]);
  // a switch reads the same list for the target model's window, and a harness with no providers to connect has none
  const live2: any = {};
  register({}, { handle: () => {}, live: live2, shellEnv: { childEnv: () => ({}) } }, { service: () => service });
  assert.equal(live2.providerCatalog('claude'), null);
  assert.equal(await live2.providerCatalog('opencode'), 'catalog');
  assert.throws(() => call('providers:list', 7), /Not a harness/);
  assert.throws(() => call('providers:list', 'x'.repeat(101)), /Not a harness/);
  assert.throws(() => call('providers:list', ''), /Not a harness/);
  // its server starts from the harness's admitted binary and the login shell's environment, and from nothing without one
  const live = {
    acpAdmission: {
      list: () => [
        { id: 'other', bin: '/x' },
        { id: 'opencode', bin: '/bin/opencode' },
      ],
    },
  };
  const env = { childEnv: () => ({ PATH: '/bin' }) };
  assert.deepEqual(resolver(live, 'opencode', env)(), { bin: '/bin/opencode', env: { PATH: '/bin' }, cwd: os.tmpdir() });
  assert.equal(resolver(live, 'missing', env)(), null);
  assert.equal(resolver({}, 'opencode', env)(), null);
});

test('without a test service the IPC builds opencode’s own, finds its binary from admission, and stops it with the app', async (t) => {
  useFakeClock(t);
  const handlers = new Map<string, (...a: any[]) => any>();
  const quitting: (() => void)[] = [];
  let bins: { id: string; bin: string | null }[] = [{ id: 'opencode', bin: null }];
  register(
    {},
    {
      handle: (c: string, f: any) => handlers.set(c, f),
      live: { acpAdmission: { list: () => bins } },
      shellEnv: { childEnv: () => ({ PATH: '/bin' }) },
      app: { on: (_e: string, f: () => void) => quitting.push(f) },
    },
  );
  assert.throws(() => handlers.get('providers:list')!('claude'), /no providers to connect/);
  await assert.rejects(handlers.get('providers:list')!('opencode'), /not installed/);
  bins = [];
  await assert.rejects(handlers.get('providers:catalog')!('opencode'), /not installed/);
  assert.equal(quitting.length, 1);
  quitting[0]();
  // registered with no app, nothing waits for quit
  register({}, { handle: () => {}, live: {}, shellEnv: { childEnv: () => ({}) } });
});
