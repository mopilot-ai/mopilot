// MoMo paused on a Host that does not take the account's access (#5619): the Host's `access` (its lapse code and words) becomes the home view's problem with its one fix (shared/momoAccess.mjs), the page says it in the Host's words with that fix, "Refresh access" sends the grant again with a fresh entitlement, "Check the clock" opens the clock settings, and a withdrawn invite offers nothing.
import './support/tz-la.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  act,
  createElement,
  createFixtureSeam,
  createRoot,
  flush,
  MomoHomePage,
  NOW,
  nav,
  resetMomoHomeStore,
  scenarioView,
  setMomoHomeSeam,
  window,
} from './support/momoHomeRig.ts';
import { world } from './support/momoHomeRealWorld.ts';
import { MOMO_ACCESS_CODES, momoAccessFix, momoAccessOf, momoAccessProblem } from '../shared/momoAccess.mjs';
import { homeView } from '../shared/momoHomeView.mjs';

test('a Host’s lapse is the view’s access problem with its fix; anything else is none', () => {
  assert.equal(MOMO_ACCESS_CODES.length, 10);
  assert.deepEqual(momoAccessOf({ code: 'entitlement_expired', message: 'MoMo access ran out.' }), {
    code: 'entitlement_expired',
    cause: 'MoMo access ran out.',
    fix: { id: 'refresh-access', label: 'Refresh access' },
  });
  assert.deepEqual(momoAccessOf({ code: 'entitlement_revoked', message: 'Withdrawn.' })?.fix, null);
  for (const v of [null, undefined, 'x', { code: 1, message: 'm' }, { code: 'clock_skew' }, { code: 'disk_full', message: 'm' }])
    assert.equal(momoAccessOf(v), null);
  assert.equal(momoAccessProblem('home_exists', 'x'), null);
  assert.deepEqual(momoAccessFix('clock_skew'), { id: 'check-clock', label: 'Check the clock' });
  assert.deepEqual(momoAccessFix('entitlement_unknown_key'), { id: 'update-app', label: 'Update MoPilot' });
  const machines: any[] = [];
  const view = (status: any) => homeView({ status, heardAt: 0, now: 0, machines });
  assert.deepEqual(view({ home: null, access: { code: 'clock_skew', message: 'Check the clock.' } }).access, {
    code: 'clock_skew',
    cause: 'Check the clock.',
    fix: { id: 'check-clock', label: 'Check the clock' },
  });
  assert.equal(view({ home: null, access: null }).access, null);
  assert.equal(view(null).access, null);
});

test('Refresh access sends the home’s Host the grant again and looks again; Check the clock is the app’s; with no home there is nothing to refresh', async (t) => {
  const w = await world(t);
  const none = await w.intent({ kind: 'fix', id: 'refresh-access' });
  assert.equal(none.ok, false);
  assert.match(none.cause, /can’t be reached right now/);
  await w.intent({ kind: 'choose-home', machineId: 'studio' });
  const before = w.granted.length;
  assert.equal((await w.intent({ kind: 'fix', id: 'refresh-access' })).ok, true);
  assert.ok(w.granted.length > before, 'the grant was sent again');
  assert.equal((await w.intent({ kind: 'fix', id: 'check-clock' })).ok, true);
  assert.deepEqual(w.acts.at(-1), { kind: 'check-clock', machineId: 'studio' });
});

test('a device that cannot act or grant says what to do instead', async (t) => {
  const w = await world(t, { noAct: true });
  await w.intent({ kind: 'choose-home', machineId: 'studio' });
  const clock = await w.intent({ kind: 'fix', id: 'check-clock' });
  assert.match(clock.cause, /date and time settings/);
  const lone = await world(t, { noGrant: true });
  await lone.intent({ kind: 'choose-home', machineId: 'studio' });
  assert.match((await lone.intent({ kind: 'fix', id: 'refresh-access' })).cause, /can’t refresh MoMo’s access/);
});

test('the Mac opens the Date & Time settings for Check the clock, and says so when it cannot open anything', async (t) => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const { getHomeApi, setHomeApi } = require('../electron/momo/homeSlot.cjs');
  const { realMachines } = await import('./support/momoRealMachines.ts');
  const { RUNNING, STUDIO, hostSays, start, tmp } = await import('./support/momoServiceKit.ts');
  const { waitFor } = await import('./support/waitFor.ts');
  for (const opens of [true, false]) {
    setHomeApi(null);
    const opened: string[] = [];
    const r = realMachines(t, [{ id: 'studio', name: 'Studio', hostId: STUDIO }], hostSays(RUNNING));
    await r.beat();
    const stop = start({ machines: r.m, dir: tmp(t), ...(opens ? { openExternal: (u: string) => void opened.push(u) } : {}) });
    await waitFor(async () => ((await getHomeApi()?.view()) as any)?.view?.home?.state === 'running', 'the home');
    const done: any = await getHomeApi().intent({ kind: 'fix', id: 'check-clock' });
    if (opens) {
      assert.equal(done.ok, true, JSON.stringify(done));
      assert.deepEqual(opened, ['x-apple.systempreferences:com.apple.Date-Time-Settings.extension']);
    } else assert.match(done.cause, /MoMo can’t do that from here/);
    stop();
    setHomeApi(null);
  }
});

async function page(access: unknown) {
  const v: any = scenarioView(null);
  v.home.access = access;
  const seam = createFixtureSeam(v, () => NOW);
  const acted: unknown[] = [];
  const base = seam.act.bind(seam);
  seam.act = async (a: unknown) => (acted.push(a), base(a as any));
  setMomoHomeSeam(seam);
  resetMomoHomeStore();
  const host = window.document.createElement('div');
  window.document.body.appendChild(host as any);
  const root = createRoot(host as any);
  await act(async () => root.render(createElement(MomoHomePage, { tab: 'chat', now: NOW })));
  await flush();
  const body = window.document.body as any;
  const button = (label: string) => [...body.querySelectorAll('button')].find((b: any) => b.textContent.trim() === label) as any;
  return {
    text: () => body.textContent as string,
    button,
    acted,
    click: async (label: string) => {
      await act(async () => button(label).click());
      await flush();
    },
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('the page says MoMo is paused in the Host’s words, with the fix there is', async () => {
  const refresh = await page({
    code: 'entitlement_expired',
    cause: 'MoMo access for this machine ran out.',
    fix: { id: 'refresh-access', label: 'Refresh access' },
  });
  assert.match(refresh.text(), /MoMo is paused on/);
  assert.match(refresh.text(), /MoMo access for this machine ran out\./);
  await refresh.click('Refresh access');
  assert.deepEqual(refresh.acted.at(-1), { type: 'fix.run', id: 'refresh-access' });
  await refresh.done();
  const update = await page({
    code: 'entitlement_missing',
    cause: 'Update MoPilot to use MoMo here.',
    fix: { id: 'update-app', label: 'Update MoPilot' },
  });
  nav.length = 0;
  await update.click('Update MoPilot');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(nav.at(-1), { name: 'settings', section: 'about' });
  await update.done();
  const revoked = await page({ code: 'entitlement_revoked', cause: 'MoMo access for this account was withdrawn.', fix: null });
  assert.match(revoked.text(), /was withdrawn/);
  assert.equal(revoked.button('Refresh access'), undefined);
  await revoked.done();
});

test('the view parser keeps a home’s access problem as said, a malformed one as none, and adds none for an older home that says nothing', async () => {
  const { parseView } = await import('../src/components/momo/home/parseView.ts');
  const base: any = scenarioView(null);
  const ok = { code: 'entitlement_expired', cause: 'Ran out.', fix: { id: 'refresh-access', label: 'Refresh access' } };
  assert.deepEqual(parseView({ ...base, home: { ...base.home, access: ok } })?.home.access, ok);
  assert.deepEqual(parseView({ ...base, home: { ...base.home, access: { code: 'x', cause: 'y', fix: 'nope' } } })?.home.access, {
    code: 'x',
    cause: 'y',
    fix: null,
  });
  for (const bad of [null, 'expired', { code: 1, cause: 'y' }, { code: 'x' }])
    assert.equal(parseView({ ...base, home: { ...base.home, access: bad } })?.home.access, null, JSON.stringify(bad));
  const { access: _none, ...older } = base.home;
  assert.equal('access' in (parseView({ ...base, home: older })?.home ?? {}), false);
});
