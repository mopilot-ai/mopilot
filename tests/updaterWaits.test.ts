// The Updater on a metered network or a low battery: the update is offered as waiting, "Download now" takes it, and it
// goes on by itself once that is over (electron/updates/updater.cjs, waits.cjs, refresh.cjs, staged.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';
import { make, checked, calls, responses, feedBody, deferred } from './support/updater/fixture.ts';

const require = createRequire(import.meta.url);
const { holdDownload } = require('../electron/updates/waits.cjs');
const { stageError } = require('../electron/updates/staged.cjs');
const downloads = () => calls.filter((c) => c[0] === 'download').length;
test('a waiting update downloads nothing until Download now, and a later check does not flash "checking"', async () => {
  const { u, seen } = make({ waits: async () => 'wifi' });
  await checked(u);
  assert.equal(u.state.status, 'waiting');
  assert.equal(u.state.waiting, 'wifi');
  assert.equal(u.state.available.version, '2.0.0');
  assert.equal(downloads(), 0);

  seen.length = 0;
  await checked(u);
  assert.deepEqual(
    seen.map((s) => s.status),
    ['waiting'],
  );

  await checked(u, { manual: true, now: true });
  assert.equal(downloads(), 1);
  assert.equal(u.state.waiting, undefined);
  u.dispose();
});

test('a waiting update goes on by itself once that is over, with automatic checks off too', async () => {
  let why: string | null = 'power';
  let asked = 0;
  const { u } = make({ waits: async () => (asked++, why), recheckMs: 2 });
  await u.check({ manual: true });
  assert.equal(u.state.status, 'waiting');
  await waitFor(() => asked > 3);
  assert.equal(downloads(), 0);
  why = null;
  await waitFor(() => downloads() === 1);
  u.dispose();
});

test('looking again stops with the app, and once nothing is waiting', async () => {
  for (const end of [(u: any) => u.dispose(), (u: any) => u.set({ status: 'idle' })]) {
    let asked = 0;
    const { u } = make({ waits: async () => (asked++, 'wifi'), recheckMs: 2 });
    await u.check();
    end(u);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(asked, 1);
    u.dispose();
  }
});

test('a rollback never waits, and a check that was overtaken offers nothing', async () => {
  const { u } = make({ waits: async () => 'wifi' });
  assert.equal(await holdDownload(u, u.context(), { name: '1.0.0', rollback: {} }, false), false);
  const slow = deferred<string>();
  u.o.waits = async () => 'wifi';
  await holdDownload(u, u.context(), { name: '2.0.0', notes: 'n' }, false);
  assert.equal(u.state.available.notes, 'n');
  await holdDownload(u, u.context(), { name: '2.0.0' }, false);
  assert.equal(u.state.available.notes, '');
  u.set({ status: 'idle', available: null });
  u.o.waits = () => slow.promise;
  const context = u.context();
  const held = holdDownload(u, context, { name: '2.0.0' }, false);
  u.generation++;
  slow.resolve('wifi');
  assert.equal(await held, true);
  assert.equal(u.state.status, 'idle');
});

test('a ready update stays on offer while a newer one would have to wait', async () => {
  let why: string | null = null;
  let newest = 'n';
  const { u } = make({ waits: async () => why });
  u.installer = { prepare: async () => ({ ready: () => true, cancel() {} }) };
  await checked(u);
  assert.equal(u.state.status, 'ready');
  const before = downloads();
  responses.fetchImpl = async () =>
    feedBody({
      schema: 1,
      releases: [
        {
          version: '3.0.0',
          platform: 'darwin',
          arch: process.arch,
          rolloutPct: 100,
          url: 'https://example.test/n.zip',
          notes: newest,
          pub_date: '2026-10-15T00:00:00Z',
        },
      ],
    });
  why = 'wifi';
  await checked(u);
  assert.equal(u.state.status, 'ready');
  assert.equal(u.state.available.version, '2.0.0');
  assert.equal(downloads(), before);

  // the channel changes while the machine is read: the newer one is not taken up
  const slow = deferred<null>();
  u.o.waits = () => slow.promise;
  const refresh = u.check();
  await new Promise((r) => setTimeout(r, 10));
  u.generation++;
  slow.resolve(null);
  await refresh;
  assert.equal(downloads(), before);

  u.o.waits = async () => null;
  await checked(u);
  assert.equal(downloads(), before + 1);
  u.dispose();
});

test('an update staged earlier says why it may still apply', () => {
  const artifact = { valid: false, channel: 'beta', rollbackRevoked: false };
  const at = (more: object) => ({ channel: 'stable', installer: null, stagedArtifact: { ...artifact, ...more } });
  assert.equal(stageError({ channel: 'stable', stagedArtifact: null }, 'x'), 'x');
  assert.equal(stageError(at({ valid: true, channel: 'stable' }), null), null);
  assert.match(stageError(at({}), null), /^An update from a previous channel .* restarting\.$/);
  assert.match(stageError(at({ channel: 'stable' }), 'x'), /^An update from an earlier check .* x$/);
  assert.match(stageError(at({ rollbackRevoked: true }), 'x'), /may still apply on restart.* x$/);
  assert.match(stageError({ ...at({ rollbackRevoked: true }), installer: {} }, null), /Retry the rollback download\.$/);
});

test('turning automatic updates off drops a download a scheduled check left waiting, not one the person asked for', async () => {
  for (const manual of [false, true]) {
    let why: string | null = 'wifi';
    const { u } = make({ waits: async () => why, recheckMs: 2 });
    u.configure({ auto: true });
    await u.check({ manual });
    assert.equal(u.state.status, 'waiting');
    u.configure({ auto: false });
    assert.equal(u.state.status, manual ? 'waiting' : 'idle');
    const before = downloads();
    why = null;
    if (manual) await waitFor(() => downloads() === before + 1);
    else await new Promise((r) => setTimeout(r, 20));
    assert.equal(downloads(), before + (manual ? 1 : 0));
    u.dispose();
  }
});

test('a scheduled check still reading when automatic updates are turned off leaves nothing waiting', async () => {
  const slow = deferred<string>();
  let reading = false;
  const { u } = make({ waits: () => ((reading = true), slow.promise) });
  const check = u.check();
  await waitFor(() => reading);
  u.auto = false;
  slow.resolve('wifi');
  await check;
  assert.equal(u.state.status, 'idle');
  u.dispose();
});

test('turning automatic updates off while the machine is read again downloads nothing', async () => {
  const slow = deferred<string | null>();
  let reads = 0;
  const { u } = make({ waits: async () => (++reads === 1 ? 'wifi' : slow.promise), recheckMs: 2 });
  u.configure({ auto: true });
  await u.check();
  await waitFor(() => reads === 2);
  const before = downloads();
  u.configure({ auto: false });
  slow.resolve(null);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(u.state.status, 'idle');
  assert.equal(downloads(), before);
  u.dispose();
});

test('one failed feed read when the wait ends keeps the download waiting; Download now says why', async () => {
  let why: string | null = 'wifi';
  const { u } = make({ waits: async () => why, recheckMs: 2 });
  await u.check({ manual: true });
  const fetch = responses.fetchImpl;
  let failed = 0;
  responses.fetchImpl = async () => {
    failed++;
    throw new Error('offline');
  };
  const before = downloads();
  why = null;
  await waitFor(() => failed > 0);
  assert.equal(u.state.status, 'waiting');
  responses.fetchImpl = fetch;
  await waitFor(() => downloads() === before + 1);
  u.dispose();

  const other = make({ waits: async () => 'wifi' });
  await other.u.check({ manual: true });
  responses.fetchImpl = async () => {
    throw new Error('offline');
  };
  await other.u.check({ manual: true, now: true });
  assert.equal(other.u.state.status, 'error');
  responses.fetchImpl = fetch;
  other.u.dispose();
});

test('a check made while automatic checks are off still offers its download as waiting', async () => {
  const { u } = make({ waits: async () => 'wifi' });
  u.auto = false;
  await u.check();
  assert.equal(u.state.status, 'waiting');
  u.dispose();
});
