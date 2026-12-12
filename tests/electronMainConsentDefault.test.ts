// electron/main.cjs at load: the sharing choice crash reporting starts with, over the fake Electron of tests/support/electron-main-harness.ts.
import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadMain, unloadMain } from './support/electron-main-harness.ts';

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
after(() => unloadMain());
const calls = (f: any) => f.mock.calls.map((c: any) => c.arguments);

test('a new install starts with sharing off and an install that already ran keeps it on', async () => {
  const fresh = await loadMain({ state: {} });
  assert.deepEqual(calls(fresh.one('Telemetry').startCrashReporter), [[false]]);
  const ran = await loadMain({ state: { prefs: { updateChannel: 'beta' } } });
  assert.deepEqual(calls(ran.one('Telemetry').startCrashReporter), [[true]]);
});
