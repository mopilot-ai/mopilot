// MoMo's home link on the relay (#5474): the app adds and removes a link between two of its account's Hosts on its host lane, the
// home dials with its own Host credential on `?as=homelink&link=`, frames go live both ways under the link id and are never stored,
// each end hears the other, and a removed link or a Host that goes (revoked, re-bound) ends the lane with 4403.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import WebSocket from 'ws';
import { loadConfig } from '../relay/src/config.mjs';
import { createVerifier } from '../relay/src/auth.mjs';
import { createRelay } from '../relay/src/server.mjs';
import { laneOf, refreshed } from '../relay/src/hosts.mjs';
import { bucketId, homeLinkIdentity, lanesOf, linkLaneId } from '../relay/src/homeLink.mjs';
import { refusalFor } from '../relay/src/liveness.mjs';
import { HostStore } from '../relay/src/hostStore.mjs';
import { b64, makeDb, makeHub, makeKeys, FakeSocket, settle } from './support/relayKit.ts';

const { db, reset } = await makeDb();
const HOME = 'h_home000000000001';
const TARGET = 'h_target0000000001';
const OTHER = 'h_other00000000001';
const SPARE = 'h_spare00000000001';
const LINK = 'p_homelink01';
const SECRET = 'A'.repeat(43);
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const exp = Date.UTC(2031, 0, 1);
const lane = (userId = 'u1', did = 'mac1') => laneOf({ userId, deviceId: did, kind: 'desktop', expMs: exp });
const hostIdentity = (id: string, userId = 'u1') => ({ userId, deviceId: id, kind: 'host', expMs: Number.MAX_SAFE_INTEGER });
const hf = (dir: 'm2p' | 'p2m', ctr: number, pair = LINK) => ({ t: 'frame', pair, dir, ctr, nonce: b64(24), box: b64(40, ctr) });

async function rig(limits: object = {}) {
  await reset();
  const r = makeHub(db, { limits });
  const connect = async (identity: any) => {
    const socket = new FakeSocket();
    const h = r.hub.connect(socket as any, identity);
    await settle(r.hub);
    const say = async (m: object) => {
      h.message(JSON.stringify(m));
      await settle(r.hub);
    };
    return { socket, h, say };
  };
  const app = await connect(lane());
  let n = 0;
  const register = async (host: string, via = app) => {
    await via.say({ t: 'host.register', host, pair: `p_hostpair${String(++n).padStart(2, '0')}`, hash: hash(SECRET) });
    assert.equal(via.socket.last().op, 'host.register');
  };
  await register(HOME);
  await register(TARGET);
  const linkLane = async (link = LINK, home = HOME) => {
    const identity = await homeLinkIdentity(r.hub, hostIdentity(home) as any, link);
    assert.ok(identity && typeof identity === 'object');
    return connect(identity);
  };
  return { ...r, connect, app, register, linkLane };
}

test('homelink.add checks its input and who asks; the same two Hosts again replace the old link', async () => {
  const r = await rig();
  for (const bad of [
    { home: HOME, target: TARGET, link: 'nope' },
    { home: 'nope', target: TARGET, link: LINK },
    { home: HOME, target: 7, link: LINK },
    { home: HOME, target: HOME, link: LINK },
  ]) {
    await r.app.say({ t: 'homelink.add', ...bad });
    assert.equal(r.app.socket.last().code, 'bad_message');
  }
  await r.app.say({ t: 'homelink.remove', link: 'nope' });
  assert.equal(r.app.socket.last().code, 'bad_message');
  // a Host of another account cannot be either end
  const other = await r.connect(lane('u2', 'mac7'));
  await r.register(OTHER, other);
  await r.app.say({ t: 'homelink.add', home: HOME, target: OTHER, link: LINK });
  assert.deepEqual(r.app.socket.last(), { t: 'error', code: 'unknown_host', link: LINK });
  await other.say({ t: 'homelink.add', home: OTHER, target: TARGET, link: LINK });
  assert.equal(other.socket.last().code, 'unknown_host');
  // a Host's own token, a desktop on its phone lane and a phone cannot add or remove a link
  const host = await r.connect(hostIdentity(HOME));
  const mac = await r.connect({ userId: 'u1', deviceId: 'mac9', kind: 'desktop', expMs: exp });
  for (const who of [host, mac]) {
    await who.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
    assert.equal(who.socket.last().code, 'forbidden');
    await who.say({ t: 'homelink.remove', link: LINK });
    assert.equal(who.socket.last().code, 'forbidden');
  }
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK, rid: 'a' });
  assert.deepEqual(r.app.socket.last(), { t: 'ok', op: 'homelink.add', link: LINK, rid: 'a' });
  // sent again (the app retries until answered): the same link, its lane left alone
  const home = await r.linkLane();
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  assert.equal(r.app.socket.last().op, 'homelink.add');
  assert.equal(home.socket.closedWith, null);
  // a link id that is another link's is refused, and the old link stays
  await r.register(SPARE);
  await r.app.say({ t: 'homelink.add', home: HOME, target: SPARE, link: LINK });
  assert.equal(r.app.socket.last().code, 'link_exists');
  assert.equal((await r.hub.hosts.link(LINK))?.targetHostId, TARGET);
  // a new link for the same two Hosts replaces the old one: its lane is closed and the target told
  const target = await r.connect(hostIdentity(TARGET));
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: 'p_homelink02' });
  assert.deepEqual(home.socket.closedWith, { code: 4403, reason: 'revoked' });
  assert.ok(target.socket.events('pair.removed').some((e: any) => e.pair === LINK));
  assert.equal(await r.hub.hosts.link(LINK), null);
});

test('the home dials with its own credential: a link is required, and only its own home may use it', async () => {
  const r = await rig();
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  const identity = await homeLinkIdentity(r.hub, { ...hostIdentity(HOME), ip: '1.2.3.4' } as any, LINK);
  assert.deepEqual(identity, {
    userId: 'u1',
    deviceId: linkLaneId(HOME, TARGET),
    baseDeviceId: HOME,
    kind: 'homelink',
    link: LINK,
    target: TARGET,
    expMs: Number.MAX_SAFE_INTEGER,
    ip: '1.2.3.4',
  });
  assert.equal(bucketId(identity as any), HOME);
  assert.equal(bucketId(hostIdentity(HOME) as any), HOME);
  assert.equal(await homeLinkIdentity(r.hub, hostIdentity(HOME) as any, null), null, 'no link');
  assert.equal(await homeLinkIdentity(r.hub, hostIdentity(HOME) as any, 'junk'), null);
  assert.equal(await homeLinkIdentity(r.hub, hostIdentity(HOME) as any, 'p_nosuchlink1'), 'revoked');
  assert.equal(await homeLinkIdentity(r.hub, hostIdentity(TARGET) as any, LINK), 'revoked', 'the target is not the home');
  // the lane never refreshes with an account token
  assert.equal(refreshed(identity as any, { userId: 'u1', deviceId: HOME, kind: 'desktop', expMs: 5 }), null);
  // a home lane is not one of the account's devices: the device cap does not count it
  assert.equal(refusalFor(r.hub, identity as any, null), null);
});

test('frames go live both ways under the link id and are never stored; each end hears the other', async () => {
  const r = await rig();
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  const target = await r.connect(hostIdentity(TARGET));
  // the target sends while the home is away: answered peer_offline, nothing kept
  await target.say(hf('p2m', 1));
  assert.deepEqual(target.socket.last(), { t: 'error', code: 'peer_offline', pair: LINK, ctr: 1 });
  const home = await r.linkLane();
  const hello = home.socket.of('hello')[0];
  assert.equal(hello.kind, 'homelink');
  assert.equal(hello.device, linkLaneId(HOME, TARGET));
  assert.deepEqual(hello.pairs, [{ pair: LINK, role: 'mac', joined: true, peerOnline: true }]);
  assert.deepEqual(target.socket.events('peer').at(-1), { t: 'event', ev: 'peer', pair: LINK, online: true });
  await home.say(hf('m2p', 1));
  await target.say(hf('p2m', 1));
  assert.equal(target.socket.of('frame').length, 1);
  assert.equal(target.socket.of('frame')[0].pair, LINK);
  assert.equal(home.socket.of('frame').length, 1);
  assert.equal(home.socket.of('ack').length, 0, 'live frames are not acknowledged');
  for (const table of ['relay_mailbox', 'relay_drops']) {
    const stored = await db.query(`SELECT count(*) AS c FROM ${table}`);
    assert.equal(Number(stored.rows[0].c), 0, `nothing in ${table}`);
  }
  // wrong direction or another pair, from either end
  await home.say(hf('p2m', 2));
  assert.equal(home.socket.last().code, 'bad_dir');
  await home.say(hf('m2p', 2, 'p_hostpair01'));
  assert.equal(home.socket.last().code, 'unknown_pair');
  await target.say(hf('m2p', 2));
  assert.equal(target.socket.last().code, 'bad_dir');
  // another Host cannot talk on the link, connected home or not
  await r.register(OTHER);
  const other = await r.connect(hostIdentity(OTHER));
  await other.say(hf('p2m', 1));
  assert.equal(other.socket.last().code, 'unknown_pair');
  // the target goes and comes back: the home hears both
  target.h.close(1006);
  await settle(r.hub);
  assert.deepEqual(home.socket.events('peer').at(-1), { t: 'event', ev: 'peer', pair: LINK, online: false });
  const back = await r.connect(hostIdentity(TARGET));
  assert.deepEqual(home.socket.events('peer').at(-1), { t: 'event', ev: 'peer', pair: LINK, online: true });
  // the home goes: the target hears it, and its frames are offline again (a lane that went is not routed to)
  home.h.close(1000);
  await settle(r.hub);
  assert.deepEqual(back.socket.events('peer').at(-1), { t: 'event', ev: 'peer', pair: LINK, online: false });
  assert.equal(lanesOf(r.hub).size, 0);
  await back.say(hf('p2m', 3));
  assert.equal(back.socket.last().code, 'peer_offline');
  // a home whose target is away hears so in its hello and its frames are answered peer_offline
  back.h.close(1006);
  await settle(r.hub);
  const alone = await r.linkLane();
  assert.equal(alone.socket.of('hello')[0].pairs[0].peerOnline, false);
  await alone.say(hf('m2p', 3));
  assert.equal(alone.socket.last().code, 'peer_offline');
  // an account token cannot take the lane over: auth is answered and changes nothing
  const held = r.hub.conns.get(String(alone.socket.of('hello')[0].device))!.identity;
  await alone.say({ t: 'auth', token: 'tok-anything' });
  assert.equal(alone.socket.closedWith, null);
  assert.equal(r.hub.conns.get(held.deviceId)!.identity, held);
});

test('homelink.remove closes the lane with 4403 and tells the target; it is safe to repeat and stays within the account', async () => {
  const r = await rig();
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  const target = await r.connect(hostIdentity(TARGET));
  const home = await r.linkLane();
  const stranger = await r.connect(lane('u2', 'mac7'));
  await stranger.say({ t: 'homelink.remove', link: LINK });
  assert.equal(stranger.socket.last().removed, false);
  assert.equal(home.socket.closedWith, null);
  await r.app.say({ t: 'homelink.remove', link: LINK, rid: 'x' });
  assert.deepEqual(r.app.socket.last(), { t: 'ok', op: 'homelink.remove', link: LINK, removed: true, rid: 'x' });
  assert.deepEqual(home.socket.closedWith, { code: 4403, reason: 'revoked' });
  assert.deepEqual(target.socket.events('pair.removed').at(-1), { t: 'event', ev: 'pair.removed', pair: LINK, reason: 'revoked' });
  await r.app.say({ t: 'homelink.remove', link: LINK });
  assert.equal(r.app.socket.last().removed, false);
  // removed while away: the target is not connected, nothing to close
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  target.h.close(1000);
  await settle(r.hub);
  await r.app.say({ t: 'homelink.remove', link: LINK });
  assert.equal(r.app.socket.last().removed, true);
});

test('a Host that is revoked or re-bound takes its links: the lane closes, and the old link is refused afterwards', async () => {
  const r = await rig();
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  const home = await r.linkLane();
  const stale = await homeLinkIdentity(r.hub, hostIdentity(HOME) as any, LINK);
  // the target is revoked and bound again under the same id: the link went with it
  await r.app.say({ t: 'host.revoke', host: TARGET });
  assert.deepEqual(home.socket.closedWith, { code: 4403, reason: 'revoked' });
  assert.equal(lanesOf(r.hub).size, 0);
  await r.register(TARGET);
  assert.equal(await r.hub.hosts.link(LINK), null);
  assert.equal(await homeLinkIdentity(r.hub, hostIdentity(HOME) as any, LINK), 'revoked');
  // a socket whose upgrade passed before the link went is closed when it starts
  const late = await r.connect(stale);
  assert.deepEqual(late.socket.closedWith, { code: 4403, reason: 'revoked' });
  // the home is revoked: its lane closes and the target is told
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  const target = await r.connect(hostIdentity(TARGET));
  const again = await r.linkLane();
  await r.app.say({ t: 'host.revoke', host: HOME });
  assert.deepEqual(again.socket.closedWith, { code: 4403, reason: 'revoked' });
  assert.ok(target.socket.events('pair.removed').some((e: any) => e.pair === LINK));
  // the app device that issued both is revoked: every link of its Hosts goes
  await r.register(HOME);
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  const third = await r.linkLane();
  await r.hub.revoke({ userId: 'u1', deviceId: 'mac1' });
  assert.equal(third.socket.closedWith?.code, 4403);
  const left = await db.query('SELECT count(*) AS c FROM relay_home_links');
  assert.equal(Number(left.rows[0].c), 0);
});

test('a home lane pays from its home Host’s frame and connect buckets', async () => {
  const r = await rig({ frameBurst: 1, frameRate: 0.001, maxWaitMs: 0, connectBurst: 2, connectRate: 0.001 });
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  const host = await r.connect(hostIdentity(HOME));
  // the Host's one frame token goes on a frame of its own
  await host.say(hf('p2m', 1, 'p_hostpair01'));
  const home = await r.linkLane();
  await home.say(hf('m2p', 1));
  assert.deepEqual(home.socket.closedWith, { code: 1008, reason: 'rate limited' });
  // the Host connected once and its lane once: the burst of two is used up
  const more = await r.linkLane();
  assert.deepEqual(more.socket.closedWith, { code: 1013, reason: 'reconnecting too fast' });
});

test('over real sockets: the home on ?as=homelink reaches its target; no link, an account token or a stale link is refused', async () => {
  const keys = await makeKeys();
  await reset();
  const config = loadConfig({ AUTH_PUBLIC_KEY: keys.publicPem, DATABASE_URL: 'postgres://unused' });
  const relay = createRelay({
    config,
    db: db as any,
    verifier: createVerifier({ ...config.auth, publicKeyPem: keys.publicPem }),
    send: null,
  });
  const port = await relay.listen(0, '127.0.0.1');
  after(() => relay.close());
  const open = async (token: string, path = '/v1/ws') => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: { authorization: `Bearer ${token}` } });
    const inbox: any[] = [];
    ws.on('message', (d) => inbox.push(JSON.parse(String(d))));
    await new Promise((resolve, reject) => (ws.once('open', resolve), ws.once('error', reject)));
    const next = async (pred: (m: any) => boolean) => {
      for (let i = 0; i < 200; i++) {
        const m = inbox.find(pred);
        if (m) return m;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error('no message');
    };
    await next((m) => m.t === 'hello');
    return { ws, inbox, next };
  };
  const refused = (token: string, path: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: { authorization: `Bearer ${token}` } });
    return new Promise<string>((r) => {
      ws.once('error', (e) => r(e.message));
      ws.once('close', (code) => r(`closed ${code}`));
    });
  };
  const mac = await keys.sign('u1', 'mac1');
  const app = await open(mac, '/v1/ws?as=hostlink');
  for (const [host, pair] of [
    [HOME, 'p_hostpair01'],
    [TARGET, 'p_hostpair02'],
  ]) {
    app.ws.send(JSON.stringify({ t: 'host.register', host, pair, hash: hash(SECRET) }));
    await app.next((m) => m.op === 'host.register' && m.host === host);
  }
  app.ws.send(JSON.stringify({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK, rid: 'l' }));
  await app.next((m) => m.op === 'homelink.add');
  const target = await open(`mh1.${TARGET}.${SECRET}`);
  const home = await open(`mh1.${HOME}.${SECRET}`, `/v1/ws?as=homelink&link=${LINK}`);
  assert.equal(home.inbox[0].device, linkLaneId(HOME, TARGET));
  home.ws.send(JSON.stringify(hf('m2p', 1)));
  assert.equal((await target.next((m) => m.t === 'frame')).pair, LINK);
  target.ws.send(JSON.stringify(hf('p2m', 1)));
  assert.equal((await home.next((m) => m.t === 'frame')).pair, LINK);
  assert.match(await refused(`mh1.${HOME}.${SECRET}`, '/v1/ws?as=homelink'), /401/, 'a link is required');
  assert.match(await refused(mac, `/v1/ws?as=homelink&link=${LINK}`), /401/, 'an account token is not a Host');
  assert.equal(await refused(`mh1.${TARGET}.${SECRET}`, `/v1/ws?as=homelink&link=${LINK}`), 'closed 4403', 'not its link');
  assert.equal(await refused(`mh1.${HOME}.${SECRET}`, '/v1/ws?as=homelink&link=p_nosuchlink1'), 'closed 4403');
  assert.equal(await refused(`mh1.${HOME}.${'B'.repeat(43)}`, `/v1/ws?as=homelink&link=${LINK}`), 'closed 4403', 'a wrong secret');
  const gone = new Promise<number>((r) => home.ws.once('close', r));
  app.ws.send(JSON.stringify({ t: 'homelink.remove', link: LINK }));
  assert.equal(await gone, 4403);
  assert.equal((await target.next((m) => m.ev === 'pair.removed')).pair, LINK);
  target.ws.close();
  app.ws.close();
});

test('a link frame past its pair bucket closes the sender; a database failure while adding a link is not read as a taken id', async () => {
  const r = await rig({ pairFrameBurst: 1, pairFrameRate: 0.001, maxWaitMs: 0 });
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  await r.connect(hostIdentity(TARGET));
  const home = await r.linkLane();
  await home.say(hf('m2p', 1));
  assert.equal(home.socket.closedWith, null);
  await home.say(hf('m2p', 2));
  assert.deepEqual(home.socket.closedWith, { code: 1008, reason: 'rate limited' });
  const broken = new HostStore({
    transaction: async () => {
      throw new Error('db down');
    },
  } as any);
  await assert.rejects(broken.addLink({ linkId: LINK, userId: 'u1', home: HOME, target: TARGET, createdBy: 'mac1', now: 0 }), /db down/);
});

test('over real sockets: a refused device that keeps dialing is answered 429 from its own connect bucket', async () => {
  const keys = await makeKeys();
  await reset();
  const config = loadConfig({
    AUTH_PUBLIC_KEY: keys.publicPem,
    DATABASE_URL: 'postgres://unused',
    MAX_CONNECTIONS_PER_ACCOUNT: '1',
    CONNECT_BURST: '1',
  });
  const relay = createRelay({
    config,
    db: db as any,
    verifier: createVerifier({ ...config.auth, publicKeyPem: keys.publicPem }),
    send: null,
  });
  const port = await relay.listen(0, '127.0.0.1');
  after(() => relay.close());
  const dial = (token: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`, { headers: { authorization: `Bearer ${token}` } });
    return new Promise<{ ws: WebSocket; result: string }>((r) => {
      ws.once('message', () => r({ ws, result: 'open' }));
      ws.once('error', (e) => r({ ws, result: e.message }));
      ws.once('close', (code) => r({ ws, result: `closed ${code}` }));
    });
  };
  const first = await dial(await keys.sign('u1', 'mac1'));
  assert.equal(first.result, 'open');
  const second = await keys.sign('u1', 'mac2');
  assert.equal((await dial(second)).result, 'closed 4429');
  assert.match((await dial(second)).result, /429/);
  first.ws.close();
});

test('a link id can never be a pair id, nor a pair id a link id, so a home cannot speak on a Host’s app pair (M4)', async () => {
  const r = await rig();
  // the target's own app pair, and a Mac's pending pair, cannot be taken as a link id
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: 'p_hostpair02' });
  assert.deepEqual(r.app.socket.last(), { t: 'error', code: 'link_exists', link: 'p_hostpair02' });
  const mac = await r.connect({ userId: 'u1', deviceId: 'mac9', kind: 'desktop', expMs: exp });
  await mac.say({ t: 'pair.register', pair: 'p_macpair001' });
  assert.equal(mac.socket.last().op, 'pair.register');
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: 'p_macpair001' });
  assert.equal(r.app.socket.last().code, 'link_exists');
  assert.equal(await r.hub.hosts.link('p_macpair001'), null);
  // a link's id cannot be registered as a pair afterwards, by a Mac or for a Host
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  await mac.say({ t: 'pair.register', pair: LINK });
  assert.deepEqual(mac.socket.last(), { t: 'error', code: 'pair_exists', pair: LINK });
  await r.app.say({ t: 'host.register', host: 'h_spare00000000009', pair: LINK, hash: hash(SECRET) });
  assert.equal(r.app.socket.last().code, 'host_exists');
  const pairs = await db.query('SELECT count(*) AS c FROM relay_pairs WHERE pair_id = $1', [LINK]);
  assert.equal(Number(pairs.rows[0].c), 0);
});

test('only the app device that issued the target Host may add or remove its links (L2)', async () => {
  const r = await rig();
  const second = await r.connect(lane('u1', 'mac2'));
  await second.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  assert.deepEqual(second.socket.last(), { t: 'error', code: 'forbidden', link: LINK });
  assert.equal(await r.hub.hosts.link(LINK), null);
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  assert.equal(r.app.socket.last().op, 'homelink.add');
  const home = await r.linkLane();
  await second.say({ t: 'homelink.remove', link: LINK });
  assert.deepEqual(second.socket.last(), { t: 'error', code: 'forbidden', link: LINK });
  assert.equal(home.socket.closedWith, null);
  assert.ok(await r.hub.hosts.link(LINK));
  // a target the second device issued is its own to link, from a home the first one issued
  await r.register(SPARE, second);
  await second.say({ t: 'homelink.add', home: HOME, target: SPARE, link: 'p_homelink03' });
  assert.equal(second.socket.last().op, 'homelink.add');
});

test('auth on a home link socket is answered ok and changes nothing while the link is held; once the link is gone it closes 4403', async () => {
  const r = await rig();
  await r.app.say({ t: 'homelink.add', home: HOME, target: TARGET, link: LINK });
  const home = await r.linkLane();
  r.clock.advance(11 * 60_000);
  await home.say({ t: 'auth', token: 'whatever', rid: 'a' });
  assert.deepEqual(home.socket.last(), { t: 'ok', op: 'auth', rid: 'a' });
  assert.equal(home.socket.closedWith, null);
  await r.hub.hosts.removeLink({ linkId: LINK, userId: 'u1', ownerDeviceId: 'mac1' });
  await home.say({ t: 'auth', token: 'whatever' });
  assert.deepEqual(home.socket.closedWith, { code: 4403, reason: 'revoked' });
});
