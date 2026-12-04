// The app's side of updating a Host with no ssh (electron/host/relayUpdate.cjs, hostUpdate.cjs): a whole update against a serving Host over its paired session, what a dropped relay, an older Host and a refusal read as, and the row's words.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
// @ts-ignore: plain ESM without declarations
import { createPaths } from '../host/src/paths.mjs';
import { main } from '../host/src/cli.mjs';
import { updatePaths } from '../host/src/update.mjs';
import { setSessionUpdate } from '../host/src/sessionUpdate.mjs';
import { coreBuildHere } from '../shared/host/coreBuild.mjs';
import { verifyManifest } from '../shared/host/updateSignature.mjs';
import { line } from './support/host-line.ts';
import { coreLoads } from './support/hostCoreFixture.ts';
import { keySafe } from './support/hostKeySafe.ts';
import { RELEASE } from './support/hostReleaseKit.ts';
import { carriedIn } from './support/hostCarried.ts';
import { useFakeClock } from './support/ports/clock.ts';
import { machineStatus } from '../src/lib/machineStatus.ts';
import { parseMachineList } from '../src/lib/hostMachines.ts';

const require = createRequire(import.meta.url);
const { updateOverSession, ALLOW_COMMAND, RECONNECTS, RETRY_MS } = require('../electron/host/relayUpdate.cjs');
const { createHostUpdater } = require('../electron/host/hostUpdate.cjs');
const { createUpdateStates, RESTART_UNCONFIRMED } = require('../electron/host/updateStates.cjs');
const { loadIdentity, pairWith, pinned } = require('../electron/host/pairingClient.cjs');
const { openSession } = require('../electron/host/hostSession.cjs');
const { bootScript } = require('../electron/host/bootScript.cjs');

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-relay-update-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const mk = (name: string) => fs.mkdtempSync(path.join(base, `${name}-`));
const carried = (version?: string) => carriedIn(mk('rel'), version);
const until = async (fn: () => any, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

test('a serving Host takes the app’s signed build over its paired session and restarts into it', async () => {
  const dir = mk('host');
  const paths = createPaths({ dataDir: dir, env: {} });
  const signals: any = new EventEmitter();
  const out: string[] = [];
  const io = { out: (l: string) => out.push(l), err: (l: string) => out.push(l), env: {} };
  // the Host's commit child, run in this process so the fixture's stand-in core is not loaded for real
  const restarts: string[][] = [];
  const spawnFn: any = (_exe: string, args: string[], options: any) => {
    if (!args.includes('update')) return restarts.push(args), { unref: () => undefined };
    const child: any = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => undefined;
    void main(args.slice(1), { env: options.env, coreLoads, out: () => undefined, err: (l: string) => child.stderr.emit('data', l) }).then(
      (code) => child.emit('close', code, null),
    );
    return child;
  };
  const running = main(['serve', '--data-dir', dir], {
    ...io,
    signals,
    spawnFn,
    updatePollMs: 20,
    release: { releaseKeys: [RELEASE.key], running: '0.1.0' },
  });
  await until(() => out.some((l) => l.startsWith('Pairing code: ')));
  const conn = line(paths.socketPath);
  const identity = loadIdentity(path.join(mk('app'), 'key.json'), keySafe);
  const paired = await pairWith(conn.request, identity, out.find((l) => l.startsWith('Pairing code: '))!.slice(14));
  conn.close();
  const session = () => openSession({ socketPath: paths.socketPath, identity: pinned(identity, paired.hostId, () => undefined) });
  const built = carried();
  const percents: number[] = [];
  const send = () =>
    updateOverSession({
      record: { id: 'relay:x', address: 'relay:x' },
      session,
      release: async () => built,
      sign: (facts: any) => identity.signManifest(facts),
      facts: { hostId: paired.hostId, validMs: 60_000 },
      check: () => undefined,
      progress: (p: number) => percents.push(p),
    });
  // off on the machine: the line to run there, and nothing sent
  await assert.rejects(send(), (e: any) => e.code === 'update_by_command' && e.command === ALLOW_COMMAND);
  setSessionUpdate(paths.configDir, true);
  assert.deepEqual(await send(), { version: '7.0.0', output: 'restarting' });
  assert.equal(percents[0], 0);
  assert.ok(percents.length > 2 && percents.at(-1) === 100, String(percents));
  assert.equal(await running, 0);
  assert.equal(restarts.length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(updatePaths(dir).active, 'utf8')), { version: '7.0.0', sha256: built.sha256 });
});

/** A Host answering from a script: `reply(method, params, nth)` may throw. */
function scripted(reply: (method: string, params: any, nth: number) => unknown = () => undefined, build = coreBuildHere()) {
  const calls: [string, any, any][] = [];
  const counts: Record<string, number> = {};
  let opened = 0;
  let closed = 0;
  const sizes: Record<string, number> = {};
  const session = async () => {
    opened++;
    return {
      close: () => void closed++,
      call: async (method: string, params: any, opts: any) => {
        calls.push([method, params, opts]);
        const nth = (counts[method] = (counts[method] ?? 0) + 1);
        const own = await reply(method, params, nth);
        if (own !== undefined) return own;
        if (method === 'host.hello') return { features: ['selfUpdate'] };
        if (method === 'host.updateInfo') return { allowed: true, release: true, build, floor: { seq: 9e15, sha256: 'a'.repeat(64) } };
        if (method === 'host.updateBegin') return { uploadId: 'u', offset: sizes.u ?? 0 };
        if (method === 'host.updateChunk') return { offset: (sizes.u = params.offset + Buffer.from(params.data, 'base64').length) };
        return { state: 'waiting' };
      },
    };
  };
  return { session, calls, counts, opened: () => opened, closed: () => closed };
}
const built = carried('7.1.0');
const run = (host: ReturnType<typeof scripted>, o: Record<string, unknown> = {}) =>
  updateOverSession({
    record: { id: 'relay:x', address: 'relay:x' },
    session: host.session,
    release: async () => built,
    sign: () => 'sig',
    facts: { hostId: 'ab'.repeat(16), validMs: 1000, change: { keyId: 'k', revoke: ['r'] } },
    check: () => undefined,
    ...o,
  });
/** Lets pauses between reconnects pass. */
async function drain(clock: ReturnType<typeof useFakeClock>, promise: Promise<unknown>) {
  let done = false;
  const settled = promise.finally(() => (done = true));
  settled.catch(() => undefined);
  while (!done) {
    await new Promise((r) => setImmediate(r));
    clock.advance(RETRY_MS);
  }
  return settled;
}

test('a commit answered with nothing still names the version sent', async () => {
  assert.deepEqual(await run(scripted((m) => (m === 'host.updateCommit' ? {} : undefined))), { version: '7.1.0', output: '' });
});

test('the manifest is for this Host, newer than its floor, names the sent archive and carries a key change', async () => {
  const host = scripted();
  assert.deepEqual(await run(host), { version: '7.1.0', output: 'waiting' });
  const manifest = JSON.parse(host.calls.find(([m]) => m === 'host.updateBegin')![1].manifest);
  assert.equal(manifest.url, 'archive.tgz');
  const sent = host.calls.find(([m]) => m === 'host.updateBegin')![1];
  assert.deepEqual([sent.release, sent.releaseSignature, manifest.sha256], [built.release, built.signature, built.sha256]);
  assert.equal(manifest.seq, 9e15 + 1);
  assert.equal(manifest.hostId, 'ab'.repeat(16));
  assert.deepEqual([manifest.keyId, manifest.revoke, manifest.signature], ['k', ['r'], 'sig']);
  assert.equal(verifyManifest(manifest, 'not a key'), false);
  assert.equal(host.closed(), host.opened());
  // a Host with no floor gets the clock's number
  const fresh = scripted((m) =>
    m === 'host.updateInfo' ? { allowed: true, release: true, build: coreBuildHere(), floor: null } : undefined,
  );
  await run(fresh);
  assert.ok(JSON.parse(fresh.calls.find(([m]) => m === 'host.updateBegin')![1].manifest).seq < 9e15);
});

test('an older Host, a machine with the switch off and a machine with no build say what to do, and nothing is sent', async () => {
  for (const hello of [{ features: ['relay'] }, {}]) {
    const old = scripted((m) => (m === 'host.hello' ? hello : undefined));
    await assert.rejects(run(old), (e: any) => e.code === 'update_by_command' && !e.command && /too old/.test(e.message));
    assert.deepEqual(
      old.calls.map(([m]) => m),
      ['host.hello'],
    );
    assert.equal(old.closed(), 1);
  }
  const off = scripted((m) => (m === 'host.updateInfo' ? { allowed: false } : undefined));
  await assert.rejects(run(off), (e: any) => e.command === ALLOW_COMMAND && /relay-update on$/.test(e.command));
  const odd = scripted(() => undefined, 'plan9-mips');
  await assert.rejects(run(odd), (e: any) => e.code === 'update_failed' && /no Host build.*plan9-mips/.test(e.message));
  assert.equal(odd.counts['host.updateBegin'], undefined);
  const keyless = scripted((m) => (m === 'host.updateInfo' ? { allowed: true, release: false, build: coreBuildHere() } : undefined));
  await assert.rejects(run(keyless), /no MoPilot release key/);
  await assert.rejects(
    run(scripted(), { release: async () => Promise.reject(new Error('MoPilot 7.1.0 has no published Host release yet.')) }),
    (e: any) => e.code === 'update_failed' && /no published Host release/.test(e.message),
  );
});

test('a dropped relay goes on from the byte the Host has, a few times only', async (t) => {
  const clock = useFakeClock(t, 1_700_000_000_000);
  const flaky = scripted((m, _p, nth) => {
    if (m === 'host.updateChunk' && nth === 2) throw new Error('The machine closed the connection.');
    if (m === 'host.updateBegin' && nth === 2) throw Object.assign(new Error('slow'), { code: 'host_unreachable' });
    return undefined;
  });
  await drain(clock, run(flaky));
  const offsets = flaky.calls.filter(([m]) => m === 'host.updateChunk').map(([, p]) => p.offset);
  assert.equal(offsets[2], offsets[1], 'the chunk that was lost is the one sent again');
  assert.equal(flaky.opened(), 3);
  assert.equal(flaky.closed(), 3);
  const gone = scripted((m) => {
    if (m === 'host.updateBegin') throw new Error('The machine closed the connection.');
    return undefined;
  });
  await assert.rejects(drain(clock, run(gone)), /closed the connection/);
  assert.equal(gone.counts['host.updateBegin'], RECONNECTS + 1);
});

test('the Host’s own refusal is the cause, with no second try', async () => {
  const refusing = scripted((m) => {
    if (m === 'host.updateBegin') throw Object.assign(new Error('The update manifest has expired.'), { code: 'update_refused' });
    return undefined;
  });
  await assert.rejects(run(refusing), (e: any) => e.code === 'update_refused' && /expired/.test(e.message));
  assert.equal(refusing.counts['host.updateBegin'], 1);
  const atCommit = scripted((m) => {
    if (m === 'host.updateCommit') throw Object.assign(new Error('does not match its checksum'), { code: 'update_refused' });
    return undefined;
  });
  await assert.rejects(run(atCommit), /checksum/);
});

test('a machine that keeps nothing is not sent to forever, and a lost answer to the commit is not called a failure to take it', async () => {
  for (const offset of [0, Number.MAX_SAFE_INTEGER, 'x']) {
    const stuck = scripted((m) => (m === 'host.updateChunk' ? { offset } : undefined));
    await assert.rejects(run(stuck), /not keeping the update/);
    assert.ok(stuck.counts['host.updateChunk'] <= RECONNECTS + 1);
  }
  const lost = scripted((m) => {
    if (m === 'host.updateCommit') throw new Error('The machine closed the connection.');
    return undefined;
  });
  await assert.rejects(run(lost), (e: any) => e.code === RESTART_UNCONFIRMED);
  assert.equal(lost.counts['host.updateCommit'], 1);
});

test('an update whose machine or key changed stops at the next step', async () => {
  const host = scripted();
  let left = 6;
  await assert.rejects(
    run(host, {
      check: () => {
        if (left-- <= 0) throw Object.assign(new Error('The machine or signing key changed.'), { code: 'update_invalidated' });
      },
    }),
    (e: any) => e.code === 'update_invalidated',
  );
  assert.equal(host.counts['host.updateCommit'], undefined);
  assert.equal(host.closed(), host.opened());
});

test('the updater sends a relay-only machine over its session when the flag is on, never on its own', async () => {
  const identity = loadIdentity(path.join(mk('id'), 'key.json'), keySafe);
  const record = { id: 'relay:h_1', address: 'relay:h_1' };
  const host = scripted();
  const ssh: string[] = [];
  const make = (overRelay?: () => boolean) =>
    createHostUpdater({
      channel: async (_d: string, command: string) => (ssh.push(command), { code: 0, stdout: '', stderr: '' }),
      registry: { list: () => [record], hostKey: () => 'ab'.repeat(16) },
      bundle: () => {
        throw new Error('the ssh build is not what a relay machine is sent');
      },
      release: async () => built,
      identity: () => identity,
      session: host.session,
      allowed: () => true,
      overRelay,
      isOlder: () => true,
      status: async () => ({ harnesses: [], build: 'old', appVersion: '0.1.0' }),
    });
  await assert.rejects(make().update(record.id), (e: any) => e.code === 'unsupported' && /no ssh/.test(e.message));
  await assert.rejects(make(() => false).update(record.id), /no ssh/);
  assert.equal(host.opened(), 0);
  assert.deepEqual(await make(() => true).update(record.id), { version: '7.1.0', output: 'waiting' });
  await make(() => true).update(record.id, { revoke: ['r'] });
  const changed = JSON.parse(host.calls.filter(([m]) => m === 'host.updateBegin').at(-1)![1].manifest);
  assert.deepEqual([changed.keyId, changed.revoke], [identity.keyId, ['r']]);
  await assert.rejects(
    make(() => true).update(record.id, undefined, { automaticEnabled: () => true }),
    (e: any) => e.code === 'update_deferred',
  );
  assert.deepEqual(ssh, []);
});

test('the row keeps the upload’s progress, and what the machine itself must do', async () => {
  const states = createUpdateStates({ appBuild: () => 'new', appVersion: () => '1.0.0' });
  const row = () => states.rowFor('m', 'old', true, '0.9.0');
  let changes = 0;
  let late!: (p: number) => void;
  await states.run(
    'm',
    async (_owns: unknown, progress: (p: number) => void) => {
      late = progress;
      assert.equal(row().updatePercent, undefined);
      progress(40);
      progress(40);
      assert.equal(row().updatePercent, 40);
    },
    () => changes++,
  );
  assert.equal(changes, 3);
  late(90);
  assert.equal(changes, 3);
  assert.equal(row().updatePercent, undefined);
  for (const command of ['run this', undefined]) {
    await assert.rejects(
      states.run(
        'm',
        async () => Promise.reject(Object.assign(new Error('Off there.'), { code: 'update_by_command', command })),
        () => undefined,
      ),
    );
    assert.equal(row().updateByCommand, true);
    assert.equal(row().updateCommand, command);
  }
});

const rowOf = (extra: Record<string, unknown>) =>
  parseMachineList({ machines: [{ id: 'relay:h_1', name: 'box', status: 'online', note: '', hostStale: true, ...extra }], resolved: true })!
    .machines[0];
const lineOf = (extra: Record<string, unknown>) => machineStatus(rowOf(extra), { now: 0, signin: null, installing: undefined });

test('the row’s words: how far, and the one fix for what the machine must do', () => {
  assert.equal(lineOf({ update: 'running' }).text, 'Updating Host…');
  assert.equal(lineOf({ update: 'running', updatePercent: 42 }).text, 'Updating Host… 42%');
  assert.equal(lineOf({ update: 'running', updatePercent: 400 }).text, 'Updating Host… 100%');
  const off = lineOf({ update: 'failed', updateError: 'Off there.', updateByCommand: true, updateCommand: 'x relay-update on' });
  assert.deepEqual(off.copy, { label: 'Copy command', text: 'x relay-update on' });
  assert.deepEqual([off.text, off.title, off.update?.label], ['Update failed', 'Off there.', 'Try again']);
  const old = lineOf({ update: 'failed', updateError: '', updateByCommand: true, updateCommand: '' });
  assert.deepEqual(old.reinstall, { label: 'Get the command', by: 'command' });
  assert.equal(old.copy, undefined);
  assert.equal(old.update, undefined);
});

test('Add by command turns the machine’s switch on only when the app’s flag is', () => {
  const o = { bundleUrl: 'https://r.example/b', bundles: {}, enrollment: { relayUrl: 'wss://r', hostId: 'h', secret: 's', pairId: 'p' } };
  assert.doesNotMatch(bootScript(o), /relay-update/);
  assert.match(bootScript({ ...o, relayUpdate: true }), /mopilot-host\.mjs" relay-update on /);
});

test('a Mac paired by code is never sent an update, and its row has no button', async () => {
  const record = { id: 'relay:h_2', address: 'relay:h_2', pairedBy: 'code' };
  const host = scripted();
  const updater = createHostUpdater({
    channel: async () => ({ code: 0, stdout: '', stderr: '' }),
    registry: { list: () => [record], hostKey: () => 'ab'.repeat(16) },
    bundle: () => built,
    identity: () => loadIdentity(path.join(mk('id3'), 'key.json'), keySafe),
    session: host.session,
    allowed: () => true,
    overRelay: () => true,
    release: async () => built,
  });
  await assert.rejects(updater.update(record.id), (e: any) => e.code === 'unsupported' && /only controls/.test(e.message));
  assert.equal(host.opened(), 0);
  assert.notEqual(lineOf({ pairedBy: 'code', hostStale: false }).text, 'Host is out of date');
  for (const extra of [{}, { update: 'failed', updateError: 'x' }]) {
    const said = lineOf({ pairedBy: 'code', ...extra });
    assert.deepEqual(
      [said.text, said.title, said.update, said.reinstall],
      ['Host is out of date', 'Update MoPilot on box.', undefined, undefined],
    );
  }
  assert.equal(
    machineStatus(rowOf({ pairedBy: 'code' }), { now: 0, signin: null, installing: undefined, cannotList: true }).update,
    undefined,
  );
});

test('a failed relay update stops being said once the machine runs this version, however it got there', async () => {
  const states = createUpdateStates({ appBuild: () => 'new', appVersion: () => '1.0.0' });
  const other = scripted((m) => {
    if (m === 'host.updateCommit') throw Object.assign(new Error('That upload is no longer there.'), { code: 'update_gone' });
    return undefined;
  });
  await assert.rejects(
    states.run(
      'm',
      () => run(other),
      () => undefined,
    ),
  );
  assert.equal(states.rowFor('m', 'old', true, '0.9.0').update, 'failed');
  assert.deepEqual(states.rowFor('m', 'new', true, '1.0.0'), {});
});
