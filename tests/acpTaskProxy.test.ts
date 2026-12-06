// The window's side of a native server's background tasks: the chat proxy passes a chat's task list and a stop
// straight through to main, which routes them to the harness that lists them.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fx, reset } from './support/harness-logic-fakes.ts';

const log: any[] = [];
const rec =
  (name: string, ret: any = undefined) =>
  (...args: any[]) => (log.push([name, ...args]), typeof ret === 'function' ? ret(...args) : ret);

beforeEach(() => {
  reset();
  log.length = 0;
});
const { chatProxy } = await import('../src/harness/adapters/proxy.ts');

test("a native server's background tasks route through the chat proxy", async () => {
  fx.native.session = {
    acpTasks: rec('tasks', async () => ({ shells: [], agents: [] })),
    acpStopTask: rec('stop', async () => true),
  };
  assert.deepEqual(await chatProxy.acpTasks('k'), { shells: [], agents: [] });
  assert.equal(await chatProxy.acpStopTask('k', 'shell', 's1'), true);
  assert.deepEqual(log, [
    ['tasks', 'k'],
    ['stop', 'k', 'shell', 's1'],
  ]);
});
