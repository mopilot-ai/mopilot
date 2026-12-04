// Reset pairing approval and the tombstones it makes (#5752): `mopilot-host reset-approval` while the Host serves turns the controllers' open links into tombstones at once, and a reset that stops partway leaves every link as the person was told, from the app and from the command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { POLL_MS, retireTogether, watchEnrollments } from '../host/src/relayEnrollments.mjs';
// @ts-ignore: plain ESM without declarations
import { codePairFor } from '../host/src/codePairWiring.mjs';
// @ts-ignore
import { createPairing } from '../host/src/pairing.mjs';
// @ts-ignore
import { resetApprovalCommand } from '../host/src/pairingCommands.mjs';
import { ASKS, HOST, appAsks, assertRefused, enrollApp, rig, until } from './support/relayTombstoneRig.ts';

const SECOND = 'h_tomb000000000002';
const key = (n: number) => Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.alloc(32, n)]).toString('base64');

async function world(t: any) {
  const r = await rig(t);
  const configDir = path.join(r.dir, 'config');
  const pairing = createPairing({ configDir });
  const links = r.make();
  enrollApp(links, SECOND, 'p_tombpair02');
  // enrolled last, so the rig's latest relay socket is this link's: the app's side talks on it
  await until(() => r.relay.sockets.length === 1, 'the first link dials');
  const root = enrollApp(links);
  pairing.add(key(1), { name: 'A', kind: 'controller', link: HOST });
  pairing.add(key(2), { name: 'B', kind: 'controller', link: SECOND });
  links.start();
  await until(() => links.status().links.every((l: any) => l.relay === 'open'), 'the links open');
  const retired = () => JSON.parse(fs.readFileSync(r.file, 'utf8')).links.map((e: any) => e.retiredAt !== undefined);
  const out: string[] = [];
  const reset = () =>
    resetApprovalCommand({ argv: ['--yes'], configDir, out: (l: string) => out.push(l), err: (l: string) => out.push(l) });
  return { r, configDir, pairing, links, root, retired, out, reset };
}

test('reset-approval run while the Host serves: its open links are tombstones at once, with no restart, and it is on the record', async (t) => {
  const w = await world(t);
  assert.deepEqual(await appAsks(w.r, w.root, [{ id: 1, method: 'ping' }]), [{ id: 1, method: 'ping' }]);
  assert.equal(w.reset(), 0, w.out.join());
  await until(() => w.links.status().links.every((l: any) => l.retired), 'the running Host to take the reset up');
  const reached = w.r.reached();
  assertRefused(await appAsks(w.r, w.root, ASKS));
  assert.equal(w.r.reached(), reached, 'the Host socket is not reached again');
  assert.deepEqual(
    w.r.told.map((e: any) => `${e.kind}:${e.outcome}`),
    ['link.retired:kept', 'link.retired:kept'],
  );
  assert.doesNotMatch(w.out.join('\n'), /Restart the Host/);
});

test('a reset from the app that cannot remove the records leaves every link as it was; resetting again finishes it', async (t) => {
  const w = await world(t);
  let fails = true;
  const service: any = codePairFor({
    env: { MOPILOT_HOST_CODE_PAIR: '1' },
    paths: { configDir: w.configDir, dataDir: path.join(w.r.dir, 'data') },
    relayLinks: w.links,
    pairing: {
      ...w.pairing,
      believeControllers: () => undefined,
      dropControllers: () => {
        if (fails) throw new Error('disk full');
        return w.pairing.dropControllers();
      },
    },
    policy: { allowsClient: () => true },
    audit: { note: () => undefined },
    report: () => undefined,
    platform: 'darwin',
  });
  assert.throws(() => service.resetApproval(), { code: 'reset_incomplete' });
  assert.deepEqual(w.retired(), [false, false], 'no Mac is told it was removed by a reset that did not finish');
  assert.deepEqual(
    w.links.status().links.map((l: any) => !!l.retired),
    [false, false],
  );
  assert.deepEqual(w.r.told, []);
  assert.deepEqual(await appAsks(w.r, w.root, [{ id: 1, method: 'ping' }]), [{ id: 1, method: 'ping' }]);
  fails = false;
  assert.deepEqual(service.resetApproval(), { reset: true, controllers: 2 });
  assert.deepEqual(w.retired(), [true, true]);
  assertRefused(await appAsks(w.r, w.root, ASKS));
});

test('a serving Host does not act on a reset that has not finished, so one that fails tells no Mac; a Host started meanwhile refuses until it is put back', async (t) => {
  const w = await world(t);
  w.links.close();
  const heard: (() => void)[] = [];
  const watch = (_dir: string, changed: () => void) => (heard.push(changed), () => undefined);
  const serving = w.r.make({ watch });
  serving.start();
  await until(() => serving.status().links.every((l: any) => l.relay === 'open'), 'the links open');
  const told = w.r.told.length;
  const retiredOf = (links: any) => links.status().links.map((l: any) => !!l.retired);
  const started: { late?: any } = {};
  const commit = () => {
    // the command's write is on disk, and the serving Host hears of it, before the records are gone
    heard.at(-1)?.();
    assert.deepEqual(retiredOf(serving), [false, false]);
    const late = w.r.make({ watch });
    late.start();
    assert.deepEqual(retiredOf(late), [true, true], 'a Host that starts now refuses them');
    started.late = late;
    throw new Error('disk full');
  };
  const named = () => [HOST, SECOND];
  assert.throws(() => retireTogether(w.configDir, [HOST, SECOND], w.r.clock.now, commit, named), /disk full/);
  for (const changed of heard) changed();
  assert.deepEqual(retiredOf(serving), [false, false]);
  assert.deepEqual(retiredOf(started.late), [false, false], 'put back, they are served again');
  assert.equal(w.r.told.length, told);
  assert.deepEqual(w.retired(), [false, false]);
  retireTogether(w.configDir, [HOST, SECOND], w.r.clock.now, () => undefined, named);
  for (const changed of heard) changed();
  assert.deepEqual(retiredOf(serving), [true, true]);
});

test('a reset left pending by a command that died is finished by the next; records already gone leave tombstones; a settle that cannot be written is reported', async (t) => {
  const w = await world(t);
  const file = () => JSON.parse(fs.readFileSync(w.r.file, 'utf8')).links;
  const died = JSON.parse(fs.readFileSync(w.r.file, 'utf8'));
  fs.writeFileSync(w.r.file, JSON.stringify({ ...died, links: died.links.map((e: any) => ({ ...e, retiredAt: 5, pending: true })) }));
  assert.throws(
    () =>
      retireTogether(
        w.configDir,
        [HOST, SECOND],
        99,
        () => {
          throw new Error('after the records went');
        },
        () => [],
      ),
    /after the records went/,
  );
  assert.deepEqual(
    file().map((e: any) => [e.retiredAt, e.pending]),
    [
      [5, undefined],
      [5, undefined],
    ],
  );
  const x = await world(t);
  const reports: string[] = [];
  retireTogether(
    x.configDir,
    [HOST],
    7,
    () => fs.chmodSync(x.configDir, 0o500),
    () => [],
    (m) => reports.push(m),
  );
  fs.chmodSync(x.configDir, 0o700);
  assert.match(reports.join('\n'), /could not be settled/);
});

test('a watch that cannot be made, or is lost, is reported and the file is looked at on a timer instead', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-watch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const reports: string[] = [];
  let looked = 0;
  const none = {
    watch: () => {
      throw new Error('ENOSPC');
    },
  } as any;
  const stop = watchEnrollments(
    dir,
    () => looked++,
    (m) => reports.push(m),
    none,
  );
  t.mock.timers.tick(POLL_MS);
  assert.equal(looked, 1);
  stop();
  t.mock.timers.tick(POLL_MS);
  assert.equal(looked, 1);
  const watcher = Object.assign(new EventEmitter(), { close: () => undefined });
  let said: (event: string, name: string | null) => void = () => undefined;
  const lost = { watch: (_d: string, _o: object, fn: typeof said) => ((said = fn), watcher) } as any;
  const end = watchEnrollments(
    dir,
    () => looked++,
    (m) => reports.push(m),
    lost,
  );
  said('rename', 'relay.json');
  said('rename', null);
  said('rename', 'pairing.json');
  assert.equal(looked, 3);
  watcher.emit('error', new Error('gone'));
  t.mock.timers.tick(POLL_MS);
  assert.equal(looked, 4);
  end();
  assert.equal(reports.length, 2);
});

test('a link the file no longer names: a controller’s still open goes with the reset, the app’s own stays', async (t) => {
  const w = await world(t);
  const OWN = 'h_tomb000000000003';
  enrollApp(w.links, OWN, 'p_tombpair03', false);
  const file = JSON.parse(fs.readFileSync(w.r.file, 'utf8'));
  fs.writeFileSync(w.r.file, JSON.stringify({ ...file, links: file.links.filter((e: any) => e.hostId === HOST) }));
  assert.equal(
    w.links.retireTogether(
      [HOST, SECOND, OWN, 'h_tomb000000000009'],
      () => 'done',
      () => [],
    ),
    'done',
  );
  assert.deepEqual(
    w.links.status().links.map((l: any) => [l.hostId, !!l.retired]),
    [
      [HOST, true],
      [OWN, false],
    ],
  );
});

test('with no one to report to, a watch that cannot be made and a settle that cannot be written still do not throw', async (t) => {
  const w = await world(t);
  w.links.close();
  const none = {
    watch: () => {
      throw new Error('ENOSPC');
    },
  } as any;
  watchEnrollments(w.configDir, () => undefined, undefined, none)();
  assert.equal(
    retireTogether(
      w.configDir,
      [HOST],
      7,
      () => (fs.chmodSync(w.configDir, 0o500), 'removed'),
      () => [],
    ),
    'removed',
  );
  fs.chmodSync(w.configDir, 0o700);
});
