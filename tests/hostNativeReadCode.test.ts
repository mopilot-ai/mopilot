// A refused native read keeps its code all the way to the page (electron/bridge/hostNative.cjs, src/lib/hostFolders.ts unwrap, #5576): the bridge answers the read as data ({value} or {error: {message, code}}), because an Error thrown in the preload crosses into the page with its message only, and the view's words depend on the code (a session gone, a Codex not running).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildApi, loadBridge } = require('../electron/bridge/spec.cjs');
const { unwrap } = await import('../src/lib/hostFolders.ts');

test('the read is an invoke whose refusal arrives as data, so unwrap gives the page an error with its code (the view words it by the code: tests/nativeSessionViewUI.test.ts)', async () => {
  const bridge = loadBridge();
  assert.equal(bridge.hostNative.read.kind, 'invoke', 'a call would throw in the preload, and the code would not cross');
  const asked: unknown[][] = [];
  const api = buildApi(
    { hostNative: bridge.hostNative },
    {
      ipcRenderer: {
        invoke: async (channel: string, ...args: unknown[]) => (
          asked.push([channel, ...args]), { error: { message: 'This session is no longer on Studio.', code: 'native_gone' } }
        ),
        on: () => undefined,
        removeListener: () => undefined,
        sendSync: () => undefined,
      },
      webUtils: {},
    },
  );
  const reply = await api.hostNative.read('m1', 'native:claude:s1');
  assert.deepEqual(asked, [['host:nativeRead', 'm1', 'native:claude:s1']]);
  assert.deepEqual(reply, { error: { message: 'This session is no longer on Studio.', code: 'native_gone' } });
  const error = await unwrap(Promise.resolve(reply)).then(
    () => null,
    (e: any) => e,
  );
  assert.equal(error?.code, 'native_gone');
});
