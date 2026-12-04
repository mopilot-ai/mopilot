// A removed controller's relay link on the Host (host/src/relayLink.mjs retire, #5747): the link stays as a tombstone, kept on disk, whose streams never reach the Host's socket and only say the client was removed; no request authenticates through it, before or after a restart; it is forgotten when the other Mac removes the pair, when its time is up (on start, on use and by the sweep) or when it is the oldest past the most kept, and each step is told for the audit record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRelayLinks } from '../host/src/relayLink.mjs';
import { retireTogether } from '../host/src/relayEnrollments.mjs';
// @ts-ignore: plain ESM without declarations
import { MAX_TOMBSTONES, TOMBSTONE_MS } from '../host/src/relayTombstone.mjs';
import { createRelaySession } from '../shared/host/relaySession.mjs';
// @ts-ignore
import { createDecoder, encodeControl } from '../shared/host/frames.mjs';
import { ASKS, HOST, PAIR, appAsks, assertRefused, enrollApp, prim, rig, until } from './support/relayTombstoneRig.ts';

test('a retired link is a tombstone: kept on disk, its session kept for the refusal, and no request authenticates through it, before or after a Host restart', async (t) => {
  const r = await rig(t);
  const links = r.make();
  const root = enrollApp(links);
  await until(() => links.status().links[0]?.relay === 'open', 'the link opens');
  // before the removal a stream reaches the Host's socket (an echo here)
  assert.deepEqual(await appAsks(r, root, [{ id: 1, method: 'ping' }]), [{ id: 1, method: 'ping' }]);
  assert.equal(r.reached(), 1);

  assert.deepEqual(links.retire({ hostId: HOST }), { retired: true });
  assert.deepEqual(r.told, [{ kind: 'link.retired', outcome: 'kept' }]);
  assert.equal(JSON.parse(fs.readFileSync(r.file, 'utf8')).links[0].retiredAt, r.clock.now);
  assert.equal(links.status().links[0].session, 'open', 'the session stays: its streams end, and the next one is refused as a tombstone');
  assert.equal(links.status().links[0].retired, true);
  r.clock.now += 5;
  assert.deepEqual(links.retire({ hostId: HOST }), { retired: true }, 'retiring again is safe');
  assert.equal(JSON.parse(fs.readFileSync(r.file, 'utf8')).links[0].retiredAt, r.clock.now - 5, 'and keeps its time');
  assert.equal(r.told.length, 1);

  assertRefused(await appAsks(r, root, ASKS));
  assert.equal(r.reached(), 1, 'the Host socket is never reached through a tombstone');

  // a restart keeps the tombstone, and it still refuses
  links.close();
  const again = r.make();
  again.start();
  await until(() => again.status().links[0]?.relay === 'open', 'the tombstone dials again');
  assert.equal(again.status().links[0].retired, true);
  assertRefused(await appAsks(r, root, ASKS));
  assert.equal(r.reached(), 1);
  assert.deepEqual(again.pushTargets(), [], 'a tombstone is never a push target');
});

test('retiring a link the other Mac is using resets its open streams at both ends and keeps the session, so its next stream hears the removal at once (#5576)', async (t) => {
  const r = await rig(t);
  const links = r.make();
  const root = enrollApp(links);
  await until(() => links.status().links[0]?.relay === 'open', 'the link opens');
  const app = createRelaySession({ prim, root, pair: PAIR, role: 'app', send: (f) => (r.relay.last().say({ t: 'frame', ...f }), true) });
  r.relay.setApp((f: any) => app.handleFrame(f));
  t.after(() => app.close('done'));
  await app.start();
  // a live stream, piped to the Host's socket (an echo here), as the other Mac's open connection is
  const live: any = app.openStream();
  const echoed: Uint8Array[] = [];
  let reset = '';
  live.onData = (b: Uint8Array) => (live.consumed(b.length), echoed.push(b));
  live.onReset = (why: string) => (reset = why);
  live.write(new Uint8Array([1, 2, 3]));
  await until(() => echoed.length > 0, 'the echo');

  assert.deepEqual(links.retire({ hostId: HOST }), { retired: true });
  await until(() => reset !== '', 'the other Mac hears its open stream reset');
  assert.equal(links.status().links[0].session, 'open', 'the session stays, so the next stream is judged as a tombstone');
  assert.equal(app.state, 'open');

  // the next stream on the same session hears the removal without a new session
  const next: any = app.openStream();
  const decoder = createDecoder();
  const got: any[] = [];
  next.onData = (b: Uint8Array) => (next.consumed(b.length), got.push(...decoder.push(b).map((f: any) => f.message)));
  next.write(new Uint8Array(encodeControl({ id: 7, method: 'host.challenge' })));
  await until(() => got.length > 0, 'an answer on the next stream');
  assert.equal(got[0].code, 'unknown_client');
  assert.deepEqual(got[0].details, { linkRemoved: true });
  assert.equal(r.reached(), 1, 'only the stream opened before the removal reached the Host socket');
});

test('a tombstone goes when the other Mac removes the pair (or the relay revokes the credential), and that is told', async (t) => {
  const r = await rig(t);
  const links = r.make();
  enrollApp(links);
  await until(() => links.status().links[0]?.relay === 'open', 'open');
  links.retire({ hostId: HOST });
  r.relay.last().onclose({ code: 4403 });
  assert.deepEqual(links.status().links, []);
  assert.deepEqual(JSON.parse(fs.readFileSync(r.file, 'utf8')).links, []);
  enrollApp(links);
  await until(() => links.status().links[0]?.relay === 'open', 'open again');
  links.retire({ hostId: HOST });
  r.relay.last().say({ t: 'event', ev: 'pair.removed', pair: PAIR, reason: 'revoked' });
  assert.deepEqual(links.status().links, []);
  assert.deepEqual(
    r.told.map((e: any) => `${e.kind}:${e.outcome}`),
    ['link.retired:kept', 'link.forgotten:revoked', 'link.retired:kept', 'link.forgotten:pair_removed'],
  );
  // a link that is not a tombstone goes without an audit line
  enrollApp(links);
  assert.deepEqual(links.forget({ hostId: HOST }), { removed: true });
  assert.equal(r.told.length, 4);
});

test('a tombstone past its time is forgotten on start, on use and by the sweep; the sweep stops with the links', async (t) => {
  const r = await rig(t);
  const links = r.make();
  const root = enrollApp(links);
  await until(() => links.status().links[0]?.relay === 'open', 'open');
  links.retire({ hostId: HOST });
  // on use: the other Mac dials after the time is up
  r.clock.now += TOMBSTONE_MS;
  const app = createRelaySession({ prim, root, pair: PAIR, role: 'app', send: (f) => (r.relay.last().say({ t: 'frame', ...f }), true) });
  r.relay.setApp((f: any) => app.handleFrame(f));
  await app.start();
  const stream: any = app.openStream();
  stream.write(new Uint8Array(encodeControl({ id: 1, method: 'host.auth' })));
  await until(() => links.status().links.length === 0, 'the expired tombstone goes on use');
  app.close('done');
  assert.equal(r.reached(), 0);
  assert.deepEqual(r.told.at(-1), { kind: 'link.forgotten', outcome: 'expired' });

  // on start: a tombstone kept on disk past its time is never opened
  enrollApp(links);
  links.retire({ hostId: HOST });
  links.close();
  assert.deepEqual(r.stopped, [], 'no sweep was running before start');
  r.clock.now += TOMBSTONE_MS;
  const later = r.make();
  later.start();
  later.start();
  assert.deepEqual(later.status().links, []);
  assert.equal(r.sweeps.length, 1, 'one sweep per process');

  // by the sweep, while the Host runs
  enrollApp(later);
  later.retire({ hostId: HOST });
  r.clock.now += TOMBSTONE_MS;
  r.sweeps[0]();
  assert.deepEqual(later.status().links, []);
  later.close();
  assert.deepEqual(r.stopped, [1]);
});

test('past the most tombstones kept the oldest goes first; a link that was never kept is forgotten, not made a tombstone', async (t) => {
  const r = await rig(t);
  const links = r.make();
  const ids = Array.from({ length: MAX_TOMBSTONES + 1 }, (_, i) => `h_tomb${String(i).padStart(12, '0')}`);
  for (const [i, id] of ids.entries()) {
    enrollApp(links, id, `p_tombpair${String(i).padStart(2, '0')}`);
    r.clock.now += 1;
    links.retire({ hostId: id });
  }
  const kept = JSON.parse(fs.readFileSync(r.file, 'utf8')).links.map((e: any) => e.hostId);
  assert.equal(kept.length, MAX_TOMBSTONES);
  assert.equal(kept.includes(ids[0]), false, 'the oldest went');
  assert.deepEqual(r.told.at(-1), { kind: 'link.forgotten', outcome: 'evicted' });
  // open in this process but gone from the file (it was emptied by hand): nothing to keep, so the open link goes
  enrollApp(links, 'h_lone000000000001', 'p_lonepair01');
  fs.writeFileSync(r.file, JSON.stringify({ version: 1, links: [] }));
  assert.deepEqual(links.retire({ hostId: 'h_lone000000000001' }), { retired: false });
  assert.equal(
    links.status().links.some((l: any) => l.hostId === 'h_lone000000000001'),
    false,
  );
});

test('the command that runs while no Host serves makes tombstones in the file; an unreadable file stops it', async (t) => {
  const r = await rig(t);
  const links = r.make();
  enrollApp(links);
  enrollApp(links, 'h_other00000000001', 'p_otherpair1');
  links.close();
  const configDir = path.join(r.dir, 'config');
  assert.equal(
    retireTogether(
      configDir,
      [HOST, 'h_missing000000001'],
      42,
      (n: number) => n,
      () => [],
    ),
    1,
  );
  assert.equal(
    retireTogether(
      configDir,
      [HOST],
      43,
      (n: number) => n,
      () => [],
    ),
    0,
    'one already a tombstone keeps its time',
  );
  assert.deepEqual(
    JSON.parse(fs.readFileSync(r.file, 'utf8')).links.map((e: any) => [e.hostId, e.retiredAt]),
    [
      [HOST, 42],
      ['h_other00000000001', undefined],
    ],
  );
  fs.writeFileSync(r.file, '{');
  assert.throws(
    () =>
      retireTogether(
        configDir,
        [HOST],
        44,
        (n: number) => n,
        () => [],
      ),
    /cannot be read/,
  );
});

test('a time that is not a number counts as past it; a Host with no audit listener still makes tombstones; an unreadable file stops retire before anything is written', async (t) => {
  const r = await rig(t);
  const plain = createRelayLinks({
    configDir: path.join(r.dir, 'config'),
    socketPath: path.join(r.dir, 'h.sock'),
    createSocket: r.relay.createSocket,
  });
  t.after(() => plain.close());
  enrollApp(plain);
  assert.deepEqual(plain.retire({ hostId: HOST }), { retired: true });
  plain.close();
  for (const odd of [null, 'soon']) {
    const kept = JSON.parse(fs.readFileSync(r.file, 'utf8'));
    fs.writeFileSync(r.file, JSON.stringify({ ...kept, links: [{ ...kept.links[0], retiredAt: odd }] }));
    const links = r.make();
    links.start();
    assert.deepEqual(links.status().links, [], `retiredAt ${JSON.stringify(odd)} is past its time`);
    assert.deepEqual(r.told.at(-1), { kind: 'link.forgotten', outcome: 'expired' });
    links.close();
    fs.writeFileSync(r.file, JSON.stringify(kept));
  }
  const links = r.make();
  fs.writeFileSync(r.file, '{"version":1,"links":[');
  assert.throws(() => links.retire({ hostId: HOST }), /cannot be read/);
  assert.equal(fs.readFileSync(r.file, 'utf8'), '{"version":1,"links":[', 'the file is left as it was');
});

const PHONE = 'b'.repeat(64);
const OTHER = 'c'.repeat(64);
const SECOND = 'h_tomb000000000002';
const keptLinks = (r: any) => JSON.parse(fs.readFileSync(r.file, 'utf8')).links;

test('a removed phone: every link it brought is a tombstone that never reaches the Host and gets no push; other links stay (#5750)', async (t) => {
  const r = await rig(t);
  const links = r.make();
  const root = enrollApp(links, HOST, PAIR, false, PHONE);
  enrollApp(links, SECOND, 'p_tombpair02', false, PHONE);
  enrollApp(links, 'h_tomb000000000003', 'p_tombpair03', false, OTHER);
  enrollApp(links, 'h_tomb000000000004', 'p_tombpair04', false);
  await until(() => links.status().links.every((l: any) => l.relay === 'open'), 'the links open');
  links.retireClient(PHONE);
  assert.deepEqual(
    keptLinks(r).map((e: any) => [e.hostId, e.retiredAt !== undefined]),
    [
      [HOST, true],
      [SECOND, true],
      ['h_tomb000000000003', false],
      ['h_tomb000000000004', false],
    ],
  );
  assert.deepEqual(
    links.pushTargets().map((p: any) => p.hostId),
    ['h_tomb000000000003'],
  );
  assert.deepEqual(r.told, [
    { kind: 'link.retired', outcome: 'kept', of: 'phone' },
    { kind: 'link.retired', outcome: 'kept', of: 'phone' },
  ]);
  links.retireClient(PHONE);
  links.retireClient('d'.repeat(64));
  assert.equal(r.told.length, 2, 'once, and a client with no link has nothing to retire');
  links.forget({ hostId: HOST });
  assert.deepEqual(r.told.at(-1), { kind: 'link.forgotten', outcome: 'forgotten', of: 'phone' });

  const fresh = await rig(t);
  const one = fresh.make();
  const mine = enrollApp(one, HOST, PAIR, false, PHONE);
  await until(() => one.status().links[0]?.relay === 'open', 'the link opens');
  one.retireClient(PHONE);
  assertRefused(await appAsks(fresh, mine, ASKS));
  assert.equal(fresh.reached(), 0);
  assert.equal(root.length, 32);
});

test('a removed phone’s link that cannot be written, or was never on disk, still refuses in this process', async (t) => {
  const r = await rig(t);
  const reports: string[] = [];
  const links = r.make({ report: (m: string) => void reports.push(m) });
  const root = enrollApp(links, HOST, PAIR, false, PHONE);
  await until(() => links.status().links[0]?.relay === 'open', 'the link opens');
  fs.writeFileSync(r.file, 'not json');
  links.retireClient(PHONE);
  assert.match(reports.join('\n'), /could not retire a removed phone's link: .*cannot be read/);
  assert.deepEqual(r.told, [{ kind: 'link.retired', outcome: 'unsaved', of: 'phone' }]);
  assert.equal(fs.readFileSync(r.file, 'utf8'), 'not json', 'nothing is written over a file that cannot be read');
  assertRefused(await appAsks(r, root, ASKS));
  links.retireClient(PHONE);
  assert.equal(r.told.length, 1);

  // the entry gone from disk under an open link (another process rewrote the file)
  const lone = await rig(t);
  const open = lone.make();
  enrollApp(open, HOST, PAIR, false, PHONE);
  fs.writeFileSync(lone.file, JSON.stringify({ version: 1, links: [] }));
  open.retireClient(PHONE);
  assert.equal(open.status().links[0].retired, true);
});

test('at start, a link naming a client that is gone is retired; one that cannot be judged is left; no link is made for a client that is gone', async (t) => {
  const r = await rig(t);
  const before = r.make();
  enrollApp(before, HOST, PAIR, false, PHONE);
  enrollApp(before, SECOND, 'p_tombpair02', false, OTHER);
  enrollApp(before, 'h_tomb000000000004', 'p_tombpair04', false);
  before.close();

  const reports: string[] = [];
  const unsure = r.make({
    report: (m: string) => void reports.push(m),
    clientKnown: () => {
      throw new Error('locked');
    },
  });
  unsure.start();
  assert.deepEqual(
    keptLinks(r).map((e: any) => e.retiredAt),
    [undefined, undefined, undefined],
  );
  assert.match(reports.join('\n'), /cannot be read: Error: locked/);
  unsure.close();

  const asked: string[] = [];
  const after = r.make({ clientKnown: (fingerprint: string) => (asked.push(fingerprint), fingerprint === OTHER) });
  after.start();
  assert.deepEqual(
    keptLinks(r).map((e: any) => e.retiredAt !== undefined),
    [true, false, false],
  );
  assert.deepEqual(asked.sort(), [PHONE, OTHER].sort(), 'only links that name a client are judged');
  assert.throws(() => enrollApp(after, 'h_tomb000000000005', 'p_tombpair05', false, PHONE), /not paired with this Host/);
  enrollApp(after, 'h_tomb000000000005', 'p_tombpair05', false, OTHER);
  assert.equal(keptLinks(r).length, 4);
});
