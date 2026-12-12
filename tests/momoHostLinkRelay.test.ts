// MoMo's home reaching another machine through the relay (#5474): the link and the pair root bound to the pinned Host id (host/src/momoTasks/linkRoot.mjs), the dialler and its line transport (relayDialler.mjs) against a target's real relay links (host/src/relayLink.mjs) over a fake relay, the home lane kept apart from the app's enrollment, the key's link taken in `host.clientAdd`, and the wiring behind the flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRelayLinks } from '../host/src/relayLink.mjs';
// @ts-ignore: plain ESM without declarations
import { parseHomeLink, targetLinkOf, homeLinkRoot } from '../host/src/momoTasks/linkRoot.mjs';
// @ts-ignore
import { createRelayDialler, streamTransport } from '../host/src/momoTasks/relayDialler.mjs';
// @ts-ignore
import { wireHostLink } from '../host/src/momoTasks/linkWiring.mjs';
// @ts-ignore
import { createHostClients } from '../host/src/hostClients.mjs';
import { createNodePrimitives } from '../shared/remote/nodePrimitives.mjs';
import { toBase64 } from '../shared/remote/envelope.mjs';

const prim = createNodePrimitives();
const TARGET = 'h_target000000000001';
const HOME = 'h_home00000000000001';
const PAIR = 'p_apppair01';
const LINK = 'p_homelink01';
const PINNED = 'a'.repeat(32);
const SECRET = Buffer.alloc(32, 7).toString('base64url');
const LINK_TEXT = `mhl1:${LINK}.${HOME}.${SECRET}`;
/** A target link the test knows is well formed. */
const laneLink = (o: object) => targetLinkOf(o) as any;
const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, what: string) {
  for (let i = 0; i < 300; i++) {
    if (fn()) return;
    await wait();
  }
  throw new Error(`timed out: ${what}`);
}

test('a home link is only an mhl1 link; a target link is only a well-formed object', () => {
  assert.deepEqual(parseHomeLink(LINK_TEXT), { linkId: LINK, home: HOME, secret: SECRET });
  for (const bad of ['ssh://x', `mhl2:${LINK}.${HOME}.${SECRET}`, 42, undefined])
    assert.throws(() => parseHomeLink(bad), { code: 'machine_link_unknown' });
  assert.deepEqual(targetLinkOf({ id: LINK, home: HOME, secret: SECRET }), { linkId: LINK, home: HOME, secret: SECRET });
  for (const bad of [
    null,
    'x',
    { id: 'q', home: HOME, secret: SECRET },
    { id: LINK, home: 'h', secret: SECRET },
    { id: LINK, home: HOME, secret: 's' },
  ])
    assert.equal(targetLinkOf(bad), null);
});

test('the pair root is the same at both ends for the pinned machine and differs for any other Host id', () => {
  const link = parseHomeLink(LINK_TEXT);
  assert.deepEqual(homeLinkRoot(link, PINNED), homeLinkRoot(laneLink({ id: LINK, home: HOME, secret: SECRET }), PINNED));
  assert.notDeepEqual(homeLinkRoot(link, PINNED), homeLinkRoot(link, 'b'.repeat(32)));
  assert.throws(() => homeLinkRoot(link, 'not-a-host'), /not a Host id/);
});

/** A fake relay joining the home's lane socket and the target Host's socket by pair: frames go straight across, the rest is the test's. */
function fakeRelay({ refuseHome = false } = {}) {
  const sockets: any[] = [];
  const make = (url: string, headers: Record<string, string>) => {
    const homeLane = new URL(url).searchParams.get('as') === 'homelink';
    const s: any = { url, headers, homeLane, sent: [] as any[], onopen: null, onmessage: null, onclose: null, onerror: null };
    s.say = (m: object) => s.onmessage?.({ data: JSON.stringify(m) });
    s.send = (text: string) => {
      const m = JSON.parse(text);
      s.sent.push(m);
      if (m.t === 'presence') s.say({ t: 'ok', op: 'presence', rid: m.rid });
      if (m.t === 'ping') s.say({ t: 'ok', op: 'ping', rid: m.rid }); // the client's liveness question
      if (m.t !== 'frame') return;
      const peer = sockets.findLast((x) => x.homeLane !== s.homeLane && x.open);
      peer?.say({ ...m, t: 'frame' });
    };
    s.close = (code: number) => {
      s.open = false;
      s.onclose?.({ code });
    };
    sockets.push(s);
    setImmediate(() => {
      if (homeLane && refuseHome) return s.close(4403);
      s.open = true;
      s.onopen?.();
      s.say({ t: 'hello', device: homeLane ? `${HOME}~t${TARGET}` : TARGET, kind: homeLane ? 'homelink' : 'host', pairs: [] });
    });
    return s;
  };
  return { sockets, createSocket: make, target: () => sockets.find((s) => !s.homeLane), home: () => sockets.findLast((s) => s.homeLane) };
}

/** A target Host: its real relay links on the fake relay, piping each stream into a line-protocol server standing in for its socket. */
async function rig(t: any, o: { refuseHome?: boolean } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hl-')));
  const socketPath = path.join(dir, 'h.sock');
  const served: any[] = [];
  const ends = { closed: 0 };
  const server = net.createServer((s) => {
    s.on('close', () => ends.closed++);
    s.setEncoding('utf8');
    let buf = '';
    s.on('data', (c) => {
      buf += c;
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const m = JSON.parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        served.push(m);
        if (m.method === 'fail') s.write(`${JSON.stringify({ id: m.id, error: 'No.', code: 'forbidden' })}\n`);
        else if (m.method === 'garble') s.write('not json\n');
        else
          s.write(
            `${JSON.stringify({ event: 'frame', chatId: 'c1' })}\n${JSON.stringify({ id: m.id, result: { method: m.method, params: m.params } })}\n`,
          );
      }
    });
    s.on('error', () => undefined);
  });
  await new Promise<void>((r) => server.listen(socketPath, r));
  const relay = fakeRelay(o);
  const reports: string[] = [];
  const configDir = path.join(dir, 'config');
  const flag = { on: true };
  const links = createRelayLinks({
    configDir,
    socketPath,
    createSocket: relay.createSocket,
    report: (m) => reports.push(m),
    homeLinkOn: () => flag.on,
  });
  links.enroll({
    relayUrl: 'wss://relay.example/v1/ws',
    hostId: TARGET,
    secret: 'S'.repeat(43),
    pairId: PAIR,
    appPub: toBase64(prim.x25519Base(prim.randomBytes(32))),
    appEphPub: toBase64(prim.x25519Base(prim.randomBytes(32))),
  });
  await until(() => !!relay.target()?.open, 'the target is on the relay');
  links.keepHomeLink('fp-home', laneLink({ id: LINK, home: HOME, secret: SECRET }), PINNED);
  const dialler = createRelayDialler({
    credentialOf: (id: string) => (id === HOME ? { relayUrl: 'wss://relay.example/v1/ws', secret: 'H'.repeat(43) } : null),
    createSocket: relay.createSocket,
  });
  const machine = { id: 'm1', name: 'Studio', link: LINK_TEXT, hostId: PINNED };
  const open: any[] = [];
  const dial = async () => {
    const tr = await dialler.dial(machine);
    open.push(tr);
    // a session the target ended: its local connection is gone, which is what stops the home being served
    const before = ends.closed;
    return { tr, cut: () => ends.closed > before };
  };
  t.after(() => {
    for (const tr of open) tr.close();
    links.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, configDir, relay, links, dialler, machine, served, reports, dial, ends, flag };
}

test('the home dials on its own lane with its own credential and speaks the line protocol end to end', async (t) => {
  const r = await rig(t);
  const { tr: transport } = await r.dial();
  const lane = r.relay.home();
  assert.equal(new URL(lane.url).searchParams.get('link'), LINK);
  assert.equal(lane.headers.authorization, `Bearer mh1.${HOME}.${'H'.repeat(43)}`);
  const events: any[] = [];
  const off = transport.onEvent((e: any) => events.push(e));
  assert.deepEqual(await transport.request('host.status', { a: 1 }), { method: 'host.status', params: { a: 1 } });
  assert.deepEqual(await transport.request('host.challenge'), { method: 'host.challenge' });
  assert.deepEqual(events[0], { event: 'frame', chatId: 'c1' });
  off();
  await assert.rejects(transport.request('fail'), (e: any) => e.code === 'forbidden' && e.message === 'No.');
  // nothing of the brief crosses the relay in the clear
  await transport.request('chat.start', { text: 'BRIEF-SECRET' });
  assert.ok(!JSON.stringify(lane.sent).includes('BRIEF-SECRET'));
  let closed = 0;
  transport.onClose(() => closed++);
  transport.close();
  assert.equal(closed, 1);
  transport.onClose(() => closed++);
  assert.equal(closed, 2);
  await assert.rejects(transport.request('host.status'), /lost/);
});

test('a line that is not the protocol ends the connection; a removed home key cuts its session off at once', async (t) => {
  const r = await rig(t);
  const { tr: transport } = await r.dial();
  await assert.rejects(transport.request('garble'), /not the Host protocol/);
  const { tr: again, cut } = await r.dial();
  await again.request('host.status');
  assert.equal(r.links.forgetHomeLink('fp-home'), true);
  await until(cut, "the home's connection to the Host socket ends");
  assert.equal(r.links.forgetHomeLink('fp-home'), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r.configDir, 'home-links.json'), 'utf8')).links, []);
  // the lane is not served any more: a new dial finds no one to answer its session
  const served = r.served.length;
  await assert.rejects(r.dialler.dial(r.machine), /did not answer/);
  assert.equal(r.served.length, served);
});

test("the home lane's events and refusals never touch the app's enrollment", async (t) => {
  const r = await rig(t);
  const target = r.relay.target();
  // a frame on a pair this Host serves no home for is dropped
  target.say({ t: 'frame', pair: 'p_otherlink01', dir: 'm2p', ctr: 0, nonce: 'AA', box: 'AA' });
  const one = await r.dial();
  await one.tr.request('host.status');
  target.say({ t: 'error', code: 'peer_offline', pair: LINK });
  await until(one.cut, 'the home session ends on peer_offline');
  const two = await r.dial();
  await two.tr.request('host.status');
  target.say({ t: 'event', ev: 'pair.removed', pair: LINK, reason: 'revoked' });
  await until(two.cut, 'the home session ends on its pair removed');
  // the app's enrollment is still there
  assert.equal(r.links.status().links.length, 1);
  assert.deepEqual(r.links.credentialOf(TARGET), { relayUrl: 'wss://relay.example/v1/ws', secret: 'S'.repeat(43) });
  assert.equal(r.links.credentialOf(HOME), null);
  const three = await r.dial();
  await three.tr.request('host.status');
  target.say({ t: 'event', ev: 'peer', pair: LINK, online: false });
  await until(three.cut, 'the home session ends when the home goes');
  // an event of the home lane that is neither is ignored; the app's own peer_offline is the app's
  target.say({ t: 'event', ev: 'mailbox.dropped', pair: LINK });
  target.say({ t: 'error', code: 'peer_offline', pair: PAIR });
  target.say({ t: 'error', code: 'rate_limited', pair: LINK });
  const four = await r.dial();
  await four.tr.request('host.status');
  // the target's relay socket ends: the home sessions on it end too
  target.close(1006);
  await until(four.cut, 'the home session ends with the relay socket');
});

test('the home allowed again replaces its lane; the Host stopping ends every home session', async (t) => {
  const r = await rig(t);
  const one = await r.dial();
  await one.tr.request('host.status');
  r.links.keepHomeLink('fp-home', laneLink({ id: LINK, home: HOME, secret: SECRET }), PINNED);
  await until(one.cut, 'a new allow ends the old session');
  const two = await r.dial();
  await two.tr.request('host.status');
  r.links.close();
  await until(two.cut, 'stopping ends it');
});

test('a link the home cannot follow, or a relay that refuses its lane, fails the dial with no session', async (t) => {
  const r = await rig(t, { refuseHome: true });
  await assert.rejects(r.dialler.dial({ ...r.machine, link: 'ssh://studio' }), { code: 'machine_link_unknown' });
  await assert.rejects(r.dialler.dial({ ...r.machine, link: `mhl1:${LINK}.h_other0000000000001.${SECRET}` }), {
    code: 'machine_link_unknown',
  });
  await assert.rejects(r.dialler.dial(r.machine), /relay connection ended/);
});

test('a session the target will not answer fails the dial (no target on the relay)', async (t) => {
  const relay = fakeRelay();
  const dialler = createRelayDialler({
    credentialOf: () => ({ relayUrl: 'wss://relay.example/v1/ws', secret: 'H'.repeat(43) }),
    createSocket: relay.createSocket,
  });
  const started = dialler.dial({ id: 'm1', name: 'Studio', link: LINK_TEXT, hostId: PINNED });
  await until(() => !!relay.home()?.open, 'the lane opens');
  relay.home().say({ t: 'error', code: 'peer_offline', pair: LINK });
  await assert.rejects(started, /not connected to the relay/);
  t.after(() => undefined);
});

test("a stream's end or reset rejects what waits; ignored states keep the transport", async () => {
  const s: any = { write: () => true, reset: () => undefined, consumed: () => undefined };
  let ended = 0;
  const tr = streamTransport(s, () => ended++);
  const p = tr.request('x');
  s.onEnd();
  await assert.rejects(p, /closed the connection/);
  assert.equal(ended, 1);
  const s2: any = { write: () => true, reset: () => undefined, consumed: () => undefined };
  const tr2 = streamTransport(s2, () => undefined);
  const p2 = tr2.request('x');
  s2.onReset('');
  await assert.rejects(p2, /was lost/);
  const s3: any = { write: () => true, reset: () => undefined, consumed: () => undefined };
  const tr3 = streamTransport(s3, () => undefined);
  const p3 = tr3.request('x');
  s3.onReset('gone away');
  await assert.rejects(p3, /gone away/);
});

test("host.clientAdd keeps a home key's relay link with it, and refuses a link it cannot take", () => {
  process.env.MOPILOT_MOMO_HOST_LINK = '1';
  const kept: any[] = [];
  const pairing: any = { add: () => 'fp1', settled: () => null, list: () => [] };
  const who = { fingerprint: 'owner', name: 'Mac', kind: 'desktop' } as const;
  const clients = createHostClients({
    pairing,
    connected: () => false,
    close: () => undefined,
    homeLanes: { keep: (fp: string, l: any) => kept.push([fp, l]) },
  });
  assert.deepEqual(clients.call('host.clientAdd', { kind: 'home', publicKey: 'k', link: { id: LINK, home: HOME, secret: SECRET } }, who), {
    fingerprint: 'fp1',
  });
  assert.deepEqual(kept, [['fp1', { linkId: LINK, home: HOME, secret: SECRET }]]);
  assert.throws(() => clients.call('host.clientAdd', { kind: 'home', publicKey: 'k', link: { id: 'bad' } }, who), {
    code: 'machine_link_unknown',
  });
  // a home key with no link is added as before; a Host with nowhere to keep a link refuses one
  clients.call('host.clientAdd', { kind: 'home', publicKey: 'k' }, who);
  assert.equal(kept.length, 1);
  const bare = createHostClients({ pairing, connected: () => false, close: () => undefined });
  assert.throws(() => bare.call('host.clientAdd', { kind: 'home', publicKey: 'k', link: { id: LINK, home: HOME, secret: SECRET } }, who), {
    code: 'machine_link_unknown',
  });
});

test('the link is wired only while momo.hostLink is on: a removed home key forgets its lane, the tasks service gets the dialler', async () => {
  const forgot: string[] = [];
  const reports: string[] = [];
  let listener: any;
  let bound: any;
  const pairing = { hostId: () => PINNED, onForgotten: (fn: any) => (listener = fn) };
  const relayLinks: any = {
    keepHomeLink: (fp: string, link: any, hostId: string) => forgot.push(`keep ${fp} ${link.linkId} ${hostId}`),
    forgetHomeLink: (fp: string) => {
      if (fp === 'boom') throw new Error('disk');
      if (fp === 'odd') throw 'not an error';
      forgot.push(`forget ${fp}`);
      return true;
    },
    credentialOf: () => null,
  };
  const momo = { service: (id: string) => (id === 'tasks' ? { bindHostLink: (l: any) => (bound = l) } : undefined) };
  // off: nothing is bound and no lane is kept, but a removed home key still forgets the lane it had
  assert.deepEqual(wireHostLink({ env: {}, pairing, relayLinks, momo, report: (m: string) => reports.push(m) }), {});
  assert.equal(bound, undefined);
  (listener as any)('fp0', 'home');
  assert.deepEqual(forgot, ['forget fp0']);
  forgot.length = 0;
  const { homeLanes } = wireHostLink({
    env: { MOPILOT_MOMO_HOST_LINK: '1' },
    pairing,
    relayLinks,
    momo,
    report: (m: string) => reports.push(m),
  }) as any;
  // the dialler asks this Host's own relay links for its credential: none, and the machine is not reachable that way
  await assert.rejects((bound as any).dial({ id: 'm1', name: 'Studio', link: LINK_TEXT, hostId: PINNED }), {
    code: 'machine_link_unknown',
  });
  homeLanes.keep('fp1', { linkId: LINK });
  (listener as any)('fp1', 'home');
  (listener as any)('fp2', 'desktop');
  (listener as any)('boom', 'home');
  (listener as any)('odd', 'home');
  assert.deepEqual(forgot, [`keep fp1 ${LINK} ${PINNED}`, 'forget fp1']);
  assert.match(reports[0], /could not forget .*disk/);
  assert.match(reports[1], /could not forget .*not an error/);
  // no home on this Host: nothing is bound, the target side still is
  assert.ok(wireHostLink({ env: { MOPILOT_MOMO_HOST_LINK: '1' }, pairing, relayLinks, momo: null, report: () => undefined }).homeLanes);
});

test("the home hears its machine go: the dial's session ends, and the lane's other pairs and events are not its", async (t) => {
  const r = await rig(t);
  const { tr } = await r.dial();
  let closed = false;
  tr.onClose(() => (closed = true));
  const lane = r.relay.home();
  lane.say({ t: 'event', ev: 'peer', pair: 'p_otherlink01', online: false });
  lane.say({ t: 'event', ev: 'mailbox.dropped', pair: LINK });
  lane.say({ t: 'frame', pair: 'p_otherlink01', dir: 'p2m', ctr: 0, nonce: 'AA', box: 'AA' });
  await tr.request('host.status');
  assert.equal(closed, false);
  lane.say({ t: 'event', ev: 'peer', pair: LINK, online: true });
  await until(() => closed, 'the machine reconnecting ends the session');
  const again = await r.dial();
  let againClosed = false;
  again.tr.onClose(() => (againClosed = true));
  r.relay.home().say({ t: 'event', ev: 'pair.removed', pair: LINK });
  await until(() => againClosed, 'the link removed ends it');
});

test("a home lane arriving on another of the target's relay sockets replaces the session on the first", async (t) => {
  const r = await rig(t);
  r.links.enroll({
    relayUrl: 'wss://relay.example/v1/ws',
    hostId: 'h_target000000000002',
    secret: 'T'.repeat(43),
    pairId: 'p_apppair02',
    appPub: toBase64(prim.x25519Base(prim.randomBytes(32))),
    appEphPub: toBase64(prim.x25519Base(prim.randomBytes(32))),
  });
  await until(() => r.relay.sockets.filter((s: any) => !s.homeLane && s.open).length === 2, 'both enrollments are on the relay');
  const one = await r.dial();
  await one.tr.request('host.status');
  const hello = r.relay.home().sent.find((m: any) => m.t === 'frame' && m.ctr === 0);
  // the fake relay sent the lane to the newest target socket: the first one is the other
  const other = r.relay.sockets.filter((s: any) => !s.homeLane)[0];
  other.say(hello);
  await until(one.cut, 'the first session ends');
  // events with no pair, and frames on the enrollment's own pair, are the enrollment's
  other.say({ t: 'event', ev: 'mailbox.dropped' });
  other.say({ t: 'frame', pair: PAIR, dir: 'm2p', ctr: 5, nonce: 'AA', box: 'AA' });
});

test('home lanes kept: another home stays, the same link under a new key replaces the old; an unreadable file reads as none', async (t) => {
  const r = await rig(t);
  const file = path.join(r.configDir, 'home-links.json');
  r.links.keepHomeLink('fp-other', laneLink({ id: 'p_homelink02', home: HOME, secret: SECRET }), PINNED);
  r.links.keepHomeLink('fp-new', laneLink({ id: LINK, home: HOME, secret: SECRET }), PINNED);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(file, 'utf8')).links.map((l: any) => [l.fingerprint, l.linkId]),
    [
      ['fp-other', 'p_homelink02'],
      ['fp-new', LINK],
    ],
  );
  assert.equal((fs.statSync(file).mode & 0o777).toString(8), '600');
  const reports: string[] = [];
  fs.writeFileSync(file, 'garbage');
  const broken = createRelayLinks({
    configDir: r.configDir,
    socketPath: path.join(r.dir, 'h.sock'),
    createSocket: r.relay.createSocket,
    report: (m) => reports.push(m),
  });
  assert.equal(broken.forgetHomeLink('fp-new'), false);
  assert.match(reports[0], /MoMo links .* cannot be read/);
  fs.writeFileSync(file, JSON.stringify({ links: 'x' }));
  const odd = createRelayLinks({ configDir: r.configDir, socketPath: path.join(r.dir, 'h.sock'), createSocket: r.relay.createSocket });
  assert.equal(odd.forgetHomeLink('fp-new'), false);
  fs.writeFileSync(file, JSON.stringify({ links: [{ fingerprint: 'fp-x', linkId: LINK, home: HOME, root: 'AA' }] }));
  const kept = createRelayLinks({ configDir: r.configDir, socketPath: path.join(r.dir, 'h.sock'), createSocket: r.relay.createSocket });
  assert.equal(kept.forgetHomeLink('fp-x'), true);
  broken.close();
  odd.close();
  kept.close();
});

test("a machine's own refusal is told with its name; a link it cannot follow says Allow it again", async () => {
  const { refusalWords } = await import('../shared/host/refusalWords.mjs');
  assert.equal(
    refusalWords('machine_refused', { machine: 'Studio', message: 'MoMo has too many task sessions on this machine to start another.' })
      ?.line,
    'MoMo has too many task sessions on Studio to start another.',
  );
  assert.equal(
    refusalWords('machine_refused', { machine: 'Studio', message: 'A task starts with its brief and nothing else.' })?.line,
    'Studio: A task starts with its brief and nothing else.',
  );
  assert.equal(refusalWords('machine_refused', { machine: 'Studio' })?.line, "Studio: doesn't let MoMo do that.");
  assert.match(String(refusalWords('machine_link_unknown', { machine: 'Studio' })?.line), /reach Studio through the relay/);
});

test('a lane kept while momo.hostLink was on is not served once it is off', async (t) => {
  const r = await rig(t);
  const one = await r.dial();
  await one.tr.request('host.status');
  const hello = r.relay.home().sent.find((m: any) => m.t === 'frame' && m.ctr === 0);
  const target = r.relay.target();
  r.flag.on = false;
  const before = target.sent.filter((m: any) => m.t === 'frame').length;
  target.say(hello);
  await wait(100);
  assert.equal(target.sent.filter((m: any) => m.t === 'frame').length, before, 'the target answers nothing on the lane');
});
