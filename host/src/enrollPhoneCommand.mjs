// Pairs a phone at the Host's own terminal through the serving Host's authenticated CLI methods.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { createRequire } from 'node:module';
import { parseParams } from '../../shared/host/schema.mjs';
import { MAX_HOST_PAIR_TEXT, readHostPairOffer, sealHostPairReply } from '../../shared/remote/standaloneHostPair.mjs';
import { createNodePrimitives } from '../../shared/remote/nodePrimitives.mjs';
import { tokenPath } from './server.mjs';
import { promptLines } from './cliLogin.mjs';
const { openCliLine } = createRequire(import.meta.url)('../../electron/host/cliLine.cjs');

/** @param {{ input: string, call: (method: string, p?: object) => Promise<any> }} o */
export async function enrollPhone({ input, call }) {
  const offer = readHostPairOffer(input);
  // Validate all relay fields before writing any trust, using the same parser as the serving Host.
  const relay = parseParams('host.relayEnroll', { ...offer, client: null });
  const client = createHash('sha256').update(offer.publicKey).digest('hex');
  const own = await call('host.challenge');
  const clients = await call('host.clients');
  if (!/^[0-9a-f]{32}$/.test(own?.hostId) || !Array.isArray(clients?.clients)) throw new Error('Start MoPilot Host on this machine first.');
  const before = clients.clients.find((/** @type {any} */ c) => c.fingerprint === client);
  if (before && before.kind !== 'phone') throw new Error('That key is already registered as another kind of device.');
  if (Date.now() >= offer.expires) throw new Error('This pairing code expired.');
  const added = await call('host.clientAdd', { publicKey: offer.publicKey, name: offer.name, kind: 'phone' });
  if (added?.fingerprint !== client) throw new Error('This Host did not allow the phone.');
  // Only the serving process publishes the relay record; the CLI never edits relay.json alongside it.
  const linked = await call('host.relayEnroll', { ...relay, client, createOnly: true });
  if (typeof linked?.hostPub !== 'string' || typeof linked?.hostEphPub !== 'string')
    throw new Error('This Host did not keep the direct link.');
  return sealHostPairReply(createNodePrimitives(), offer, {
    hostKey: own.hostId,
    name: os.hostname(),
    hostPub: linked.hostPub,
    hostEphPub: linked.hostEphPub,
  });
}

/** @param {{ paths: { socketPath: string }, stdin: NodeJS.ReadableStream | null, out: (line: string) => void, err: (line: string) => void }} o */
export async function enrollPhoneCommand({ paths, stdin, out, err }) {
  if (!stdin) return 1;
  err('Paste the one-time code from MoPilot on your phone and press Enter.');
  let line = '';
  const lines = promptLines(stdin);
  try {
    for await (const value of lines) {
      if (value.length > MAX_HOST_PAIR_TEXT) throw new Error('Invalid phone pairing code.');
      if (!value.trim()) continue;
      line = value;
      break;
    }
    readHostPairOffer(line);
    const at = paths.socketPath;
    const conn = openCliLine({
      socketPath: at,
      token: fs.readFileSync(tokenPath(at), 'utf8'),
      connect: net.connect,
      timeoutMs: 15_000,
    });
    let answer;
    try {
      await conn.ready;
      answer = await enrollPhone({ input: line, call: (method, p = {}) => conn.request(method, p) });
    } finally {
      conn.close();
    }
    out('Paste this reply into MoPilot on your phone:');
    out(answer);
    return 0;
  } catch {
    err('Could not pair the phone. Check that Host is running and make a new pairing code.');
  } finally {
    lines.close();
  }
  return 1;
}
