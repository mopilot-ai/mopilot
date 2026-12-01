// The basic harnesses' plan usage over IPC (electron/app/ipc/harnesses.cjs `acp:usage`): one harness or every readable
// one read when due for the trigger, then the whole payload; nothing before the service opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { register } = createRequire(import.meta.url)('../electron/app/ipc/harnesses.cjs');

function registered(live: any) {
  const handlers = new Map<string, Function>();
  const ipcMain = { handle: (ch: string, f: Function) => handlers.set(ch, f), on: () => undefined };
  register(ipcMain, {
    live,
    handle: (ch: string, f: Function) => handlers.set(ch, (_e: unknown, ...a: unknown[]) => f(...a)),
    broadcastAll: () => undefined,
  });
  return (...a: unknown[]) => handlers.get('acp:usage')!({}, ...a);
}

test('a harness is read for the trigger, every readable one with none, and the payload comes back', async () => {
  const calls: unknown[][] = [];
  const usage = {
    refresh: async (id: string, why: string) => calls.push(['one', id, why]),
    refreshAll: async (why: string) => calls.push(['all', why]),
    payload: () => ({ readable: ['kimi'], usage: {} }),
  };
  const ask = registered({ basicUsage: usage });
  assert.deepEqual(await ask('kimi', 'now'), { readable: ['kimi'], usage: {} });
  await ask(null, 'background');
  // a trigger that isn't one is a surface opening
  await ask(3, 'whenever');
  assert.deepEqual(calls, [
    ['one', 'kimi', 'now'],
    ['all', 'background'],
    ['all', 'surface'],
  ]);
});

test('before the service opens there is nothing to read', async () => {
  assert.deepEqual(await registered({})('kimi', 'now'), { readable: [], usage: {} });
});
