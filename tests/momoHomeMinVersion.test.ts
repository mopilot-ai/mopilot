// The oldest Host a client asks to hold MoMo's home is never newer than the app asking (#5626 follow-up): a checkout records its package version (older than any release), so its own Host must still pass; a release asks for HOME_MIN_HOST_VERSION.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { HOME_MIN_HOST_VERSION, homeMinFor } from '../shared/host/momoHomeClient.mjs';
import { createSteps } from '../shared/momoHomeAsk.mjs';
import { waitFor } from './support/waitFor.ts';
import { realMachines } from './support/momoRealMachines.ts';
import { STUDIO, hostSays, start, tmp } from './support/momoServiceKit.ts';

const require = createRequire(import.meta.url);
const { getHomeApi, setHomeApi } = require('../electron/momo/homeSlot.cjs');

test('the home minimum is the first release a home works on (the workspace folder #5836, the pinned key #5811, the Host’s own check #5626: all in 0.4.94)', () => {
  assert.equal(HOME_MIN_HOST_VERSION, '0.4.94');
});

test('a release asks for the home minimum; an app older than it asks for no more than its own version; an unreadable version asks for the minimum', () => {
  assert.equal(homeMinFor('9.0.0'), HOME_MIN_HOST_VERSION);
  assert.equal(homeMinFor(HOME_MIN_HOST_VERSION), HOME_MIN_HOST_VERSION);
  assert.equal(homeMinFor('0.3.0'), '0.3.0');
  for (const v of ['', 'dev', null, undefined, '1.2']) assert.equal(homeMinFor(v), HOME_MIN_HOST_VERSION, String(v));
});

test('the steps send the minimum they were given', async () => {
  const sent: any[] = [];
  const run = createSteps({
    call: async (_id: string, method: string, params: any) => (sent.push({ method, params }), { home: { leaseEpoch: 2, homeId: 'h' } }),
    told: new Set<string>(),
    report: () => undefined,
    minVersion: '0.3.0',
  });
  await run([{ call: 'host.momoHomeStart', host: 'mini', params: { name: 'Mac mini', floor: 1, climbTo: 1 } }]);
  assert.deepEqual(sent[0].params, { name: 'Mac mini', floor: 1, minVersion: '0.3.0' });
});

test('the Mac’s home asks a new home’s Host for at most this app’s own version', async (t) => {
  setHomeApi(null);
  const r = realMachines(t, [{ id: 'studio', name: 'Studio', hostId: STUDIO }], hostSays(null));
  await r.beat();
  const stop = start({ machines: r.m, dir: tmp(t), appVersion: () => '0.3.0' });
  await waitFor(() => getHomeApi(), 'the home');
  await getHomeApi().intent({ kind: 'choose-home', machineId: 'studio' });
  const asked = r.seen.find((s: any) => s.method === 'host.momoHomeStart');
  assert.equal(asked?.params.minVersion, '0.3.0');
  stop();
  setHomeApi(null);
  // the app's wiring reads it from Electron (in a checkout, the package version its Host archives record); with none, the minimum
  const { homeOptions } = require('../electron/momo/homeService.cjs');
  const d = (app: object) => ({ app: { getPath: () => '/nowhere', ...app }, shell: { openExternal: () => undefined } });
  assert.equal(homeOptions({}, d({ getVersion: () => '0.3.0' }), { hello: async () => undefined }).appVersion(), '0.3.0');
  assert.equal(homeOptions({}, d({}), { hello: async () => undefined }).appVersion(), '');
  const none = realMachines(t, [{ id: 'studio', name: 'Studio', hostId: STUDIO }], hostSays(null));
  await none.beat();
  const stop2 = start({ machines: none.m, dir: tmp(t) });
  await waitFor(() => getHomeApi(), 'the home');
  await getHomeApi().intent({ kind: 'choose-home', machineId: 'studio' });
  assert.equal(none.seen.find((s: any) => s.method === 'host.momoHomeStart')?.params.minVersion, HOME_MIN_HOST_VERSION);
  stop2();
  setHomeApi(null);
});
