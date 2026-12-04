// Taking a Host update over a paired session (host/src/sessionUpdate.mjs, `host.update*`): off until the machine allows it, the signed manifest checked before a byte is kept, resumable chunks, and a commit that activates only what verifies.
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
import {
  createSessionUpdate,
  IDLE_UPLOAD_MS,
  REPLY_MS,
  runUpdateCli,
  sessionUpdateOn,
  setSessionUpdate,
} from '../host/src/sessionUpdate.mjs';
import { stageUpdate, updateKeysOf, updatePaths } from '../host/src/update.mjs';
import { createPairing } from '../host/src/pairing.mjs';
import loadHandlers from '../host/src/methods/selfUpdate.mjs';
import { offeredFeatures } from '../host/src/offeredFeatures.mjs';
import { refuseByKind } from '../host/src/controllerRefusals.mjs';
import { parseParams, FOLDER_PAIRED_ONLY, FEATURES } from '../shared/host/schema.mjs';
import { SELF_UPDATE_METHODS, UPDATE_CHUNK_BYTES } from '../shared/host/selfUpdate.mjs';
import { coreBuildHere } from '../shared/host/coreBuild.mjs';
import { releaseKeysInUse } from '../shared/host/releaseKeys.mjs';
import { pemPair, signedFacts, trustDataDir } from './support/hostUpdateKit.ts';
import { coreLoads, writeHostCore } from './support/hostCoreFixture.ts';
import { RELEASE, releaseOf } from './support/hostReleaseKit.ts';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-session-update-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const mk = (name: string) => fs.mkdtempSync(path.join(base, `${name}-`));
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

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

/** A machine that trusts the tests' app, and its upload store committing through the real verifier. */
function machine(o: { on?: boolean; commit?: (file: string) => Promise<{ code: number; error: string }> } = {}) {
  const dataDir = mk('data');
  const hostId = trustDataDir(dataDir);
  const paths = createPaths({ dataDir, env: {} });
  if (o.on !== false) setSessionUpdate(paths.configDir, true);
  let time = Date.now();
  const updater = { restarting: false, requested: 0, isIdle: () => false, request: () => void updater.requested++ };
  /** What waits for the answer to have arrived. */
  const answered: (() => void)[] = [];
  const commit =
    o.commit ??
    (async (file: string) => {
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
  const later = (fn: () => void) => void answered.push(fn);
  const store = createSessionUpdate({ paths, updater, commit, now: () => time, releaseKeys: [RELEASE.key], running: '0.1.0', later });
  const manifest = (r: ReturnType<typeof archive>, over: Record<string, unknown> = {}, sign: Parameters<typeof signedFacts>[1] = {}) =>
    JSON.stringify(signedFacts({ version: r.version, sha256: r.sha256, url: 'archive.tgz', ...over }, { hostId, now: time, ...sign }));
  /** Both signatures over the archive, as the app sends them. */
  const offer = (
    r: ReturnType<typeof archive>,
    o: { manifest?: string; size?: number; release?: Parameters<typeof releaseOf>[1] } = {},
  ) => {
    const size = o.size ?? r.bytes.length;
    const released = releaseOf({ ...r, size }, { now: time, ...o.release });
    return { manifest: o.manifest ?? manifest(r), release: released.release, releaseSignature: released.signature, size };
  };
  const send = async (r: ReturnType<typeof archive>, bytes = r.bytes) => {
    const { uploadId, offset } = store.begin(offer(r, { size: bytes.length }));
    store.chunk({ uploadId, offset, data: bytes.subarray(offset).toString('base64') });
    return uploadId;
  };
  const incoming = path.join(updatePaths(dataDir).root, 'incoming');
  return { dataDir, paths, store, updater, manifest, offer, send, incoming, hostId, answered, tick: (ms: number) => (time += ms), commit };
}
const refusal = (code: string, message?: RegExp) => (e: any) => e.code === code && (!message || message.test(e.message));

test('a machine takes nothing until it is allowed, and says so', async () => {
  const m = machine({ on: false });
  const r = archive();
  assert.equal(sessionUpdateOn(m.paths.configDir), false);
  assert.deepEqual(m.store.info(), { allowed: false, release: true, build: coreBuildHere(), floor: null });
  assert.throws(() => m.store.begin(m.offer(r, { size: 1 })), refusal('update_off', /relay-update on/));
  assert.throws(() => m.store.chunk({ uploadId: r.sha256, offset: 0, data: 'AA==' }), refusal('update_off'));
  await assert.rejects(m.store.commit({ uploadId: r.sha256 }), refusal('update_off'));
  assert.equal(fs.existsSync(m.incoming), false);
  setSessionUpdate(m.paths.configDir, true);
  assert.equal(m.store.info().allowed, true);
  setSessionUpdate(m.paths.configDir, false);
  assert.equal(m.store.info().allowed, false);
});

test('a manifest that is tampered with, expired, for another Host, from an unknown key, older or naming another source takes no byte', () => {
  const m = machine();
  const r = archive();
  const tampered = JSON.stringify({ ...JSON.parse(m.manifest(r)), version: '99.0.0' });
  const cases: [string, RegExp][] = [
    [tampered, /not signed by a key/],
    [m.manifest(r, {}, { notAfter: 1 }), /expired/],
    [m.manifest(r, {}, { hostId: 'cd'.repeat(16) }), /another Host/],
    [m.manifest(r, {}, { key: pemPair().priv }), /not signed by a key/],
    [m.manifest(r, { url: 'https://elsewhere.example/host.tgz' }), /archive sent with it/],
    [m.manifest(r, { url: '../../host.tgz' }), /archive sent with it/],
    ['not json', /cannot be read/],
    ['null', /cannot be read/],
  ];
  for (const [manifest, message] of cases)
    assert.throws(() => m.store.begin(m.offer(r, { manifest })), refusal('update_refused', message), manifest.slice(0, 60));
  fs.mkdirSync(updatePaths(m.dataDir).root, { recursive: true });
  fs.writeFileSync(updatePaths(m.dataDir).floor, JSON.stringify({ seq: Number.MAX_SAFE_INTEGER, sha256: 'a'.repeat(64) }));
  assert.throws(() => m.store.begin(m.offer(r)), refusal('update_refused', /older/));
  assert.equal(fs.existsSync(m.incoming), false);
});

test('a whole upload is verified, staged and asked to restart; the upload leaves nothing behind', async () => {
  const m = machine();
  const r = archive('9.1.0');
  const uploadId = await m.send(r);
  assert.equal(uploadId, r.sha256);
  assert.deepEqual(await m.store.commit({ uploadId }), { state: 'waiting', version: '9.1.0' });
  // the restart is asked for only after the answer has had its time: an idle Host would otherwise leave with it unsent
  assert.equal(m.updater.requested, 0);
  m.answered[0]();
  assert.equal(m.updater.requested, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(updatePaths(m.dataDir).next, 'utf8')), { version: '9.1.0', sha256: r.sha256 });
  assert.equal(fs.existsSync(m.incoming), false);
  assert.deepEqual(m.store.info().pendingUpdate, { version: '9.1.0', build: '' });
  assert.equal(m.store.info().floor!.sha256, r.sha256);
  await assert.rejects(m.store.commit({ uploadId }), refusal('update_gone'));
});

test('bytes that are not the signed archive are refused at commit, and nothing is activated', async () => {
  const m = machine();
  const r = archive();
  const bytes = Buffer.from(r.bytes);
  bytes[bytes.length - 1] ^= 1;
  const uploadId = await m.send(r, bytes);
  await assert.rejects(m.store.commit({ uploadId }), refusal('update_refused', /checksum/));
  assert.equal(fs.existsSync(updatePaths(m.dataDir).next), false);
  assert.equal(fs.existsSync(m.incoming), false);
  assert.equal(m.updater.requested, 0);
  // a commit that says nothing still reads as a refusal
  const quiet = machine({ commit: async () => ({ code: 3, error: '' }) });
  await assert.rejects(quiet.store.commit({ uploadId: await quiet.send(r) }), refusal('update_refused', /did not take/));
});

test('chunks go on from what the Host has, across a restart of it, and never past the size it was told', async () => {
  const m = machine();
  const r = archive();
  const size = r.bytes.length;
  const { uploadId, offset } = m.store.begin(m.offer(r));
  assert.equal(offset, 0);
  assert.deepEqual(m.store.chunk({ uploadId, offset: 0, data: r.bytes.subarray(0, 10).toString('base64') }), { offset: 10 });
  assert.deepEqual(m.store.chunk({ uploadId, offset: 0, data: r.bytes.subarray(0, 10).toString('base64') }), { offset: 10 });
  await assert.rejects(m.store.commit({ uploadId }), refusal('update_incomplete'));
  assert.throws(
    () => m.store.chunk({ uploadId, offset: 10, data: Buffer.alloc(size).toString('base64') }),
    refusal('update_refused', /larger/),
  );
  assert.throws(
    () => m.store.chunk({ uploadId, offset: 10, data: Buffer.alloc(UPDATE_CHUNK_BYTES + 3).toString('base64') }),
    refusal('update_refused'),
  );
  assert.throws(() => m.store.chunk({ uploadId: 'b'.repeat(64), offset: 0, data: 'AA==' }), refusal('update_gone'));
  // the Host restarted: the part is still there, and a newly signed manifest for the same archive goes on from it
  const again = createSessionUpdate({ paths: m.paths, updater: m.updater, commit: m.commit, releaseKeys: [RELEASE.key], running: '0.1.0' });
  assert.deepEqual(again.begin(m.offer(r)), { uploadId, offset: 10 });
  // a part longer than the archive now said is thrown away
  assert.deepEqual(again.begin(m.offer(r, { size: 4 })), { uploadId, offset: 0 });
});

test('another upload waits for one being sent, and takes over one left idle', async () => {
  const m = machine();
  const first = archive('1.0.0');
  const second = archive('2.0.0');
  m.store.begin(m.offer(first));
  assert.throws(() => m.store.begin(m.offer(second)), refusal('update_busy', /few minutes/));
  m.tick(IDLE_UPLOAD_MS);
  assert.equal(m.store.begin(m.offer(second)).offset, 0);
  assert.deepEqual(fs.readdirSync(m.incoming), [`${second.sha256}.part`]);
  assert.throws(() => m.store.chunk({ uploadId: first.sha256, offset: 0, data: 'AA==' }), refusal('update_gone'));
});

test('while an update is being checked, nothing else is taken; a restarting Host takes none', async () => {
  let release!: (v: { code: number; error: string }) => void;
  const m = machine({ commit: () => new Promise((resolve) => (release = resolve)) });
  const r = archive();
  const uploadId = await m.send(r);
  const committing = m.store.commit({ uploadId });
  assert.throws(() => m.store.begin(m.offer(r, { size: 1 })), refusal('update_busy', /already checking/));
  assert.throws(() => m.store.chunk({ uploadId, offset: 0, data: 'AA==' }), refusal('update_busy'));
  await assert.rejects(m.store.commit({ uploadId }), refusal('update_busy'));
  release({ code: 0, error: '' });
  await committing;
  m.updater.restarting = true;
  assert.throws(() => m.store.begin(m.offer(r, { size: 1 })), refusal('update_busy', /restarting/));
});

test('a disk that cannot keep the update is the cause the app is told', async (t) => {
  const m = machine();
  const r = archive();
  const { uploadId } = m.store.begin(m.offer(r));
  const full = t.mock.method(fs, 'appendFileSync', () => {
    throw Object.assign(new Error('full'), { code: 'ENOSPC' });
  });
  assert.throws(() => m.store.chunk({ uploadId, offset: 0, data: 'AA==' }), refusal('update_refused', /out of disk space/));
  full.mock.restore();
  m.store.chunk({ uploadId, offset: 0, data: r.bytes.toString('base64') });
  const rename = fs.renameSync;
  const denied = t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (String(from).includes('incoming')) throw new Error('nope');
    return rename(from, to);
  });
  await assert.rejects(m.store.commit({ uploadId }), refusal('update_refused', /write failed/));
  denied.mock.restore();
  const blocked = machine();
  fs.mkdirSync(updatePaths(blocked.dataDir).root, { recursive: true });
  fs.writeFileSync(blocked.incoming, 'a file where the folder goes');
  assert.throws(() => blocked.store.begin(blocked.offer(r, { size: 1 })), refusal('update_refused', /could not keep/));
});

test('the commit runs this Host’s own update command and takes its last line as the cause', async () => {
  const calls: any[] = [];
  const child = () => {
    const c: any = new EventEmitter();
    c.stderr = new EventEmitter();
    c.kill = (signal: string) => (calls.push(signal), c.emit('close', null, signal));
    return c;
  };
  const fake = (drive: (c: any) => void) =>
    ((exe: string, args: string[], options: any) => {
      calls.push([exe, args, options]);
      const c = child();
      queueMicrotask(() => drive(c));
      return c;
    }) as any;
  const o = { dataDir: '/data', manifest: '/data/m.json', env: { A: '1' } };
  assert.deepEqual(await runUpdateCli({ ...o, bin: '/bin/host', spawnFn: fake((c) => c.emit('close', 0, null)) }), { code: 0, error: '' });
  assert.deepEqual(calls[0][1], ['/bin/host', 'update', '--manifest', '/data/m.json', '--no-restart', '--data-dir', '/data']);
  assert.deepEqual(calls[0][2].env, { A: '1' });
  const said = fake((c) => (c.stderr.emit('data', 'noise\nThe update manifest has expired.\n'), c.emit('close', 1, null)));
  assert.deepEqual(await runUpdateCli({ ...o, spawnFn: said }), { code: 1, error: 'The update manifest has expired.' });
  const dead = fake((c) => c.emit('error', new Error('spawn failed')));
  assert.deepEqual(await runUpdateCli({ ...o, spawnFn: dead }), { code: 1, error: 'spawn failed' });
  assert.deepEqual(await runUpdateCli({ ...o, spawnFn: fake(() => undefined), timeoutMs: 5 }), {
    code: 1,
    error: 'Checking the update took too long.',
  });
  const silent: any = () => {
    const c: any = new EventEmitter();
    queueMicrotask(() => c.emit('close', 2, null));
    return c;
  };
  assert.deepEqual(await runUpdateCli({ ...o, spawnFn: silent }), { code: 2, error: '' });
  // the real executable: a manifest that is not signed for this Host is its refusal
  const dataDir = mk('real');
  trustDataDir(dataDir);
  const file = path.join(dataDir, 'm.json');
  fs.writeFileSync(file, '{}');
  const real = await runUpdateCli({ dataDir, manifest: file, env: { PATH: process.env.PATH } });
  assert.equal(real.code, 1);
  assert.match(real.error, /not signed by a key/);
});

test('relay-update switches the machine, and update --no-restart stages without asking the serving Host', async () => {
  const dataDir = mk('cli');
  const hostId = trustDataDir(dataDir);
  const paths = createPaths({ dataDir, env: {} });
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l), env: {}, coreLoads };
  assert.equal(await main(['relay-update', 'on', '--data-dir', dataDir], io), 0);
  assert.equal(sessionUpdateOn(paths.configDir), true);
  assert.equal(await main(['relay-update', 'off', '--data-dir', dataDir], io), 0);
  assert.equal(sessionUpdateOn(paths.configDir), false);
  assert.equal(await main(['relay-update', 'maybe', '--data-dir', dataDir], io), 1);
  assert.match(err.join('\n'), /relay-update <on\|off>/);
  const r = archive('4.0.0');
  const dir = mk('m');
  fs.writeFileSync(path.join(dir, 'archive.tgz'), r.bytes);
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify(signedFacts({ version: '4.0.0', sha256: r.sha256, url: 'archive.tgz' }, { hostId })),
  );
  out.length = 0;
  assert.equal(await main(['update', '--manifest', path.join(dir, 'manifest.json'), '--no-restart', '--data-dir', dataDir], io), 0);
  assert.deepEqual(out, ['Staged version 4.0.0.']);
});

test('the wire: parsed, offered only by a Host built for it, and for the owner’s computer alone', async () => {
  assert.ok(FEATURES.includes('selfUpdate'));
  for (const m of SELF_UPDATE_METHODS) assert.ok(FOLDER_PAIRED_ONLY.includes(m), m);
  assert.deepEqual(offeredFeatures(['selfUpdate'], {}), []);
  assert.deepEqual(offeredFeatures(['selfUpdate'], { selfUpdate: {} }), ['selfUpdate']);
  const id = 'a'.repeat(64);
  assert.deepEqual(parseParams('host.updateInfo', { extra: 1 }), {});
  const offered = { manifest: '{}', release: '{}', releaseSignature: 'c2ln', size: 5 };
  assert.deepEqual(parseParams('host.updateBegin', offered), offered);
  assert.deepEqual(parseParams('host.updateChunk', { uploadId: id, offset: 0, data: 'AA==' }), { uploadId: id, offset: 0, data: 'AA==' });
  assert.deepEqual(parseParams('host.updateCommit', { uploadId: id }), { uploadId: id });
  for (const [method, params] of [
    ['host.updateBegin', { ...offered, manifest: '' }],
    ['host.updateBegin', { ...offered, manifest: 'x'.repeat(65 * 1024) }],
    ['host.updateBegin', { ...offered, release: undefined }],
    ['host.updateBegin', { ...offered, releaseSignature: 'x'.repeat(300) }],
    ['host.updateBegin', { ...offered, size: 0 }],
    ['host.updateBegin', { ...offered, size: 300 * 1024 * 1024 }],
    ['host.updateBegin', { ...offered, manifest: 5 }],
    ['host.updateChunk', { uploadId: id, offset: -1, data: 'AA==' }],
    ['host.updateChunk', { uploadId: id, offset: 0, data: 'A' }],
    ['host.updateChunk', { uploadId: id, offset: 0, data: 'A!!=' }],
    ['host.updateChunk', { uploadId: id, offset: 0, data: 'A'.repeat(UPDATE_CHUNK_BYTES * 2) }],
    ['host.updateChunk', { uploadId: id, offset: 0, data: 7 }],
    ['host.updateCommit', { uploadId: '../x' }],
    ['host.updateCommit', {}],
  ] as const)
    assert.throws(() => parseParams(method, params), JSON.stringify(params).slice(0, 60));
  for (const m of SELF_UPDATE_METHODS) {
    for (const kind of ['phone', 'controller', 'home', 'unknown']) assert.throws(() => refuseByKind({ kind }, m), `${kind} ${m}`);
    for (const kind of ['desktop', 'cli']) refuseByKind({ kind }, m);
  }
  const m = machine();
  const handlers: Record<string, (p?: unknown) => unknown> = loadHandlers({ selfUpdate: m.store }).handlers;
  assert.equal((handlers['host.updateInfo']({}) as any).allowed, true);
  const r = archive();
  const begun = handlers['host.updateBegin'](m.offer(r)) as any;
  handlers['host.updateChunk']({ uploadId: begun.uploadId, offset: 0, data: r.bytes.toString('base64') });
  await handlers['host.updateCommit']({ uploadId: begun.uploadId });
  assert.throws(() => (loadHandlers({}).handlers['host.updateInfo'] as (p?: unknown) => unknown)({}), /cannot be updated/);
});

test('the paired app’s signature is not enough: the archive needs MoPilot’s release signature over the same bytes', async () => {
  const m = machine();
  const r = archive('3.0.0');
  const good = m.offer(r);
  const other = m.offer(archive('3.0.1'));
  const cases: [ReturnType<typeof m.offer>, RegExp][] = [
    [m.offer(r, { release: { key: pemPair().priv } }), /not signed by MoPilot/],
    [{ ...good, release: good.release.replace('3.0.0', '3.0.9') }, /not signed by MoPilot/],
    [{ ...good, releaseSignature: 'bm90IGl0' }, /not signed by MoPilot/],
    [m.offer(r, { release: { notAfter: 1 } }), /expired/],
    [m.offer(r, { release: { build: 'plan9-mips' } }), /no Host for/],
    [{ ...good, release: other.release, releaseSignature: other.releaseSignature }, /not the archive MoPilot released/],
    [{ ...good, size: good.size + 1 }, /not the archive MoPilot released/],
    [m.offer(r, { manifest: m.manifest(r, { version: '3.0.1' }) }), /not the archive MoPilot released/],
  ];
  for (const [offered, message] of cases) assert.throws(() => m.store.begin(offered), refusal('update_refused', message), String(message));
  assert.equal(fs.existsSync(m.incoming), false);
  // a Host built with no release key takes nothing, however it is signed
  const keyless = createSessionUpdate({ paths: m.paths, updater: m.updater, commit: m.commit, releaseKeys: [] });
  assert.equal(keyless.info().release, false);
  assert.throws(() => keyless.begin(m.offer(r)), refusal('update_refused', /no MoPilot release key/));
  assert.throws(
    () => createSessionUpdate({ paths: m.paths, updater: m.updater, commit: m.commit }).begin(m.offer(r)),
    refusal('update_refused'),
  );
  // taken once: an older release is refused from then on, even under a newer manifest of the paired app
  await m.store.commit({ uploadId: await m.send(r) });
  m.tick(1000);
  assert.throws(() => m.store.begin(m.offer(r, { release: { seq: 1 } })), refusal('update_refused', /older than/));
});

test('what stops being true while the archive arrives stops the commit', async () => {
  const m = machine();
  const r = archive('3.1.0');
  const uploadId = await m.send(r);
  m.tick(2 * 60 * 60 * 1000);
  await assert.rejects(m.store.commit({ uploadId }), refusal('update_refused', /expired/));
  assert.equal(fs.existsSync(updatePaths(m.dataDir).next), false);
  await assert.rejects(m.store.commit({ uploadId }), refusal('update_gone'));
  // a manifest signed anew goes on from what arrived, and commits
  assert.deepEqual(m.store.begin(m.offer(r)), { uploadId, offset: r.bytes.length });
  await m.store.commit({ uploadId });
  assert.equal(JSON.parse(fs.readFileSync(updatePaths(m.dataDir).next, 'utf8')).version, '3.1.0');
});

test('an idle Host says it restarts, and does so only once its answer has had time to arrive', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const m = machine();
  let requested = 0;
  const updater = { restarting: false, isIdle: () => true, request: () => requested++ };
  const store = createSessionUpdate({ paths: m.paths, updater, commit: m.commit, releaseKeys: [RELEASE.key], running: '0.1.0' });
  const r = archive('9.2.0');
  const { uploadId } = store.begin(m.offer(r));
  store.chunk({ uploadId, offset: 0, data: r.bytes.toString('base64') });
  assert.deepEqual(await store.commit({ uploadId }), { state: 'restarting', version: '9.2.0' });
  t.mock.timers.tick(REPLY_MS - 1);
  assert.equal(requested, 0);
  t.mock.timers.tick(1);
  assert.equal(requested, 1);
  // a commit that left nothing to name still answers
  const other = machine({ commit: async () => ({ code: 0, error: '' }) });
  const sent = await other.send(r);
  assert.deepEqual(await other.store.commit({ uploadId: sent }), { state: 'waiting' });
});

test('a kept release floor that names no place counts as none', async () => {
  const m = machine();
  fs.mkdirSync(updatePaths(m.dataDir).root, { recursive: true });
  fs.writeFileSync(path.join(updatePaths(m.dataDir).root, 'release-floor.json'), '{}');
  assert.equal(m.store.begin(m.offer(archive())).offset, 0);
});

test('a release older than the Host running here is refused even where no floor was ever kept', () => {
  const m = machine();
  const store = createSessionUpdate({ paths: m.paths, updater: m.updater, commit: m.commit, releaseKeys: [RELEASE.key], running: '4.0.0' });
  assert.throws(() => store.begin(m.offer(archive('3.9.9'))), refusal('update_refused', /older than the Host running here \(4\.0\.0\)/));
  assert.equal(store.begin(m.offer(archive('4.0.0'))).offset, 0);
});

test('a Host that records no version takes nothing, and the release it runs sets the floor however it was installed', () => {
  const m = machine();
  const o = { paths: m.paths, updater: m.updater, commit: m.commit, releaseKeys: [RELEASE.key] };
  assert.throws(
    () => createSessionUpdate({ ...o, running: '' }).begin(m.offer(archive())),
    refusal('update_refused', /does not record which MoPilot version/),
  );
  assert.equal(fs.existsSync(m.incoming), false);
  // started on release 500 (installed over ssh, by install.sh or Homebrew): nothing older is taken, whatever its version says
  const started = createSessionUpdate({ ...o, running: '1.0.0', runningSeq: 500 });
  assert.throws(() => started.begin(m.offer(archive(), { release: { seq: 499 } })), refusal('update_refused', /older than/));
  assert.equal(started.begin(m.offer(archive(), { release: { seq: 500 } })).offset, 0);
  // the floor outlives the Host that raised it, and an older build does not lower it
  const older = createSessionUpdate({ ...o, running: '1.0.0', runningSeq: 100 });
  assert.throws(() => older.begin(m.offer(archive(), { release: { seq: 499 } })), refusal('update_refused', /older than/));
});

test('a production Host ignores keys handed to it, and trusts no key marked for tests', () => {
  const m = machine();
  const o = { paths: m.paths, updater: m.updater, commit: m.commit, running: '1.0.0' };
  for (const releaseKeys of [[RELEASE.key], [RELEASE.pub]]) {
    const store = createSessionUpdate({ ...o, releaseKeys, production: true });
    assert.equal(store.info().release, false);
    assert.throws(() => store.begin(m.offer(archive())), refusal('update_refused', /no MoPilot release key/));
  }
  assert.deepEqual(releaseKeysInUse({ production: true, baked: ['a', { pem: 'b', test: true }, { pem: 'c' }], injected: ['x'] }), [
    'a',
    'c',
  ]);
  assert.deepEqual(releaseKeysInUse({ production: false, injected: ['x', { pem: 'y', test: true }] }), ['x', 'y']);
  assert.deepEqual(releaseKeysInUse({ production: false, baked: [{ pem: 'b', test: true }] }), ['b']);
  assert.deepEqual(releaseKeysInUse({ production: true }), []);
});
