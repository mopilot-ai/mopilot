// The Mac's MoMo grant carries the entitlement the account service signed for that Host (#5619, electron/momo/grantSender.cjs): fetched with the account session for the Host's own id, held per Host and account, refetched when the held one runs low, and a failed fetch (any non-2xx, no session, a body that is not a token) is never read as a token: the held one goes, or none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';
import { realMachines } from './support/momoRealMachines.ts';
import { RUNNING, STUDIO, MINI, hostSays, start, tmp } from './support/momoServiceKit.ts';
import { ENTITLEMENT_REFRESH_BELOW_MS } from '../shared/host/momoEntitlement.mjs';

const require = createRequire(import.meta.url);
const { createGrantSender, fetchEntitlement, ENTITLEMENT_PATH } = require('../electron/momo/grantSender.cjs');
const { getHomeApi, setHomeApi } = require('../electron/momo/homeSlot.cjs');

const HOUR = 3_600_000;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** An account service that issues `tok-<host>-<n>` for each call, or answers what `next` says. */
function issuer(now: () => number) {
  const calls: { path: string; init: any }[] = [];
  let next: (() => Response | null) | null = null;
  const api = async (path: string, init: any) => {
    calls.push({ path, init });
    if (next) return next();
    const { hostId } = JSON.parse(init.body);
    return json(200, { entitlement: `tok-${hostId}-${calls.length}`, expiresAt: now() + 12 * HOUR });
  };
  return { api, calls, answer: (f: (() => Response | null) | null) => void (next = f) };
}

test('the fetch posts the Host id to the issuer and takes only a real token; every refusal rejects with its status and word', async () => {
  const at = 1_000;
  const iss = issuer(() => at);
  assert.deepEqual(await fetchEntitlement(iss.api, STUDIO), { entitlement: `tok-${STUDIO}-1`, expiresAt: at + 12 * HOUR });
  assert.equal(iss.calls[0]!.path, ENTITLEMENT_PATH);
  assert.equal(iss.calls[0]!.init.method, 'POST');
  assert.deepEqual(JSON.parse(iss.calls[0]!.init.body), { hostId: STUDIO });
  for (const [status, word] of [
    [401, 'unauthorized'],
    [429, 'rate_limited'],
    [503, 'unavailable'],
    [503, 'signing_key_invalid'],
    [503, 'not_configured'],
  ] as const) {
    iss.answer(() => json(status, { error: word, entitlement: 'never-read', expiresAt: 9 }));
    await assert.rejects(
      fetchEntitlement(iss.api, STUDIO),
      (e: any) => e.code === 'entitlement_fetch_failed' && e.status === status && e.word === word,
    );
  }
  iss.answer(() => new Response('<html>bad gateway</html>', { status: 502 }));
  await assert.rejects(fetchEntitlement(iss.api, STUDIO), (e: any) => e.status === 502 && e.word === null && /HTTP 502\.$/.test(e.message));
  iss.answer(() => json(500, { error: 7 }));
  await assert.rejects(fetchEntitlement(iss.api, STUDIO), (e: any) => e.word === null);
  iss.answer(() => null);
  await assert.rejects(fetchEntitlement(iss.api, STUDIO), /not signed in/);
  for (const body of [{}, { entitlement: '', expiresAt: 1 }, { entitlement: 'x' }, { entitlement: 'x', expiresAt: 'soon' }, null]) {
    iss.answer(() => json(200, body));
    await assert.rejects(fetchEntitlement(iss.api, STUDIO), /did not send an entitlement/);
  }
});

test('the grant names the account and carries the token for that Host; it is held until it runs low, kept per account, and a failure sends the held one or none', async () => {
  let at = 1_000;
  const now = () => at;
  const iss = issuer(now);
  const send = createGrantSender({ api: iss.api, now });
  assert.deepEqual(await send(STUDIO, 'ann'), { account: 'ann', features: ['momo'], entitlement: `tok-${STUDIO}-1` });
  assert.deepEqual(
    await send(STUDIO, 'ann'),
    { account: 'ann', features: ['momo'], entitlement: `tok-${STUDIO}-1` },
    'held, not fetched again',
  );
  assert.equal((await send(MINI, 'ann')).entitlement, `tok-${MINI}-2`, 'each Host has its own');
  assert.equal((await send(STUDIO, 'bob')).entitlement, `tok-${STUDIO}-3`, 'another account never sends this one’s');
  assert.equal((await send(STUDIO, 'ann', { force: true })).entitlement, `tok-${STUDIO}-4`, 'Refresh access fetches again');
  // the issuer is down: the held token goes (the Host judges it), until a fresh one can be had
  iss.answer(() => json(503, { error: 'unavailable' }));
  at += 12 * HOUR - ENTITLEMENT_REFRESH_BELOW_MS + 1;
  assert.equal((await send(STUDIO, 'ann')).entitlement, `tok-${STUDIO}-4`);
  // none held and none to be had: the grant goes alone, and the Host says why
  assert.deepEqual(await send('home-cccc-3333', 'ann'), { account: 'ann', features: ['momo'] });
  iss.answer(null);
  assert.equal((await send(STUDIO, 'ann')).entitlement, `tok-${STUDIO}-7`);
  // a machine whose Host id the app does not know: the grant alone, nothing fetched
  const before = iss.calls.length;
  assert.deepEqual(await send(undefined, 'ann'), { account: 'ann', features: ['momo'] });
  assert.equal(iss.calls.length, before);
});

test('the home service sends each machine’s grant with the token made for its own Host id, for the signed-in account; with no session it sends the grant alone', async (t) => {
  setHomeApi(null);
  const told: { id: string; params: any }[] = [];
  const granted = new Set<string>();
  const r = realMachines(
    t,
    [
      { id: 'studio', name: 'Studio', hostId: STUDIO },
      { id: 'mini', name: 'Mac mini', hostId: MINI },
    ],
    async (id, method, p) => {
      if (method === 'host.momoGrant') {
        granted.add(id);
        told.push({ id, params: p });
        return { granted: true, expiresAt: Date.now() + 7 * 86_400_000 };
      }
      if (!granted.has(id)) throw Object.assign(new Error(`Unknown request: ${method}`), { code: 'unknown_request' });
      return hostSays(RUNNING)(id, method, p);
    },
  );
  await r.beat();
  const iss = issuer(Date.now);
  const stop = start({ machines: r.m, dir: tmp(t), api: iss.api });
  await waitFor(() => getHomeApi(), 'the home');
  await waitFor(() => granted.size === 2, 'the grants to be sent');
  const of = (id: string) => told.find((x) => x.id === id)!.params;
  assert.deepEqual(of('studio'), { account: 'ann', features: ['momo'], entitlement: of('studio').entitlement });
  assert.match(of('studio').entitlement, new RegExp(`^tok-${STUDIO}-`));
  assert.match(of('mini').entitlement, new RegExp(`^tok-${MINI}-`));
  stop();
  setHomeApi(null);
});

test('the app’s wiring fetches through the signed-in account’s call; with no account service there is no session', async () => {
  const { homeOptions } = require('../electron/momo/homeService.cjs');
  const d = (live?: object) => ({
    app: { getPath: () => '/nowhere' },
    shell: { openExternal: () => undefined },
    ...(live ? { live } : {}),
  });
  const seen: string[] = [];
  const answer = json(200, {});
  const withAccount = homeOptions({}, d({ mopilot: { api: async (p: string) => (seen.push(p), answer) } }), {
    hello: async () => undefined,
  });
  assert.equal(await withAccount.api(ENTITLEMENT_PATH, {}), answer);
  assert.deepEqual(seen, [ENTITLEMENT_PATH]);
  assert.equal(await homeOptions({}, d(), { hello: async () => undefined }).api(ENTITLEMENT_PATH, {}), null);
  assert.equal(await homeOptions({}, d({ mopilot: { api: async () => null } }), { hello: async () => undefined }).api('/x'), null);
});

test('a machine’s Host id: the registry’s key, else the list’s scope, else none (a machine gone from the list meanwhile)', () => {
  const { hostIdOf } = require('../electron/momo/homeService.cjs');
  assert.equal(hostIdOf({ repositoryScope: 'scope-1' }, { hostKey: 'key-1' }), 'key-1');
  assert.equal(hostIdOf({ repositoryScope: 'scope-1' }, undefined), 'scope-1');
  assert.equal(hostIdOf(undefined, undefined), undefined);
  assert.equal(hostIdOf({ repositoryScope: '' }, { hostKey: '' }), undefined);
});
