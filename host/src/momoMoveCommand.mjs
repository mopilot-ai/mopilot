// Drives MoMo's existing signed migration directly between two Hosts over SSH, using temporary owner pairings on both.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createDecoder, encodeControl } from '../../shared/host/frames.mjs';
import { helloParams, parseParams } from '../../shared/host/schema.mjs';
import { clientNameOf } from '../../shared/host/clients.mjs';
import { moveHome, recoverMove } from '../../shared/momoMove.mjs';
import { promptLines } from './cliLogin.mjs';

const require = createRequire(import.meta.url);
const { openCliLine } = require('../../electron/host/cliLine.cjs');
const { ephemeralHostIdentity, pairWith } = require('../../electron/host/pairingClient.cjs');
const TARGET = '--target-protocol';
const TARGET_STEPS = new Set(['offer', 'receive', 'commit', 'discard']);
const MOVE_ID = /^[A-Za-z0-9_-]{8,64}$/;
const DESTINATION = /^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9][A-Za-z0-9_.:-]{0,252}$/;
const WAIT_MS = 45_000;
const USAGE = 'Usage: mopilot-host move-momo <ssh-destination> [--recover <move-id> | --reclaim <move-id>]';
const HOST_ID = /^[a-f0-9]{32}$/;
const messageOf = (/** @type {unknown} */ e) => (e instanceof Error ? e.message : 'The MoMo move did not finish.');

/** The authenticated owner path only; no local CLI token, and no owner key remains on disk. @param {string} socketPath @param {string} code */
async function localOwner(socketPath, code) {
  const conn = openCliLine({
    socketPath,
    token: '',
    connect: net.connect,
    timeoutMs: WAIT_MS,
  });
  let fingerprint;
  const close = async () => {
    try {
      if (fingerprint && !conn.closed) await conn.request('host.clientRemove', { fingerprint });
    } catch {
      // The private signing key lived only in this invocation. A dead Host cannot be asked to remove the now-inert row.
    } finally {
      conn.close();
    }
  };
  try {
    await conn.ready;
    const introduced = await pairWith(
      (/** @type {string} */ method, p = {}) => conn.request(method, p),
      ephemeralHostIdentity(),
      code,
      'MoMo terminal move',
    );
    fingerprint = introduced.fingerprint;
    await conn.request('host.hello', helloParams());
    return {
      close,
      homeId: introduced.hostId,
      status: () => conn.request('host.momoStatus', {}),
      call: (/** @type {string} */ op, p = {}) => conn.request('host.momoMove', { ...p, op }),
    };
  } catch (error) {
    await close();
    throw error;
  }
}

/** @param {NodeJS.ReadableStream} stream */
async function* messages(stream) {
  const decoder = createDecoder();
  for await (const chunk of stream) {
    for (const frame of decoder.push(Buffer.from(chunk))) {
      if (frame.kind !== 'control') throw new Error('Expected a MoMo move message.');
      yield frame.message;
    }
  }
}

/** The SSH endpoint is a bounded adapter for the target side only, never a general Host tunnel. */
async function serveTarget(
  /** @type {string} */ socketPath,
  /** @type {NodeJS.ReadableStream} */ stdin,
  /** @type {(line: string) => void} */ out,
) {
  let owner;
  const reply = (/** @type {object} */ value) => out(encodeControl(value).toString('utf8').trimEnd());
  try {
    for await (const request of messages(stdin)) {
      try {
        if (!owner) {
          if (typeof request.code !== 'string' || request.code.length > 32) throw new Error('A target pairing code is required.');
          owner = await localOwner(socketPath, request.code);
          await owner.status(); // Refuse before the source pauses if this target does not have a live MoMo grant.
          reply({ ok: true, result: { homeId: owner.homeId, name: clientNameOf(os.hostname()) || 'Target Host' } });
        } else {
          if (!TARGET_STEPS.has(request.op)) throw new Error('That is not a target-side move step.');
          const params = parseParams('host.momoMove', request);
          reply({ ok: true, result: await owner.call(params.op, params) });
        }
      } catch (error) {
        reply({ ok: false, message: messageOf(error) });
        if (!owner || request.code !== undefined) return 1;
      }
    }
    return 0;
  } finally {
    await owner?.close();
  }
}

/** @param {string} destination @param {typeof import('node:child_process').spawn} spawnFn */
function sshTarget(destination, spawnFn) {
  const child = spawnFn('ssh', ['-T', '-o', 'ConnectTimeout=20', '--', destination, 'mopilot-host', 'move-momo', TARGET], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let spawnError = false;
  child.on('error', () => {
    spawnError = true;
  });
  child.stdin.on('error', () => child.stdout.destroy());
  const incoming = messages(child.stdout);
  const unreachable = () => new Error('The target Host did not answer over SSH. Check SSH access and that mopilot-host is on its PATH.');
  const request = async (/** @type {object} */ payload) => {
    if (spawnError || child.exitCode !== null || child.stdin.destroyed) throw unreachable();
    child.stdin.write(encodeControl(payload));
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    try {
      const failure = new Promise((_, reject) => {
        timer = setTimeout(() => {
          child.kill();
          reject(unreachable());
        }, WAIT_MS + 5000);
      });
      const { done, value } = await Promise.race([incoming.next(), failure]);
      if (done) throw unreachable();
      if (value.ok !== true) throw new Error(typeof value.message === 'string' ? value.message : 'The target Host refused the move.');
      return value.result;
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    request,
    close() {
      child.stdin.end();
      // Let the remote owner unregister on EOF; a remote shell that never goes away cannot hold the source CLI forever.
      const timer = setTimeout(() => child.kill(), WAIT_MS + 5000);
      timer.unref();
      child.once('close', () => clearTimeout(timer));
    },
  };
}

/** @param {{ args: string[], paths: { socketPath: string, configDir: string }, stdin: NodeJS.ReadableStream | null, out: (line: string) => void, err: (line: string) => void, spawnFn: typeof import('node:child_process').spawn }} o */
export async function momoMoveCommand({ args, paths, stdin, out, err, spawnFn }) {
  const [destination, mode, id] = args;
  if (stdin && destination === TARGET && args.length === 1) {
    try {
      return await serveTarget(paths.socketPath, stdin, out);
    } catch {
      return 1;
    }
  }
  const recovering = mode === '--recover' || mode === '--reclaim';
  if (!stdin || !DESTINATION.test(destination ?? '') || !(args.length === 1 || (args.length === 3 && recovering && MOVE_ID.test(id)))) {
    err(USAGE);
    return 1;
  }
  const moveId = id ?? randomUUID();
  const journal = path.join(paths.configDir, 'momo-moves', `${moveId}.json`);
  /** @type {{ from: string, to: string } | undefined} */
  let pin;
  if (recovering) {
    try {
      pin = JSON.parse(fs.readFileSync(journal, 'utf8'));
      if (!pin || !HOST_ID.test(pin.from) || !HOST_ID.test(pin.to)) throw new Error('Invalid move record.');
    } catch {
      err('This source Host has no readable record of that terminal move. No Host was changed.');
      return 1;
    }
  }
  const settled = () => {
    try {
      fs.rmSync(journal, { force: true });
    } catch {
      err('The move settled, but its local recovery record could not be removed.');
    }
  };
  const retry = () => err(`To check or settle this move, run: mopilot-host move-momo ${destination} --recover ${moveId}`);
  const lines = promptLines(stdin);
  const input = lines[Symbol.asyncIterator]();
  let from;
  let remote;
  try {
    err('Run mopilot-host pair on each Host first. Paste the source pairing code and press Enter.');
    const sourceCode = (await input.next()).value;
    err('Paste the target pairing code and press Enter.');
    const targetCode = (await input.next()).value;
    if (!sourceCode || !targetCode || sourceCode.length > 32 || targetCode.length > 32) throw new Error('Both pairing codes are required.');
    lines.close();
    from = await localOwner(paths.socketPath, sourceCode);
    if (pin && from.homeId !== pin.from) throw new Error('This source Host is not the one that began the move.');
    const source = (await from.status())?.home;
    if (!recovering && source?.state !== 'running') throw new Error('MoMo is not running on this source Host.');
    remote = sshTarget(destination, spawnFn);
    const target = await remote.request({ code: targetCode });
    if (!HOST_ID.test(target?.homeId ?? '') || typeof target.name !== 'string' || !target.name)
      throw new Error('The target did not prove a valid MoPilot Host identity.');
    if (from.homeId === target.homeId) throw new Error('The destination is this Host. Select a different machine.');
    if (pin && target.homeId !== pin.to) throw new Error('The destination is not the Host that began this move.');
    const targetLink = remote;
    const to = {
      call: async (/** @type {string} */ op, p = {}) => {
        try {
          return await targetLink.request({ ...p, op });
        } catch (error) {
          // Even --reclaim needs an answer from the pinned target. A dropped SSH connection is not a discard.
          throw Object.assign(new Error(messageOf(error)), { code: 'no_target_answer' });
        }
      },
    };
    if (!recovering) {
      // Keep the two participants before asking either Host to change its move state.
      fs.mkdirSync(path.dirname(journal), { recursive: true, mode: 0o700 });
      fs.writeFileSync(journal, JSON.stringify({ from: from.homeId, to: target.homeId }), { flag: 'wx', mode: 0o600, flush: true });
    }
    out(`MoMo move ${moveId} → ${destination}`);
    if (recovering) {
      const result = await recoverMove({ moveId, from, to, target, ownerAccepts: mode === '--reclaim' });
      if (result.state === 'resumed') {
        settled();
        out('MoMo is running on the source again.');
        return 0;
      }
      if (result.state === 'switched' && result.oldHome === 'cleared') {
        settled();
        out('MoMo is running on the target. The source copy has been cleared.');
        return 0;
      }
      err(result.state === 'uncertain' ? result.message : 'MoMo moved, but the source copy is still paused and waiting for cleanup.');
      retry();
      return 1;
    }
    const result = await moveHome({ moveId, from, to, target, fromName: source.name, step: (step) => out(step) });
    if (result.ok && result.oldHome === 'cleared') {
      settled();
      out('MoMo is running on the target. The source copy has been cleared.');
      return 0;
    }
    err(result.ok ? 'MoMo moved, but the source copy is still paused and waiting for cleanup.' : result.message);
    if (result.ok || !result.rolledBack) retry();
    else settled();
    return 1;
  } catch (error) {
    err(messageOf(error));
    if (recovering || fs.existsSync(journal)) retry();
  } finally {
    lines.close();
    remote?.close();
    await from?.close();
  }
  return 1;
}
