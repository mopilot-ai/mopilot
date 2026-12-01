// Mac A of the code-pairing journey (scripts/host-accept/codePair/controller.mjs, R2b of #5576): the app's own relay paths and pairing wiring on the test relay, reaching a Host's socket only through the relay tunnel, authenticating with its own key (I: a real relay and the Host's real relay link, W: a Host that agrees on no version, a machine with no tunnel, a socket that is not there).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { startTestRelay } from '../scripts/host-accept/codePair/relay.mjs';
import { createController, noSsh, socketClient } from '../scripts/host-accept/codePair/controller.mjs';
import { throwawayKeySafe } from '../scripts/host-accept.mjs';
import { createRelayLinks } from '../host/src/relayLink.mjs';
import { serve, controlled, keys } from './support/codePairRig.ts';

/** A Host's socket that proves nothing and answers the CLI-free handshake: a challenge, any auth, and a hello that agrees or not. */
function fakeHostSocket(file: string, agreed: () => boolean, seen: string[]) {
  const server = net.createServer((s) => {
    let buf = '';
    s.on('data', (d) => {
      buf += d;
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = JSON.parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        seen.push(line.method);
        const result =
          line.method === 'host.challenge'
            ? { nonce: 'n1', hostId: 'b'.repeat(32) }
            : line.method === 'host.hello'
              ? { agreed: agreed() }
              : { ok: true };
        s.write(`${JSON.stringify({ id: line.id, result })}\n`);
      }
    });
  });
  return new Promise<net.Server>((r) => server.listen(file, () => r(server)));
}

test('I/W: Mac A reaches an enrolled machine through the relay alone and says hello; a Host that agrees on no version and a machine with no path are not connections', async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync('/tmp/cpa-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const relay = await startTestRelay();
  t.after(() => relay.close());
  let agree = true;
  const seen: string[] = [];
  const hostSock = path.join(dir, 'host.sock');
  const server = await fakeHostSocket(hostSock, () => agree, seen);
  t.after(() => server.close());
  const links = createRelayLinks({ configDir: path.join(dir, 'host-config'), socketPath: hostSock });
  t.after(() => links.close());
  const a = createController({ dir: path.join(dir, 'a'), relay, keySafe: throwawayKeySafe });
  t.after(() => a.close());
  assert.match(a.identity.publicKey, /^MC/);
  // what is no code at all fails at once, before the relay is asked
  assert.deepEqual((await a.addByCode('nope')).code, 'bad_code');
  const call = async (method: string, params: any) => (method === 'host.relayEnroll' ? links.enroll(params) : links.forget(params));
  await a.paths.enroll('relay:far', call);
  const c = await a.connect('relay:far');
  assert.ok(c, 'the tunnel came up through the relay');
  assert.deepEqual(seen, ['host.challenge', 'host.auth', 'host.hello']);
  c!.close();
  agree = false;
  await assert.rejects(a.connect('relay:far'), /agree on no version/);
  assert.equal(await a.connect('relay:nowhere', { ms: 50 }), null, 'a machine with no relay path is no connection');
  assert.deepEqual(a.machines, []);
});

test('W: the stand-in SSH path never comes up and does nothing; a socket that is not there closes its client', async () => {
  const ssh = noSsh('/d');
  const t = ssh.get();
  assert.equal(t.localSocket, '/d/ssh.sock');
  t.onState()();
  const lease = t.acquire();
  lease.release();
  t.fail();
  t.close();
  ssh.closeAll();
  assert.equal(await Promise.race([lease.ready, new Promise((r) => setTimeout(() => r('never'), 20))]), 'never');
  const c = socketClient('/nonexistent/socket');
  await c.closed;
});

test('I: Mac A pairs by a code with the protocol’s own responder over a relay, and lists the machine under the responder’s name', async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync('/tmp/cpb-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = await serve();
  const a = createController({
    dir: path.join(dir, 'a'),
    relay: { wsUrl: r.wsUrl, sign: (acct: string, dev: string) => keys.sign(acct, dev) },
    keySafe: throwawayKeySafe,
    name: 'Laptop',
  });
  t.after(() => a.close());
  const b = await controlled(r, 'accept');
  t.after(() => b.stop());
  const got: any = await a.addByCode(b.code);
  assert.equal(got.ok, true, JSON.stringify(got));
  assert.equal(got.safety, b.seen.safety, 'both sides show the same safety number');
  assert.deepEqual(
    a.machines.map((m) => [m.id, m.name]),
    [[got.id, 'Studio']],
  );
  assert.ok(a.paths.enrolled(got.id), 'the machine has a relay path');
});
