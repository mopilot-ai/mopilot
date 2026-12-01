// One page's lease (electron/bridge/spec.cjs buildApi): every bridge namespace that names the same owner channel shares the one lease its document took, so a namespace built later (remoteSettings after codePair) never ends the lease an earlier one holds; the page's calls in each are answered as that page's (electron/platform/speechWindows.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildApi, loadBridge } = require('../electron/bridge/spec.cjs');
const { registerRemoteWindows } = require('../electron/remote/settingsWindows.cjs');

/** A main process with the leases registered, and a renderer whose bridge is built from the real declarations. */
function page() {
  const listeners = new Map<string, (event: any) => void>();
  const windows = registerRemoteWindows({ on: (name: string, fn: any) => void listeners.set(name, fn) });
  const sender: any = new EventEmitter();
  sender.mainFrame = {};
  sender.isDestroyed = () => false;
  const event: any = { sender, senderFrame: sender.mainFrame };
  let leases = 0;
  const tokens: Record<string, unknown> = {};
  const bridge = loadBridge();
  const api = buildApi(
    { codePair: bridge.codePair, remoteSettings: bridge.remoteSettings },
    {
      ipcRenderer: {
        sendSync: (name: string) => {
          leases++;
          listeners.get(name)!(event);
          return event.returnValue;
        },
        invoke: async (name: string, token: unknown) => void (tokens[name] = token),
      },
      webUtils: {},
    },
  );
  return { api, windows, event, tokens, leases: () => leases };
}

test('two namespaces on the same owner channel share one lease, and the page is answered as itself in both (#5758)', async () => {
  const p = page();
  assert.equal(p.leases(), 1, 'the document takes its lease once');
  await p.api.codePair.status();
  await p.api.remoteSettings.state();
  assert.equal(p.tokens['codePair:status'], p.tokens['remoteSettings:state']);
  // the page's code-pair calls are its own: the lease the later namespace would have taken did not end it
  assert.equal(p.windows.owner(p.event, p.tokens['codePair:status']), p.tokens['codePair:status']);
  assert.equal(p.windows.owner(p.event, p.tokens['remoteSettings:state']), p.tokens['remoteSettings:state']);
});

test('the whole bridge, as the preload builds it, takes one lease per owner channel, however many namespaces name it', () => {
  const asked: string[] = [];
  buildApi(loadBridge(), {
    ipcRenderer: { sendSync: (name: string) => (asked.push(name), `lease-${asked.length}`), invoke: async () => undefined },
    webUtils: {},
  });
  assert.ok(asked.length > 0, 'some namespace takes a lease');
  assert.deepEqual(asked, [...new Set(asked)], 'no owner channel is asked twice');
});
