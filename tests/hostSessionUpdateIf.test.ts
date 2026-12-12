// A conditional Host update over a paired session (feature `selfUpdateIf`, host/src/sessionUpdate.mjs and `update --expect-floor`): an offer that carries `expect` is taken only while the Host is still the one the app saw, at begin, at commit and under the trust lock, and takes nothing otherwise.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { createPaths } from '../host/src/paths.mjs';
import { main } from '../host/src/cli.mjs';
import { updateCommand } from '../host/src/updateCommands.mjs';
import { createSessionUpdate, runUpdateCli, setSessionUpdate } from '../host/src/sessionUpdate.mjs';
import { floorStill, stageUpdate, UPDATE_DEFERRED_EXIT, updateKeysOf, updatePaths } from '../host/src/update.mjs';
import { createPairing } from '../host/src/pairing.mjs';
import { offeredFeatures } from '../host/src/offeredFeatures.mjs';
import { parseParams, FEATURES } from '../shared/host/schema.mjs';
import { SELF_UPDATE_IF_FEATURE } from '../shared/host/selfUpdate.mjs';
import { signedFacts, trustDataDir } from './support/hostUpdateKit.ts';
import { coreLoads, writeHostCore } from './support/hostCoreFixture.ts';
import { RELEASE, releaseOf } from './support/hostReleaseKit.ts';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-session-update-if-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const mk = (name: string) => fs.mkdtempSync(path.join(base, `${name}-`));
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const refusal = (code: string, message?: RegExp) => (e: any) => e.code === code && (!message || message.test(e.message));
const SEEN = { seq: 0, build: 'build-a', appVersion: '0.1.0' };

/** A Host version archive, as the app would send it. */
function archive(version = '9.0.0') {
  const dir = mk('rel');
  fs.mkdirSync(path.join(dir, 'pkg/src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'pkg/src/cli.mjs'), `export const version = '${version}';\n`);
  writeHostCore(path.join(dir, 'pkg'));
  spawnSync('tar', ['-czf', path.join(dir, 'host.tgz'), '-C', path.join(dir, 'pkg'), '.']);
  const bytes = fs.readFileSync(path.join(dir, 'host.tgz'));
  return { version, bytes, sha256: sha(bytes) };
}

/** Another update taken on this Host: its floor at `seq`. @param {string} dataDir */
const tookAnother = (dataDir: string, seq: number) => {
  fs.mkdirSync(updatePaths(dataDir).root, { recursive: true });
  fs.writeFileSync(updatePaths(dataDir).floor, JSON.stringify({ seq, sha256: 'b'.repeat(64) }));
};

/** A Host that allows relay updates, running `build-a` of 0.1.0, whose commit stages through the real verifier and says which floor it was given. */
function machine(o: { commit?: (file: string, expectFloor?: number) => Promise<{ code: number; error: string }> } = {}) {
  const dataDir = mk('data');
  const hostId = trustDataDir(dataDir);
  const paths = createPaths({ dataDir, env: {} });
  setSessionUpdate(paths.configDir, true);
  const updater = { restarting: false, isIdle: () => false, request: () => undefined };
  const floors: (number | undefined)[] = [];
  const commit =
    o.commit ??
    (async (file: string, expectFloor?: number) => {
      floors.push(expectFloor);
      try {
        await stageUpdate({
          source: file,
          dataDir,
          keys: updateKeysOf(paths.configDir).entries(),
          hostId: createPairing({ configDir: paths.configDir }).hostId(),
          coreLoads,
        });
        return { code: 0, error: '' };
      } catch (e) {
        return { code: 1, error: (e as Error).message };
      }
    });
  const store = createSessionUpdate({
    paths,
    updater,
    commit,
    releaseKeys: [RELEASE.key],
    running: '0.1.0',
    runningBuild: 'build-a',
    later: () => undefined,
  });
  /** Both signatures over the archive, and what the app saw, as the app sends them. */
  const offer = (r: ReturnType<typeof archive>, expect?: typeof SEEN) => {
    const released = releaseOf({ ...r, size: r.bytes.length });
    const manifest = JSON.stringify(signedFacts({ version: r.version, sha256: r.sha256, url: 'archive.tgz' }, { hostId }));
    return {
      manifest,
      release: released.release,
      releaseSignature: released.signature,
      size: r.bytes.length,
      ...(expect && { expect }),
    };
  };
  const send = (r: ReturnType<typeof archive>, expect?: typeof SEEN) => {
    const { uploadId, offset } = store.begin(offer(r, expect));
    store.chunk({ uploadId, offset, data: r.bytes.subarray(offset).toString('base64') });
    return uploadId;
  };
  const incoming = path.join(updatePaths(dataDir).root, 'incoming');
  return { dataDir, paths, hostId, store, offer, send, floors, incoming };
}

test('the wire: `expect` is parsed whole or refused, and selfUpdateIf is offered only with selfUpdate', () => {
  assert.ok(FEATURES.includes(SELF_UPDATE_IF_FEATURE));
  assert.deepEqual(offeredFeatures(['selfUpdate', 'selfUpdateIf'], {}), []);
  assert.deepEqual(offeredFeatures(['selfUpdate', 'selfUpdateIf'], { selfUpdate: {} }), ['selfUpdate', 'selfUpdateIf']);
  const offered = { manifest: '{}', release: '{}', releaseSignature: 'c2ln', size: 5 };
  assert.deepEqual(parseParams('host.updateBegin', offered), offered);
  assert.deepEqual(parseParams('host.updateBegin', { ...offered, expect: { ...SEEN, extra: 1 } }), { ...offered, expect: SEEN });
  const none = { seq: 0, build: '', appVersion: '' };
  assert.deepEqual(parseParams('host.updateBegin', { ...offered, expect: none }), { ...offered, expect: none });
  for (const expect of [
    null,
    'x',
    { ...SEEN, seq: -1 },
    { ...SEEN, seq: 1.5 },
    { ...SEEN, seq: '1' },
    { ...SEEN, build: 7 },
    { ...SEEN, build: 'x'.repeat(129) },
    { ...SEEN, appVersion: undefined },
  ])
    assert.throws(() => parseParams('host.updateBegin', { ...offered, expect }), /expected Host/, JSON.stringify(expect));
});

test('an offer for the Host the app saw is taken, and its floor goes down to the commit', async () => {
  const m = machine();
  const r = archive('9.1.0');
  const uploadId = m.send(r, SEEN);
  assert.deepEqual(await m.store.commit({ uploadId }), { state: 'waiting', version: '9.1.0' });
  assert.deepEqual(m.floors, [0]);
  assert.equal(JSON.parse(fs.readFileSync(updatePaths(m.dataDir).next, 'utf8')).version, '9.1.0');
  // a press carries no `expect`, and its commit is unconditional as before
  const p = machine();
  await p.store.commit({ uploadId: p.send(archive('9.2.0')) });
  assert.deepEqual(p.floors, [undefined]);
});

test('an offer for a Host that changed takes no byte: another floor, a staged version, another build or version', () => {
  const cases: [string, (m: ReturnType<typeof machine>) => void, typeof SEEN][] = [
    ['floor', () => undefined, { ...SEEN, seq: 5 }],
    ['taken', (m) => tookAnother(m.dataDir, 5), SEEN],
    // update seqs are times: one taken meanwhile is newer than this manifest, and that is still a deferral, not a refusal
    ['newer', (m) => tookAnother(m.dataDir, Date.now() + 1e9), SEEN],
    ['staged', (m) => (tookAnother(m.dataDir, 0), fs.writeFileSync(updatePaths(m.dataDir).next, '{}')), SEEN],
    ['build', () => undefined, { ...SEEN, build: 'build-b' }],
    ['version', () => undefined, { ...SEEN, appVersion: '0.0.9' }],
  ];
  for (const [name, change, expect] of cases) {
    const m = machine();
    change(m);
    assert.throws(() => m.store.begin(m.offer(archive(), expect)), refusal('update_deferred', /changed since/), name);
    assert.equal(fs.existsSync(m.incoming), false, name);
  }
});

test('a Host that took another update while the archive arrived refuses the commit, keeps what arrived, and goes on from it for a new plan', async () => {
  const m = machine();
  const r = archive('9.3.0');
  const uploadId = m.send(r, SEEN);
  tookAnother(m.dataDir, 1);
  await assert.rejects(m.store.commit({ uploadId }), refusal('update_deferred'));
  assert.deepEqual(m.floors, []);
  assert.equal(fs.existsSync(updatePaths(m.dataDir).next), false);
  await assert.rejects(m.store.commit({ uploadId }), refusal('update_gone'));
  // planned again for the Host as it is now: nothing is sent again
  const again = { ...SEEN, seq: 1 };
  assert.deepEqual(m.store.begin(m.offer(r, again)), { uploadId, offset: r.bytes.length });
  await m.store.commit({ uploadId });
  assert.deepEqual(m.floors, [1]);
  // one taken meanwhile that is newer than this manifest defers the commit too
  const n = machine();
  const sent = n.send(archive('9.3.1'), SEEN);
  tookAnother(n.dataDir, Date.now() + 1e9);
  await assert.rejects(n.store.commit({ uploadId: sent }), refusal('update_deferred'));
  assert.deepEqual(n.floors, []);
});

test('the commit’s own deferral under the trust lock is a deferral only for a conditional offer', async () => {
  const deferring = async () => ({ code: UPDATE_DEFERRED_EXIT, error: 'This Host took another update first; nothing was taken.' });
  const m = machine({ commit: deferring });
  await assert.rejects(m.store.commit({ uploadId: m.send(archive(), SEEN) }), refusal('update_deferred', /took another update/));
  assert.equal(fs.existsSync(m.incoming), false);
  const silent = machine({ commit: async () => ({ code: UPDATE_DEFERRED_EXIT, error: '' }) });
  await assert.rejects(silent.store.commit({ uploadId: silent.send(archive(), SEEN) }), refusal('update_deferred', /took another update/));
  const pressed = machine({ commit: deferring });
  await assert.rejects(pressed.store.commit({ uploadId: pressed.send(archive()) }), refusal('update_refused'));
});

test('the commit runs `update --expect-floor` only for a conditional offer', async () => {
  const calls: string[][] = [];
  const spawnFn = ((_exe: string, args: string[]) => {
    calls.push(args);
    const c: any = new EventEmitter();
    c.stderr = new EventEmitter();
    queueMicrotask(() => c.emit('close', 0, null));
    return c;
  }) as any;
  const o = { dataDir: '/data', manifest: '/data/m.json', env: {}, bin: '/bin/host', spawnFn };
  await runUpdateCli({ ...o, expectFloor: 0 });
  await runUpdateCli(o);
  assert.deepEqual(calls, [
    ['/bin/host', 'update', '--manifest', '/data/m.json', '--no-restart', '--expect-floor', '0', '--data-dir', '/data'],
    ['/bin/host', 'update', '--manifest', '/data/m.json', '--no-restart', '--data-dir', '/data'],
  ]);
});

/** A data dir that trusts the tests' app, and a signed manifest with its archive beside it. */
function staged(version: string) {
  const dataDir = mk('cli');
  const hostId = trustDataDir(dataDir);
  const r = archive(version);
  const dir = mk('m');
  fs.writeFileSync(path.join(dir, 'archive.tgz'), r.bytes);
  const manifest = signedFacts({ version, sha256: r.sha256, url: 'archive.tgz' }, { hostId });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  return { dataDir, file: path.join(dir, 'manifest.json'), r, manifest };
}

test('update --expect-floor takes the version only while the floor is the one named and nothing is staged', async () => {
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l), env: {}, coreLoads };
  const run = (s: ReturnType<typeof staged>, floor: string) =>
    main(['update', '--manifest', s.file, '--no-restart', '--expect-floor', floor, '--data-dir', s.dataDir], io);
  const fresh = staged('5.0.0');
  assert.equal(await run(fresh, '0'), 0);
  assert.deepEqual(out, ['Staged version 5.0.0.']);
  // the version it staged is a staged one now: the same plan takes nothing more
  const after = staged('5.0.1');
  fs.cpSync(updatePaths(fresh.dataDir).root, updatePaths(after.dataDir).root, { recursive: true });
  assert.equal(await run(after, String(fresh.manifest.seq)), UPDATE_DEFERRED_EXIT);
  assert.match(err.at(-1)!, /took another update first/);
  assert.equal(await run(staged('5.0.2'), '7'), UPDATE_DEFERRED_EXIT);
  // a refusal of its own is not a deferral
  const broken = staged('5.0.3');
  fs.writeFileSync(broken.file, '{}');
  assert.equal(await run(broken, '0'), 1);
  for (const floor of ['', 'x', '-1', '1.5', '9'.repeat(16)]) assert.equal(await run(staged('5.0.4'), floor), 1, floor);
  assert.match(err.at(-1)!, /Usage: mopilot-host/);
  // any floor the wire carries is one the command reads
  assert.equal(await run(staged('5.0.6'), String(Number.MAX_SAFE_INTEGER)), UPDATE_DEFERRED_EXIT);
  const last = staged('5.0.5');
  err.length = 0;
  assert.equal(await main(['update', '--manifest', last.file, '--data-dir', last.dataDir, '--expect-floor'], io), 1);
  assert.match(err.join('\n'), /Usage: mopilot-host/);
  assert.equal(fs.existsSync(updatePaths(last.dataDir).next), false);
});

test('update --expect-floor takes nothing when another update is taken while it prepares, before or at the lock', async () => {
  const io = { out: () => undefined, err: (l: string) => void l };
  /** An https source whose archive download lets `meanwhile` happen first. */
  const fetched = (s: ReturnType<typeof staged>, meanwhile: () => void) =>
    (async (url: string) => {
      if (url.endsWith('manifest.json')) return new Response(fs.readFileSync(s.file));
      meanwhile();
      return new Response(s.r.bytes);
    }) as typeof fetch;
  const run = (s: ReturnType<typeof staged>, meanwhile: () => void) => {
    const resigned = signedFacts(
      { version: s.manifest.version, sha256: s.manifest.sha256, url: 'https://releases.test/archive.tgz' },
      { hostId: s.manifest.hostId, seq: s.manifest.seq },
    );
    fs.writeFileSync(s.file, JSON.stringify(resigned));
    return updateCommand({
      paths: createPaths({ dataDir: s.dataDir, env: {} }),
      manifest: 'https://releases.test/manifest.json',
      expectFloor: 0,
      noRestart: true,
      fetchFn: fetched(s, meanwhile),
      coreLoads,
      ...io,
    });
  };
  // a floor below the manifest's: the trust check still passes, the plan's does not
  const below = staged('6.0.0');
  assert.equal(await run(below, () => tookAnother(below.dataDir, 1)), UPDATE_DEFERRED_EXIT);
  assert.equal(fs.existsSync(updatePaths(below.dataDir).next), false);
  // a floor at or past the manifest's: the trust check refuses first, and it is still a deferral
  const past = staged('6.0.1');
  assert.equal(await run(past, () => tookAnother(past.dataDir, past.manifest.seq)), UPDATE_DEFERRED_EXIT);
  assert.equal(floorStill(past.dataDir, past.manifest.seq), true);
  // nothing taken meanwhile: it stages
  const calm = staged('6.0.2');
  assert.equal(await run(calm, () => undefined), 0);
  assert.equal(JSON.parse(fs.readFileSync(updatePaths(calm.dataDir).next, 'utf8')).version, '6.0.2');
});

test('update --expect-floor defers while another process writes the Host’s trust; a plain update still fails', async () => {
  const io = { out: () => undefined, err: () => undefined, env: {}, coreLoads };
  const s = staged('7.0.0');
  const configDir = createPaths({ dataDir: s.dataDir, env: {} }).configDir;
  // a live process that is not this one holds the trust lock
  fs.writeFileSync(path.join(fs.realpathSync(configDir), 'trust-write.lock'), `${process.ppid} other\n`);
  const run = (...extra: string[]) => main(['update', '--manifest', s.file, '--no-restart', ...extra, '--data-dir', s.dataDir], io);
  assert.equal(await run('--expect-floor', '0'), UPDATE_DEFERRED_EXIT);
  assert.equal(await run(), 1);
  assert.equal(fs.existsSync(updatePaths(s.dataDir).next), false);
});
