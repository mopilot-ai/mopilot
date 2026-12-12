// Who holds the far end of a loopback connection on Linux (electron/capabilities/mcp/peerLinux.cjs): read from /proc, since
// lsof may not be installed and is not at the path macOS has it. Without it, a harness that takes only http tool servers
// (Copilot CLI) was never admitted there. And a connection that couldn't be verified says so in the agent's row.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { ToolHttp, verifyTcpPeer, tcpPeerPid } = require('../electron/capabilities/httpMcp.cjs');
const { appServerPeer } = require('../electron/identity/accounts/relayPeers.cjs');
const { ToolSocket } = require('../electron/capabilities/mcp/socket.cjs');
const { ToolSessions } = require('../electron/capabilities/contract/session.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { SessionMcp } = require('../electron/capabilities/channels/sessionMcp.cjs');
const { probe } = require('../electron/harness/admission.cjs');
const debugTools = require('../electron/capabilities/tools/debug.cjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = path.join(ROOT, 'tests/fixtures/fake-acp-agent.mjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peer-linux-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const tcp = { remotePort: 50001, localPort: 4000 };
const LOOPBACK = '0100007F';
const MAPPED = '0000000000000000FFFF00000100007F';
const hex = (port: number) => port.toString(16).toUpperCase().padStart(4, '0');
const row = (ip: string, from: number, to: number, inode: number, state = '01') =>
  `   0: ${ip}:${hex(from)} ${ip}:${hex(to)} ${state} 00000000:00000000 00:00000000 00000000  1000        0 ${inode} 1`;
const HEADER = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode';

/** A /proc with these tables and these processes' open files (a link's text, as readlink gives it). */
function procFs(tables: Record<string, string[]>, processes: Record<string, string[] | null>) {
  const root = fs.mkdtempSync(path.join(dir, 'proc-'));
  fs.mkdirSync(path.join(root, 'net'));
  for (const [name, rows] of Object.entries(tables)) fs.writeFileSync(path.join(root, 'net', name), [HEADER, ...rows, ''].join('\n'));
  for (const [pid, links] of Object.entries(processes)) {
    fs.mkdirSync(path.join(root, pid));
    // null: another user's process, whose files can't be listed
    if (links === null) continue;
    fs.mkdirSync(path.join(root, pid, 'fd'));
    links.forEach((to, i) => fs.symlinkSync(to, path.join(root, pid, 'fd', String(i))));
  }
  // a file that is no link, and an entry that is no process
  if (processes['70']) fs.writeFileSync(path.join(root, '70', 'fd', 'gone'), '');
  fs.mkdirSync(path.join(root, 'self'));
  return root;
}
const never = () => {
  throw new Error('no program is run on Linux');
};
const pidFor = (root: string, socket: object = tcp) => tcpPeerPid(socket, never, 'linux', root);

test("linux: the holder of the connection's other end is read from /proc, with no lsof", async () => {
  // main's own end (reversed ports) and a listener on the same port are not the peer
  const rows = [row(LOOPBACK, 4000, 50001, 111), row(LOOPBACK, 50001, 4000, 999, '06'), row(LOOPBACK, 50001, 4000, 222)];
  const root = procFs({ tcp: rows }, { '9': null, '60': ['/dev/null', 'socket:[111]'], '70': ['pipe:[222]', 'socket:[222]'] });
  assert.equal(await pidFor(root), 70);
});

test('linux: an IPv4 connection made from an IPv6 socket is found in tcp6', async () => {
  const root = procFs({ tcp: [], tcp6: [row(MAPPED, 50001, 4000, 333)] }, { '81': ['socket:[333]'] });
  assert.equal(await pidFor(root), 81);
});

test('linux: no such connection, nobody listed as holding it, or no tables: unknown, never someone else', async () => {
  const unknown = 'the connecting process was not found';
  assert.equal(await pidFor(procFs({ tcp: [row(LOOPBACK, 50002, 4000, 5)] }, {})), unknown);
  assert.equal(await pidFor(procFs({ tcp: [row(LOOPBACK, 50001, 4000, 5)] }, { '9': null })), unknown);
  assert.equal(await pidFor(path.join(dir, 'no-proc')), unknown);
  assert.equal(await pidFor(procFs({}, {}), {}), 'no socket');
});

test('linux: a real loopback connection is held by this process', { skip: process.platform !== 'linux' }, async () => {
  const server = net.createServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const accepted = new Promise<net.Socket>((r) => server.once('connection', r));
  const client = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1');
  try {
    const socket = await accepted;
    assert.equal(await tcpPeerPid(socket), process.pid);
    assert.equal(
      await verifyTcpPeer({ socket, harnessPid: process.pid, addon: null }),
      `process ${process.pid} is not the harness or one it started`,
    );
    socket.destroy();
  } finally {
    client.destroy();
    server.close();
  }
});

test('linux: the model relay names the app-server the same way', async () => {
  const root = procFs({ tcp: [row(LOOPBACK, 50001, 4000, 7)] }, { '100': ['socket:[7]'] });
  assert.equal(await appServerPeer({ socket: tcp, harnessPid: 100, execFile: never, platform: 'linux', procRoot: root }), null);
});

test("a connection MoPilot can't verify is refused, and the agent's row says that is why", { timeout: 30_000 }, async () => {
  const sessions = new ToolSessions();
  const registry = new Registry();
  registry.register(debugTools.echo);
  const socket = new ToolSocket({ sessions, registry });
  const web = new ToolHttp({ sessions, registry, verifyPeer: async () => 'the connecting process was not found' });
  const tools = new SessionMcp({ sessions, socket, http: web, command: '/no/sage-mcp', admissionMs: 1500 });
  const q = {
    label: 'Fake Copilot',
    bins: ['fake'],
    args: [AGENT],
    privacyDefaults: [],
    admission: { handshakeTimeoutMs: 10_000 },
    mcpStdio: false,
    env: { FAKE_ACP_PROFILE: JSON.stringify({ rejectStdio: true, httpMcp: true }) },
  };
  try {
    const r = await probe('copilot', { quirks: () => q, resolveBin: () => process.execPath, env: () => process.env, tools, dataDir: dir });
    assert.deepEqual(
      [r.state, r.reason],
      ['unsupported', "MoPilot can't give Fake Copilot computer and browser control: it couldn't verify the connection"],
    );
    // the refusal is the session's: it goes with the session
    assert.equal(tools.unverified('gone'), '');
  } finally {
    socket.close();
    web.close();
  }
});
