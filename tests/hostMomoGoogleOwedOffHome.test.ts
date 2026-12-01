// A Google revoke this Host still owes is the Host's own, not the home's (#5582): after MoMo moved away and the Host restarts, the
// service tries it from the Host's start, though no home runs here; the home's own start joins a settle already running.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import googleService from '../host/src/momoServices/google.mjs';
// @ts-ignore
import { createMomoHome } from '../host/src/momoHome.mjs';
// @ts-ignore
import { createFileSafeStorage } from '../host/src/secretStore.mjs';
import { signInToGoogle } from '../shared/momoGoogle/signIn.mjs';
import { fakeCatcher, homeWorld, sealer } from './support/momoGoogleHostKit.ts';

const hostOf = (w: { google: any }) => ({ call: (op: string, p: object = {}) => w.google[op]({ op, ...p }) });

test('a Host the home moved away from settles its owed revoke when it starts again', async (t) => {
  let up = false;
  const w = await homeWorld(t, { register: true, revoke: () => (up ? { body: {} } : { status: 503, body: { error: 'down' } }) });
  await w.google.configure({ desktopJson: w.json });
  await signInToGoogle({ host: hostOf(w), startCatcher: fakeCatcher(() => ({ code: 'c' })), sealer, purpose: 'read', client: 'desktop' });
  assert.equal((await w.google.disconnect()).owed, true);
  const owed = path.join(w.momoDir, 'google-revoke-owed.json');
  assert.equal(fs.existsSync(owed), true);
  // MoMo moves away: this Host is no home any more
  const rec = w.home.record();
  assert.ok(rec, 'the home has a record');
  await w.home.tombstone({ name: 'Elsewhere', homeId: 'home-bbbb-2222', leaseEpoch: rec.leaseEpoch + 1 });
  assert.equal(w.home.stamp(), null);

  // the Host restarts: a new home object over the same folders, never started, and the service module as the Host loads it
  const again = createMomoHome({
    hostId: 'home-aaaa-1111',
    dataDir: path.join(w.dir, 'data'),
    safeStorage: createFileSafeStorage(path.join(w.dir, 'config')),
    report: () => undefined,
  });
  assert.equal(again.stamp(), null, 'not the running home');
  up = true;
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  // Google's public revoke address goes to the fake; nothing else may be reached
  globalThis.fetch = (async (url: string, init: any) => {
    asked.push(String(url));
    if (String(url) !== 'https://oauth2.googleapis.com/revoke') throw new Error(`reached the network: ${url}`);
    return realFetch(`${w.fake.url}/revoke`, init);
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const reports: string[] = [];
  googleService({ home: again, report: (m: string) => reports.push(m) });
  const service = (again as any).service?.('google') ?? null;
  // the start's settle is under way; asking again joins it rather than revoking twice
  await Promise.all([service?.settleOwed(), service?.settleOwed()]);
  assert.deepEqual(asked, ['https://oauth2.googleapis.com/revoke'], 'one revoke, though asked three times');
  assert.equal(w.fake.requests.findLast((r) => r.path === '/revoke')?.form.get('token'), 'rt1');
  assert.deepEqual(reports, []);
  // settled: the next start has nothing to try
  await service.settleOwed();
  assert.equal(asked.length, 1);
});
