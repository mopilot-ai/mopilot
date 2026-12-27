// The quit runs every step whatever one of them does (electron/host/quitSteps.cjs): a throwing step before `pool.end` must not leave an ssh running past the app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { keySafe } from './support/hostKeySafe.ts';
const require = createRequire(import.meta.url);
const { runAll, onWillQuit } = require('../electron/host/quitSteps.cjs');
const { createMachines } = require('../electron/host/machines.cjs');
const { createRegistry } = require('../electron/host/registry.cjs');
const { recentIgnored } = require('../electron/ignored.cjs');

const tick = () => new Promise((r) => setImmediate(r));

test('runAll runs every step after one that throws or rejects, and reports each', async () => {
  const ran: string[] = [];
  runAll([
    () => ran.push('a'),
    () => {
      throw new Error('boom');
    },
    () => Promise.reject(new Error('later')),
    () => ran.push('d'),
    () => Promise.resolve(ran.push('e')),
  ]);
  await tick();
  assert.deepEqual(ran, ['a', 'd', 'e']);
  assert.ok(recentIgnored().some((e: any) => /boom/.test(e.message)));
  assert.ok(recentIgnored().some((e: any) => /later/.test(e.message)));
});

test('onWillQuit runs its steps once, on will-quit, and does nothing without an app', () => {
  const app = new EventEmitter();
  const ran: number[] = [];
  onWillQuit(app, [
    () => {
      throw new Error('first');
    },
    () => ran.push(2),
  ]);
  app.emit('will-quit');
  app.emit('will-quit');
  assert.deepEqual(ran, [2]);
  assert.doesNotThrow(() => onWillQuit(undefined, []));
  assert.doesNotThrow(() => onWillQuit({}, []));
});

test('machines.dispose ends the pool even when a step before it throws', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'machines-steps-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const registry = createRegistry({ file: path.join(dir, 'r.json'), status: async () => ({ harnesses: [], capabilities: {} }) });
  const realDispose = registry.dispose.bind(registry);
  t.after(realDispose);
  registry.dispose = () => {
    throw new Error('registry would not stop');
  };
  let ended = 0;
  const m = createMachines({
    safeStorage: keySafe,
    dir,
    allowed: () => true,
    watch: () => undefined,
    registry,
    installer: {},
    pool: { get: () => ({}), end: () => ended++ },
  });
  m.dispose();
  assert.equal(ended, 1, 'pool.end ran');
});

test('the will-quit of Host ends the chats once they exist, and every step after a throwing one runs', () => {
  const { register } = require('../electron/app/ipc/host.cjs');
  const { remoteChatsFor } = require('../electron/host/wiring.cjs');
  let quit: (() => void) | undefined;
  const ended: string[] = [];
  const svc = {
    list: () => ({ machines: [], resolved: true }),
    row: () => undefined,
    dispose: () => ended.push('machines'),
  };
  register(
    { handle: () => undefined },
    {
      app: { getPath: () => os.tmpdir(), once: (e: string, fn: () => void) => void (e === 'will-quit' && (quit = fn)) },
      shellEnv: { childEnv: () => ({}) },
      broadcastAll: () => undefined,
      live: {},
    },
    {
      create: () => svc,
      allowed: () => false,
      makeRemoteChats: (o: any) => ({
        ...remoteChatsFor(o),
        get: () => ({
          dispose: () => {
            ended.push('chats');
            throw new Error('chats would not stop');
          },
        }),
      }),
    },
  );
  quit?.();
  assert.deepEqual(ended, ['chats'], 'the throwing step did not stop the rest from running (no machines were made to end)');
});
