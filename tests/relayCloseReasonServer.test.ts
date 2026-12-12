// Over a real socket: a close the relay's transport starts (a binary message, a message over the size limit) is logged with its own reason, not as the client's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { loadConfig } from '../relay/src/config.mjs';
import { createVerifier } from '../relay/src/auth.mjs';
import { createRelay } from '../relay/src/server.mjs';
import { makeDb, makeKeys } from './support/relayKit.ts';
import { waitFor } from './support/waitFor.ts';

const keys = await makeKeys();
const { db } = await makeDb();
const config = loadConfig({ AUTH_PUBLIC_KEY: keys.publicPem, DATABASE_URL: 'postgres://unused' });

test('a binary or oversize message ends the socket with a reason of its own', async () => {
  const logs: [string, any][] = [];
  const relay = createRelay({
    config,
    db: db as any,
    verifier: createVerifier({ ...config.auth, publicKeyPem: keys.publicPem }),
    send: async () => ({ ok: true }),
    log: (event: string, data: any) => void logs.push([event, data]),
  });
  const port = await relay.listen(0, '127.0.0.1');
  try {
    for (const [device, message, code, reason] of [
      ['macBinary', Buffer.from([1, 2, 3]), 1003, 'binary message'],
      ['macBig', 'x'.repeat(3_000_000), 1009, 'protocol_error'],
    ] as const) {
      const token = await keys.sign('u1', device);
      const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`, { headers: { authorization: `Bearer ${token}` } });
      ws.on('error', () => {});
      await new Promise((resolve) => ws.once('message', resolve)); // the hello
      const closed = new Promise<number>((resolve) => ws.once('close', resolve));
      ws.send(message);
      assert.equal(await closed, code);
      const line = () => logs.find(([e, d]) => e === 'close' && d.device === device)?.[1];
      await waitFor(line, `the close line of ${device}`);
      assert.equal(line().reason, reason);
    }
  } finally {
    await relay.close();
  }
});
