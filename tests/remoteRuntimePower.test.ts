// Mobile Remote's runtime hands the machine's power signals to the running relay client, and stops listening when it closes.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { tick } from './support/async-scenarios.ts';
import { fakeSafe, fs, tempDir } from './support/remoteKit.ts';
import { FakeSocket } from './support/remoteSocket.ts';

const require = createRequire(import.meta.url);
const { openRemote, DEFAULT_RELAY_URL } = require('../electron/remote/runtime.cjs');
const RELAY = DEFAULT_RELAY_URL ?? 'wss://relay.example.test/v1/ws';

test('suspend tells the open relay the Mac is sleeping, resume opens a fresh socket, and close stops listening', async () => {
  const handlers = new Map<string, () => void>();
  const sockets: FakeSocket[] = [];
  const powerMonitor = {
    on: (e: string, cb: () => void) => void handlers.set(e, cb),
    removeListener: (e: string) => void handlers.delete(e),
  };
  const remote = openRemote({
    userData: tempDir(),
    live: { mopilot: { relayToken: async () => 'token' } },
    safeStorage: fakeSafe(),
    fs: { ...fs, readFile: async () => Promise.reject(Object.assign(new Error('missing'), { code: 'ENOENT' })) },
    flagOn: () => true,
    scope: () => 'owner',
    relayUrl: RELAY,
    power: { powerMonitor },
    createSocket: (url: string, headers: any) => {
      const s = new FakeSocket(url, headers);
      sockets.push(s);
      return s;
    },
  });
  await remote.sync();
  await tick();
  sockets[0].hello();
  handlers.get('suspend')!();
  assert.deepEqual(sockets[0].sentOf('presence').at(-1), { t: 'presence', state: 'sleeping' });
  const now = Date.now();
  const clock = mock.method(Date, 'now', () => now + 60_000); // the Mac slept: the socket was last heard from long ago
  handlers.get('resume')!();
  clock.mock.restore();
  assert.deepEqual(sockets[0].closed, [1000]);
  await tick();
  assert.equal(sockets.length, 2, 'a wake opens its socket at once, not after the backoff');
  remote.close();
  assert.equal(handlers.size, 0);
});
