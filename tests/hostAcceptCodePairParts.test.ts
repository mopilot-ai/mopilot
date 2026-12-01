// The pieces of the code-pairing journey of the Host acceptance run (scripts/host-accept/codePair, R2b of #5576): the test relay with RENDEZVOUS on and its clock, the bridge that gives the machine the relay on its loopback, the CLI's connection with its token, the software approval key judged by the Host's own checker, and the Host service's environment (W: what fails, B: what is refused, I: the relay and the Host's checker are the real ones).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { startTestRelay, bridgeRelay, MACHINE_FORWARDER } from '../scripts/host-accept/codePair/relay.mjs';
import { approvalKey, cliSession, phaseOf, setHostEnv, PLIST } from '../scripts/host-accept/codePair/hostSide.mjs';
import { createApprovalKeys, approvalTextFrom } from '../host/src/codePairApproval.mjs';
import { waitFor } from './support/waitFor.ts';

test('I: the test relay offers the rendezvous, signs account tokens, and its clock runs an offer out', async () => {
  const relay = await startTestRelay();
  try {
    assert.match(relay.wsUrl, /^ws:\/\/127\.0\.0\.1:\d+\/v1\/ws$/);
    assert.equal((await fetch(`${relay.httpUrl}/v1/rendezvous/claim`)).status, 405, 'RENDEZVOUS is on');
    const token = await relay.sign('acct-b', 'mac-b');
    const post = (p: string, body: object, auth?: string) =>
      fetch(`${relay.httpUrl}/v1/rendezvous/${p}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
        body: JSON.stringify(body),
      });
    const offer: any = await (await post('offer', {}, token)).json();
    assert.equal((await post(`${offer.id}/read`, { ticket: offer.ticket, after: 0 })).status, 200);
    relay.skip(5 * 60_000 + 1000);
    assert.equal((await post(`${offer.id}/read`, { ticket: offer.ticket, after: 0 })).status, 404, 'the offer ran out');
  } finally {
    await relay.close();
  }
});

test('I: the test relay listens on a port it is given', async () => {
  const probe = net.createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
  const free = (probe.address() as net.AddressInfo).port;
  await new Promise<void>((r) => probe.close(() => r()));
  const relay = await startTestRelay({ port: free });
  try {
    assert.equal(relay.port, free);
    assert.equal(relay.wsUrl, `ws://127.0.0.1:${free}/v1/ws`);
  } finally {
    await relay.close();
  }
});

/** A machine whose default gateway is `gw` and whose forwarder says `said`. */
function machine(gw: string, said: string) {
  const commands: string[] = [];
  let killed = 0;
  return {
    commands,
    killed: () => killed,
    m: {
      run: async (c: string) => (commands.push(c), { code: 0, stdout: c.includes('route') ? `${gw}\n` : '', stderr: '' }),
      open: (c: string) => (
        commands.push(c),
        {
          onData: (fn: (s: string) => void) => setTimeout(() => fn(said), 5),
          kill: () => void killed++,
        }
      ),
    },
  };
}

test('I/W: the bridge pipes the machine’s side to the relay both ways, and a side that fails takes the other with it', async () => {
  const echo = net.createServer((s) => s.pipe(s));
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
  const port = (echo.address() as net.AddressInfo).port;
  const mac = machine('192.168.64.1', 'ready 4242\n');
  let server: net.Server | null = null;
  const bridge = await bridgeRelay(
    { m: mac.m },
    { port },
    {
      listen: (s, p, h) => {
        assert.deepEqual([p, h], [port, '192.168.64.1'], 'it listens on this Mac’s address on the machine’s network, at the relay’s port');
        server = s;
        return new Promise((r) => s.listen(0, '127.0.0.1', () => r()));
      },
    },
  );
  assert.equal(bridge.gw, '192.168.64.1');
  assert.ok(mac.commands.some((c) => c.includes(`${port} 192.168.64.1`) && c.includes(MACHINE_FORWARDER)));
  const at = (server!.address() as net.AddressInfo).port;
  const c = net.connect(at, '127.0.0.1');
  const got: Buffer[] = [];
  c.on('data', (d) => got.push(Buffer.from(d)));
  c.write('through the bridge');
  await waitFor(() => Buffer.concat(got).toString() === 'through the bridge', 'the echo through the bridge');
  // the client resets: the relay's side goes too
  c.resetAndDestroy();
  // the relay is gone: a new connection is closed
  await new Promise<void>((r) => echo.close(() => r()));
  const late = net.connect(at, '127.0.0.1');
  late.on('error', () => undefined);
  await new Promise((r) => late.on('close', r));
  await bridge.close();
  assert.equal(mac.killed(), 1);
  assert.ok(mac.commands.includes('kill 4242 2>/dev/null; true'));
});

test('W: the bridge refuses a machine with no IPv4 gateway, and a forwarder that never says ready', async () => {
  await assert.rejects(bridgeRelay({ m: machine('', '').m }, { port: 1 }), /names no IPv4 gateway/);
  const mac = machine('10.0.0.1', 'node: not found');
  await assert.rejects(
    bridgeRelay({ m: mac.m }, { port: 1 }, { listen: async () => undefined, readyMs: 50 }),
    /did not start \(it said "node: not found"\)/,
  );
  assert.equal(mac.killed(), 1);
  // by default it listens for real, at the relay's port on the gateway's address
  const probe = net.createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
  const free = (probe.address() as net.AddressInfo).port;
  await new Promise<void>((r) => probe.close(() => r()));
  const real = await bridgeRelay({ m: machine('127.0.0.1', 'ready 7').m }, { port: free });
  const reached = net.connect(free, '127.0.0.1');
  reached.on('error', () => undefined);
  await new Promise((r) => reached.on('connect', r));
  reached.destroy();
  await real.close();
});

test('I: the software approval key enrols with the Host’s own checker and its approval of the Host’s text verifies; another Host’s text is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpk-'));
  try {
    const hostId = 'a'.repeat(32);
    const keys = createApprovalKeys({ configDir: dir, hostId: () => hostId, controllers: () => 0, platform: 'darwin' });
    const key = approvalKey();
    assert.deepEqual(keys.enrol(key.enrolment(hostId)), { enrolled: true, weak: true });
    const fields = {
      hostId,
      offerId: `r_${'A'.repeat(22)}`,
      safety: '12345',
      peer: 'ab',
      name: 'Mac A',
      carryHash: 'c'.repeat(64),
      link: 'h_xxxxxxxxxxxxxxxx',
      notAfter: Date.now() + 60_000,
      accepted: true,
    };
    const text = approvalTextFrom(fields);
    assert.equal(keys.verify(text, key.approve(text, hostId)), true);
    assert.throws(() => key.approve(text, 'b'.repeat(32)), /not an approval of this Host/);
    assert.throws(() => key.approve(approvalTextFrom({ ...fields, accepted: false }), hostId), /not an approval/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** A Host's socket as the CLI sees it: lines in, answers by id; `hello` is what host.hello answers. */
function hostConn(answer: (method: string, line: any) => object) {
  const written: any[] = [];
  let push = (_: string) => undefined as unknown;
  let end = () => undefined as unknown;
  return {
    written,
    stream: {
      write(text: string) {
        const line = JSON.parse(text);
        written.push(line);
        setImmediate(() => push(`${JSON.stringify({ id: line.id, ...answer(line.method, line) })}\n`));
      },
      onData: (fn: (c: string) => void) => void (push = fn),
      kill: () => end(),
      closed: new Promise<void>((r) => (end = r)),
    },
    event: (e: object) => push(`${JSON.stringify(e)}\n`),
  };
}

test('B: the CLI’s connection sends the token on every request and needs a Host that offers pairing by code', async () => {
  const conn = hostConn((method) => (method === 'host.hello' ? { result: { features: ['codePair'] } } : { result: { ok: 1 } }));
  const ctx: any = {
    state: { socket: '/s/host.sock' },
    m: {
      run: async (c: string) => ({ code: 0, stdout: c === "cat '/s/host.sock.token'" ? 'tok\n' : '', stderr: '' }),
      open: () => conn.stream,
    },
  };
  const c = await cliSession(ctx);
  await c.request('host.codePair.status', {});
  assert.deepEqual(
    conn.written.map((l) => [l.method, l.token]),
    [
      ['host.hello', 'tok'],
      ['host.codePair.status', 'tok'],
    ],
  );
  conn.event({ event: 'codePair', offerId: 'o1', phase: 'confirm' });
  await c.waitFor(phaseOf(c, 'o1', 'confirm'), 1000);
  assert.equal(phaseOf(c, 'o1', 'done')({ event: 'codePair', offerId: 'o1', phase: 'confirm' }), false);
  assert.equal(phaseOf(c, 'o1', 'confirm')({ event: 'progress', offerId: 'o1', phase: 'confirm' }), false);
  assert.equal(phaseOf(c, 'o1', 'confirm')({ event: 'codePair', offerId: 'o2', phase: 'confirm' }), false);
  c.close();
  const noToken = { state: { socket: '/s' }, m: { run: async () => ({ code: 0, stdout: '', stderr: '' }) } };
  await assert.rejects(cliSession(noToken), /keeps no CLI token/);
  const old = hostConn(() => ({ result: { features: ['relay'] } }));
  await assert.rejects(
    cliSession({ ...ctx, m: { ...ctx.m, open: () => old.stream } }),
    /does not offer pairing by code \(features: relay\)/,
  );
  const none = hostConn(() => ({ result: {} }));
  await assert.rejects(cliSession({ ...ctx, m: { ...ctx.m, open: () => none.stream } }), /does not offer pairing by code/);
});

/** A machine whose Host service restarts with a new pid when launchd loads its plist again. */
function service(o: { fail?: boolean } = {}) {
  const commands: string[] = [];
  let pid = 100;
  return {
    commands,
    ctx: {
      state: { socket: '/s' } as any,
      m: {
        async run(c: string) {
          commands.push(c);
          if (c.includes('[m]opilot-host.mjs serve')) return { code: 0, stdout: `${pid}\n`, stderr: '' };
          if (c.includes('launchctl load')) {
            if (o.fail) return { code: 1, stdout: '', stderr: 'Load failed: 5\n' };
            pid++;
          }
          if (c.includes('Print :EnvironmentVariables'))
            return {
              code: 0,
              stdout: 'Dict {\n  MOPILOT_HOST_SUPERVISED = 1\n  PATH = /usr/bin\n  MOPILOT_HOST_CODE_PAIR = 1\n}\n',
              stderr: '',
            };
          return { code: 0, stdout: '', stderr: '' };
        },
        open: () => hostConn(() => ({ result: { running: true } })).stream,
      },
    },
  };
}

test('B/W: the Host’s environment is set and removed in its plist, the service starts again from it, and only Host flags pass', async () => {
  const s = service();
  assert.equal(
    await setHostEnv(s.ctx, { MOPILOT_HOST_CODE_PAIR: '1', MOPILOT_HOST_ALLOW_CONNECTIONS: null }),
    'MOPILOT_HOST_CODE_PAIR = 1',
  );
  assert.equal(s.ctx.state.pid, '101');
  const edit = s.commands.find((c) => c.includes('launchctl unload'))!;
  assert.ok(edit.includes(`Add :EnvironmentVariables:MOPILOT_HOST_CODE_PAIR string 1" ${PLIST}`));
  assert.ok(edit.includes(`Delete :EnvironmentVariables:MOPILOT_HOST_ALLOW_CONNECTIONS" ${PLIST} 2>/dev/null; true`));
  await assert.rejects(setHostEnv(s.ctx, { PATH: '/x' }), /Not a Host flag: PATH=\/x/);
  await assert.rejects(setHostEnv(s.ctx, { MOPILOT_HOST_X: '1; rm -rf ~' }), /Not a Host flag/);
  await assert.rejects(setHostEnv(service({ fail: true }).ctx, { MOPILOT_HOST_X: '1' }), /could not be set: Load failed: 5/);
  const quiet = service({ fail: true });
  quiet.ctx.m.run = (async (c: string) =>
    c.includes('launchctl') ? { code: 1, stdout: 'only stdout', stderr: '' } : service().ctx.m.run(c)) as any;
  await assert.rejects(setHostEnv(quiet.ctx, { MOPILOT_HOST_X: '1' }), /could not be set: only stdout/);
});
