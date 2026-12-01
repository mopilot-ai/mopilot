// The test relay of the code-pairing journey (`--milestone CP`, R2b of #5576): the relay's own server with RENDEZVOUS on, on an in-process database, on this Mac's loopback, with a clock the run can move on (an offer's five minutes pass at once); and the bridge that gives the machine under test the same relay on ITS loopback (the Host takes a plain-http relay on loopback only), through this Mac's address on the VM's network.
import net from 'node:net';
import { loadConfig } from '../../../relay/src/config.mjs';
import { createVerifier } from '../../../relay/src/auth.mjs';
import { createRelay } from '../../../relay/src/server.mjs';
import { makeDb, makeKeys } from '../../relay-rig.mjs';

/** The test relay: its port, its addresses as both Macs name them, a signer for account tokens and a clock the run moves on. `port`: a fixed one (an app whose environment names the relay before it starts), else any free one. @param {{ port?: number }} [o] */
export async function startTestRelay({ port: fixed = 0 } = {}) {
  const keys = await makeKeys();
  const { db } = await makeDb();
  let skew = 0;
  const config = loadConfig({ AUTH_PUBLIC_KEY: keys.publicPem, DATABASE_URL: 'postgres://unused', RENDEZVOUS: '1' });
  const relay = createRelay({
    config,
    db: /** @type {any} */ (db),
    verifier: createVerifier({ ...config.auth, publicKeyPem: keys.publicPem }),
    send: null,
    now: () => Date.now() + skew,
  });
  const port = await relay.listen(fixed, '127.0.0.1');
  return {
    port,
    httpUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/v1/ws`,
    /** An account token (a desktop's) of `account` for one of its devices. @param {string} account @param {string} device */
    sign: (account, device) => keys.sign(account, device),
    /** The relay's clock moves on by `ms` (its offers run out; nothing else of the run depends on it). @param {number} ms */
    skip: (ms) => void (skew += ms),
    async close() {
      await relay.close();
      await db.close();
    },
  };
}

/** Pipes every connection a server takes to `port` on `host`. @param {number} port @param {string} host */
const pipeTo = (port, host) => (/** @type {net.Socket} */ c) => {
  const up = net.connect(port, host);
  c.pipe(up).pipe(c);
  c.on('error', () => up.destroy());
  up.on('error', () => c.destroy());
};

/** The machine's side of the bridge: a Node one-liner that listens on its loopback at the relay's port and pipes to this Mac (no single quote, so the shell takes it whole); it prints its pid and ends with its standard input. */
export const MACHINE_FORWARDER =
  'const net=require("net");const [p,gw]=process.argv.slice(1);' +
  'net.createServer((c)=>{const u=net.connect(+p,gw);c.pipe(u).pipe(c);c.on("error",()=>u.destroy());u.on("error",()=>c.destroy())})' +
  '.listen(+p,"127.0.0.1",()=>console.log("ready "+process.pid));process.stdin.resume();process.stdin.on("end",()=>process.exit(0))';

/**
 * The relay on the machine's loopback: this Mac listens on its address on the machine's network (the machine's default gateway) and pipes to the relay; the machine pipes its loopback to that.
 * @param {any} ctx the run (`m`, the machine's channel) @param {{ port: number }} relay
 * @param {{ listen?: (server: net.Server, port: number, host: string) => Promise<void>, readyMs?: number }} [o]
 */
export async function bridgeRelay(
  ctx,
  relay,
  { listen = (s, p, h) => new Promise((r) => s.listen(p, h, () => r())), readyMs = 15_000 } = {},
) {
  const gw = (await ctx.m.run("/sbin/route -n get default | awk '/gateway/{print $2}'")).stdout.trim();
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(gw)) throw new Error(`The machine names no IPv4 gateway to reach this Mac by (got "${gw}").`);
  const server = net.createServer(pipeTo(relay.port, '127.0.0.1'));
  await listen(server, relay.port, gw);
  const stream = ctx.m.open(`node -e '${MACHINE_FORWARDER}' ${relay.port} ${gw}`);
  let said = '';
  stream.onData((chunk) => (said += chunk));
  const end = Date.now() + readyMs;
  while (!/ready (\d+)/.test(said)) {
    if (Date.now() > end) {
      stream.kill();
      server.close();
      throw new Error(`The machine's side of the relay bridge did not start (it said "${said.trim()}").`);
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  const pid = /** @type {RegExpExecArray} */ (/ready (\d+)/.exec(said))[1];
  return {
    gw,
    async close() {
      stream.kill();
      await ctx.m.run(`kill ${pid} 2>/dev/null; true`);
      server.close();
    },
  };
}
