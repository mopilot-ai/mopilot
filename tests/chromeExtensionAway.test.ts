// An agent's step while MoPilot's extension is away (#6646: Chrome unloads a profile, its extensions with it, once its last window closes): when the page that wakes it opens, and in which Chrome profile; a site the user signs in to goes to the same one.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { until } from './support/chrome-relay-kit.ts';
import { extensionWorld, memoryPairing, otherProfile } from './support/chrome-extension-kit.ts';
import { useFakeProc } from './support/ports/proc.ts';

const require = createRequire(import.meta.url);
const appRelay = require('../electron/app/chromeRelay.cjs');
const { extensionIds } = require('../electron/capabilities/browser/chromeExtensionIds.cjs');

const stops: (() => void)[] = [];
after(() => stops.forEach((s) => s()));

/** The user's Chrome as the app wires it, soon tired of waiting; each page it opens goes to `opened`, with the profile named for it. */
function chrome({ opened, ...o }: { opened: [string, string][]; kind: string; profileDir: () => string; pairing?: unknown }) {
  const { relay, stop } = appRelay.setupChromeRelay({
    registry: { register: () => () => undefined },
    grants: {},
    token: () => null,
    images: { fromBuffer: (b: Buffer) => b },
    isFlagEnabled: () => false,
    open: async (url: string, at: { profileDir: string }) => void opened.push([url.split('#')[0], at.profileDir]),
    ...o,
  });
  stops.push(stop);
  relay.connectMs = 60;
  return relay;
}

test('the time the extension has been away counts: woken at once after the grace period, else when what is left of it is over', async (t) => {
  const GRACE = 60_000;
  const w = await extensionWorld({ graceMs: GRACE, connectMs: 10_000 });
  stops.push(w.stop);
  let now = 1_000;
  w.channel.now = () => now;
  await w.channel.connect('a');
  const timers = t.mock.method(globalThis, 'setTimeout');
  /** A step of the agent's, and whether it would open the page after `ms`. */
  const step = (ms: number) => {
    timers.mock.resetCalls();
    const done = w.channel.connect('a');
    return { done, waits: () => until(() => timers.mock.calls.some((call) => call.arguments[1] === ms)) };
  };
  /** Chrome unloads the profile: the extension goes, and nothing of it is left to come back by itself. */
  const unload = async (client: any) => {
    client.dispose();
    await until(() => !w.channel.peer);
  };
  /** Chrome loads the profile again: the extension starts and connects. */
  const load = async () => {
    const again = await otherProfile(w);
    stops.push(again.stop);
    await again.client.connect();
    return again.client;
  };

  // it has just gone: it has the whole time to be back by itself, and is, so no page opens
  await unload(w.client);
  const first = step(GRACE);
  await first.waits();
  let client = await load();
  await first.done;
  assert.deepEqual(w.opened, []);

  // gone for longer than that when the step comes: the page opens now
  await unload(client);
  now += GRACE;
  const second = step(0);
  await second.waits();
  await until(() => w.opened.length === 1);
  client = await load();
  await second.done;

  // it came back and went again: what is left of the time counts from the last time it went
  await unload(client);
  now += GRACE - 40;
  const third = step(40);
  await third.waits();
  await until(() => w.opened.length === 2);
  await load();
  await third.done;
});

test('the page opens in the profile that has the extension, not in the one used last without it', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-chrome-away-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file: string, json: unknown) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), JSON.stringify(json));
  };
  const [id] = extensionIds();
  write('Local State', {
    profile: { last_used: 'Profile 1', info_cache: { Default: { active_time: 1 }, 'Profile 1': { active_time: 2 } } },
  });
  write('Default/Secure Preferences', { extensions: { settings: { [id]: {} } } });
  write('Profile 1/Secure Preferences', { extensions: { settings: {} } });
  const before = process.env.MOPILOT_CHROME_RELAY_USER_DATA_DIR;
  process.env.MOPILOT_CHROME_RELAY_USER_DATA_DIR = root;
  t.after(() => {
    if (before === undefined) delete process.env.MOPILOT_CHROME_RELAY_USER_DATA_DIR;
    else process.env.MOPILOT_CHROME_RELAY_USER_DATA_DIR = before;
  });
  const opened: [string, string][] = [];
  let named = '';
  const pairing = memoryPairing();
  const relay = chrome({ kind: 'extension', pairing, profileDir: () => named, opened });
  // it never connected: the profile in use is where the user is to add it
  assert.equal(await relay.pair(), 'missing');
  assert.equal(opened.length, 0);
  pairing.markPaired();
  relay.graceMs = 0;
  // a chat's step wakes it there, and so does Pair in Settings
  await assert.rejects(relay.connect('c'), /did not connect within/);
  assert.equal(await relay.pair(), 'offered');
  const page = `chrome-extension://${id}/options.html`;
  assert.deepEqual(opened.splice(0), [
    [page, 'Default'],
    [page, 'Default'],
  ]);
  // a profile named in Settings is the user's word: the extension isn't there, so no page
  named = 'Profile 1';
  assert.equal(await relay.pair(), 'missing');
  assert.equal(opened.length, 0);

  // the Playwright Extension's own page goes where it always did: the profile named, else the one Chrome opens
  const playwright = chrome({ kind: 'relay', profileDir: () => named, opened });
  for (named of ['Profile 1', '']) {
    await assert.rejects(playwright.connect('c'));
    assert.deepEqual(
      opened.splice(0).map(([, profile]) => profile),
      [named],
    );
  }
});

test('a site the user signs in to for the agent opens where the extension is, else in the profile named in Settings', async (t) => {
  const started: string[][] = [];
  // never a real Chrome: what it would be started with
  useFakeProc(t, {
    spawn: (_chrome: string, args: string[]) => {
      started.push(args);
      const child = Object.assign(new EventEmitter(), { unref: () => undefined });
      setImmediate(() => child.emit('spawn'));
      return child;
    },
  });
  const handlers = new Map<string, (...args: any[]) => any>();
  const live: any = { browserPrefs: { channel: 'builtin', profileDir: 'Profile 3' } };
  require('../electron/app/ipc/browser.cjs').register(
    { handle: (channel: string, fn: any) => handlers.set(channel, fn), on: () => undefined },
    {
      live,
      chromeHandoff: (o: any) => async () => o,
      panelSessions: () => [],
      registerAnnotateCapture: () => undefined,
      app: { getPath: () => os.tmpdir() },
    },
  );
  const opensWith = async () => {
    const o = await handlers.get('browser:continueInChrome')!({ sender: {} }, { chatId: 'c', url: 'https://a.test/' });
    await o.openSite('https://a.test/', 'extension');
    return started.pop();
  };
  // MoPilot's extension serves Chrome: the profile it is in, '' where Chrome is to pick
  for (const [profileDir, args] of [
    ['Profile 1', ['--profile-directory=Profile 1', 'https://a.test/']],
    ['', ['https://a.test/']],
  ] as const) {
    live.chromeRelay = { inProfile: () => ({ profileDir }) };
    assert.deepEqual(await opensWith(), args);
  }
  // the Playwright Extension does, or nothing of MoPilot's
  for (live.chromeRelay of [{ inProfile: null }, null])
    assert.deepEqual(await opensWith(), ['--profile-directory=Profile 3', 'https://a.test/']);
});
