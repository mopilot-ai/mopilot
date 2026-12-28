// Startup wires the opted-in account's transport, confirmation and retirement to the phone service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { rig } from './support/alwaysOnRig.ts';
const require = createRequire(import.meta.url);
const { createConsent } = require('../electron/remote/consent.cjs');
const { openMobileRemote } = require('../electron/app/mobileRemote.cjs');

test('the production composition gates the shared service and retires its old pairing listener', async () => {
  let options: any;
  let callback: any;
  let unsubscribed = 0;
  let retired = 0;
  const received: any[] = [];
  const service: any = {
    transport: null,
    attach(channel: any) {
      this.transport = channel;
    },
    detach() {
      this.transport = null;
    },
  };
  const pairing = {
    onEvent(fn: any) {
      callback = fn;
      return () => {
        unsubscribed++;
      };
    },
  };
  const live: any = {
    mopilot: { creds: { user: { id: 'u' }, deviceId: 'd' } },
    chromePanel: { service },
    remoteSettings: {
      confirm: async () => 'allow',
      retire: () => {
        retired++;
      },
      event: (...args: any[]) => received.push(args),
    },
  };
  let prefs: any = {};
  live.remoteConsent = createConsent(
    live,
    () => ({ prefs }),
    () => ({}),
    () => 'x',
  );
  const remote = { pairing, sync: async () => {} };
  openMobileRemote({ userData: '/tmp', live, safeStorage: {}, fs: {} }, (o: any) => {
    options = o;
    return remote;
  });
  assert.equal(options.optedIn(), false);
  prefs = { mobileRemoteOwner: options.scope() };
  assert.equal(options.optedIn(), true);
  assert.equal(await options.confirm({}), 'allow');
  const channel = {};
  options.onChannel(channel);
  assert.equal(service.transport, channel);
  callback({ state: 'paired' });
  assert.deepEqual(received, [[pairing, { state: 'paired' }]]);
  options.onChannel(null);
  assert.equal(service.transport, null);
  assert.equal(unsubscribed, 1);
  assert.equal(retired, 1);
  live.remote.pairing = null;
  options.onChannel(channel);
  options.onChannel(null);
  delete live.remoteSettings;
  assert.equal(await options.confirm({}), null);
  delete live.chromePanel;
  options.onChannel(channel);
  live.mopilot.creds = null;
  assert.equal(options.optedIn(), false);
});

test('the always-on switches follow connections once they have started or stopped; a quit leaves the login item', () => {
  const r = rig();
  const { live } = r;
  Object.assign(live, { alwaysOn: r.alwaysOn, mopilot: { creds: null }, remoteConsent: { enabled: () => true } });
  const connections = Object.assign(live.remote, { pairing: null, sync: async () => {} });
  let options: any;
  openMobileRemote({ userData: r.userData, live, safeStorage: {}, fs: {} }, (o: any) => ((options = o), connections));
  const turn = (on: boolean) => {
    if (on) r.remote.start();
    else r.remote.stop();
    options.onChannel(live.remote.channel);
  };
  turn(true);
  assert.equal(r.changes.at(-1)?.remoteOn, true, 'a Settings page that is open shows its switches');
  turn(false);
  assert.equal(r.changes.at(-1).remoteOn, false, 'and puts them away');
  turn(true);
  r.alwaysOn.set({ keepRunning: true, loginItem: true });
  assert.equal(r.app.login.openAtLogin, true);
  turn(false);
  assert.equal(r.app.login.openAtLogin, false, 'with connections off there is nothing to start for');
  turn(true);
  assert.equal(r.app.login.openAtLogin, true);
  // as the app quits: always-on ends, then the connections stop
  r.alwaysOn.close();
  turn(false);
  assert.equal(r.app.login.openAtLogin, true, 'the next login still starts it');
});

test('the machine’s sleep and wake go on to the relay connection, with what macOS says of a dark wake', () => {
  const live: any = { mopilot: { creds: null }, remoteConsent: { enabled: () => false } };
  const seen: any[] = [];
  const isOnline = () => true;
  for (const power of [undefined, { powerMonitor: null, isOnline }])
    openMobileRemote(
      { userData: '/tmp', live, safeStorage: {}, fs: {}, power },
      (o: any) => (seen.push(o.power), { pairing: null, sync: async () => {} }),
    );
  assert.equal(seen[0], undefined);
  assert.equal(seen[1].isOnline, isOnline);
  assert.equal(typeof seen[1].dark, 'function');
});
