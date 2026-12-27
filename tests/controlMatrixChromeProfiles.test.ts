// The control matrix (docs/control-plane/matrix.md), stream Z: two Chrome profiles paired with one MoPilot do not push each other out. The extension's real client and sessions connect over real sockets to the real channel; Chrome is the chrome.* fake.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './support/chrome-relay-kit.ts';
import { extensionWorld, otherProfile } from './support/chrome-extension-kit.ts';
import {
  background,
  FakeWs,
  handshake,
  tick,
  ask,
  page,
  startOptions,
  VIEWS,
  SECRET,
  fakeTimers,
  webcrypto,
} from './support/extension-background/fixture.ts';

export const GUARDS = ['electron/capabilities/', 'electron/chrome-extension/'];

const stops: Array<() => void> = [];
after(() => {
  for (const s of stops) s();
});
const quiet = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));

test('CM-Z58: two profiles paired with one MoPilot do not push each other out: the replaced one waits for the user (kept through a worker restart), and Use this one takes the connection back', async () => {
  const a = await extensionWorld({ quick: true });
  stops.push(a.stop);
  const adopted: string[] = [];
  a.channel.on('peer', (peer: any) => adopted.push(peer.version));
  const b = await otherProfile(a);
  stops.push(b.stop);
  await b.client.connect();
  await until(() => a.client.status === 'replaced');
  await until(() => b.client.status === 'connected');
  await quiet();
  // before this guard each profile's retry replaced the other at once, for ever: a connection per few ms
  assert.deepEqual(adopted, ['0.3.1'], 'one replacement, and no more');
  assert.equal(a.sockets.length, 1, 'the replaced profile did not try again');
  assert.equal(a.kept.replaced, true, 'its wait is kept for the next run of the service worker');
  // the 30-second alarm, and a policy change, do not end the wait: they only ask (standby), and the profile in use keeps its connection
  await a.client.connect();
  await a.client.reset({ keepReplaced: true });
  await quiet();
  assert.equal(a.client.status, 'replaced');
  assert.equal(b.client.status, 'connected');
  assert.deepEqual(adopted, ['0.3.1'], 'asking replaced nothing');
  // a new run of the worker in that profile (storage.session kept) stays waiting; Chrome starting again (cleared) tries once
  const again = await otherProfile(a, { version: '0.3.0', kept: a.kept });
  stops.push(again.stop);
  await again.client.connect();
  await quiet();
  assert.equal(again.client.status, 'replaced');
  assert.deepEqual(adopted, ['0.3.1'], 'a restarted worker that waits only asks');
  const fresh = await otherProfile(a, { version: '0.3.2' });
  stops.push(fresh.stop);
  await fresh.client.connect();
  await until(() => b.client.status === 'replaced');
  await until(() => fresh.client.status === 'connected');
  await quiet();
  assert.deepEqual(adopted, ['0.3.1', '0.3.2']);
  assert.equal(fresh.sockets.length, 1);
  // the user picks the first profile: it connects, and the one that had the connection now waits
  await a.client.resume();
  await until(() => fresh.client.status === 'replaced');
  await until(() => a.client.status === 'connected');
  assert.equal(a.kept.replaced, false);
  await quiet();
  assert.deepEqual(adopted, ['0.3.1', '0.3.2', '0.3.0']);
  assert.equal(a.channel.peer.version, '0.3.0');
});

test('CM-Z58: a connection that drops for any other reason is still tried again, and a pairing change ends the wait', async () => {
  const a = await extensionWorld({ quick: true });
  stops.push(a.stop);
  const dropped = a.sockets[0];
  dropped.sock.destroy();
  await until(() => a.client.status === 'connected' && a.sockets.length === 2);
  assert.equal(a.kept.replaced, false);
  const b = await otherProfile(a);
  stops.push(b.stop);
  await b.client.connect();
  await until(() => a.client.status === 'replaced');
  // pairing again (a new code, or none) is the user's word as well
  await a.client.reset();
  await until(() => a.client.status === 'connected');
  assert.equal(a.kept.replaced, false);
});

test('CM-Z59: the worker says MoPilot is using another profile on the page and in the panel, with one button that connects again', async () => {
  const { chrome, bg, warn } = await background({ pairing: `mopilot-chrome:1:47615:${'S'.repeat(43)}` });
  try {
    const ws = FakeWs.all.at(-1)!;
    await handshake(ws, { secret: 'S'.repeat(43) });
    assert.equal(bg.client.status, 'connected');
    ws.onclose({ code: 4409 });
    await tick();
    assert.equal(bg.client.status, 'replaced');
    assert.deepEqual(await ask(chrome, { type: 'status' }), { status: 'replaced', port: 47615, asking: false });
    assert.equal(chrome.store.session.replaced, true);
    assert.equal(
      chrome.log.filter((c: any) => c[0] === 'action.setBadgeText').at(-1)[1].text,
      '',
      'nothing for this profile to fix: no badge',
    );
    // the reconnect alarm, Chrome starting and a retry timer connect nothing while it waits
    const before = FakeWs.all.length;
    // (it asks once, as a standby connection that takes the place of nothing; it never leaves the replaced state by itself)
    chrome.alarms.onAlarm.fire({ name: 'mopilot-reconnect' });
    await tick(2);
    assert.equal(FakeWs.all.length, before + 1);
    FakeWs.all.at(-1)!.onclose({ code: 4410 });
    await tick();
    assert.equal(bg.client.status, 'replaced');
    // the page and the panel say it, with one button each
    const { stateOf, STATES } = await import('../electron/chrome-extension/src/panelConnection.mjs');
    assert.equal(stateOf({ status: 'replaced' }), STATES.replaced);
    assert.deepEqual(
      [STATES.replaced.title, STATES.replaced.act, STATES.replaced.send],
      ['MoPilot is using another Chrome profile', 'Use this one', 'useThis'],
    );
    assert.equal(VIEWS.replaced.text, 'MoPilot is using another Chrome profile.');
    const p = page();
    p.chrome.reply = (m: any) => (m.type === 'useThis' ? { status: 'connecting', port: 47615 } : { status: 'replaced', port: 47615 });
    await startOptions(p.g).ready;
    assert.equal(p.els.line.textContent, 'MoPilot is using another Chrome profile.');
    assert.equal(p.els.use.hidden, false);
    assert.equal(p.els.connect.hidden, true);
    assert.equal(p.timers.timeouts.length, 0, 'the page does not poll a state only the user changes');
    await p.els.use.listeners.click();
    assert.deepEqual(p.chrome.log.at(-1), ['runtime.sendMessage', { type: 'useThis' }]);
    assert.equal(p.els.use.hidden, true);
    // the button: the background connects again, and forgets the wait
    assert.equal(((await ask(chrome, { type: 'useThis' })) as any).status, 'connecting');
    assert.equal(FakeWs.all.length, before + 2);
    assert.equal(chrome.store.session.replaced, undefined);
  } finally {
    warn.mock.restore();
    bg.client.dispose();
  }
});

test('CM-Z59: a worker started while the profile waits only asks, and a started Chrome with nothing kept connects once', async () => {
  const held = await background({
    pairing: `mopilot-chrome:1:47615:${'S'.repeat(43)}`,
    before: (c: any) => (c.store.session.replaced = true),
  });
  try {
    // it asks once whether anybody is connected (standby), and goes on waiting when MoPilot turns it away
    assert.equal(held.bg.client.status, 'replaced');
    assert.equal(FakeWs.all.length, 1);
    FakeWs.all[0].onclose({ code: 4410 });
    await tick();
    assert.equal(held.bg.client.status, 'replaced');
  } finally {
    held.warn.mock.restore();
    held.bg.client.dispose();
  }
  const fresh = await background({ pairing: `mopilot-chrome:1:47615:${'S'.repeat(43)}` });
  try {
    assert.equal(FakeWs.all.length, 1);
  } finally {
    fresh.warn.mock.restore();
    fresh.bg.client.dispose();
  }
});

test('a wait that cannot be read or kept is noted, never fatal: the client connects, and the wait lasts this run', async () => {
  const { Client } = await import('../electron/chrome-extension/src/client.mjs');
  const logged: string[] = [];
  const make = (replacement: any) => {
    FakeWs.all = [];
    return new Client({
      WebSocket: FakeWs,
      crypto: webcrypto,
      pairing: async () => ({ port: 47615, secret: SECRET }),
      sessions: { handle: async () => undefined, peerGone: () => undefined },
      version: '0.3.0',
      timers: fakeTimers() as any,
      log: (what: string) => logged.push(what),
      replacement,
    });
  };
  // reading fails: it is not known to be replaced, so it connects
  const unread = make({
    read: async () => {
      throw new Error('storage broke');
    },
    write: () => undefined,
  });
  await unread.connect();
  assert.equal(FakeWs.all.length, 1);
  assert.deepEqual(logged, ['read whether another profile replaced this connection']);
  // keeping it fails, by throwing or by rejecting: still replaced, for this run
  for (const write of [
    () => {
      throw new Error('storage broke');
    },
    () => Promise.reject(new Error('storage broke')),
  ]) {
    const c = make({ read: async () => false, write });
    await c.connect();
    await handshake(FakeWs.all.at(-1)!);
    FakeWs.all.at(-1)!.onclose({ code: 4409 });
    await tick();
    assert.equal(c.status, 'replaced');
    assert.equal(c.replaced, true);
  }
  assert.equal(logged.filter((w) => w === 'keep that another profile replaced this connection').length, 2);
  // a client disposed before its kept word was read does not start waiting
  const gone = make({ read: async () => true, write: () => undefined });
  gone.dispose();
  await tick();
  assert.notEqual(gone.status, 'replaced');
});

test('CM-Z59: a click on Use this one, or a new code, that comes before the kept wait is read is not lost: the read no longer counts, and the stale flag is cleared', async () => {
  const { Client } = await import('../electron/chrome-extension/src/client.mjs');
  for (const act of ['resume', 'reset', 'keepReplaced'] as const) {
    FakeWs.all = [];
    let release: (on: boolean) => void = () => undefined;
    const writes: boolean[] = [];
    const client = new Client({
      WebSocket: FakeWs,
      crypto: webcrypto,
      pairing: async () => ({ port: 47615, secret: SECRET }),
      sessions: { handle: async () => undefined, peerGone: () => undefined },
      version: '0.3.0',
      timers: fakeTimers() as any,
      replacement: { read: () => new Promise<boolean>((r) => (release = r)), write: (on: boolean) => void writes.push(on) },
    });
    // the worker woke for the click: nothing was read yet, so reset() has nothing to clear
    const done = act === 'resume' ? client.resume() : client.reset(act === 'keepReplaced' ? { keepReplaced: true } : {});
    await tick();
    release(true);
    await done;
    if (act === 'keepReplaced') {
      // a change of policy is not the user's word: the kept wait still holds
      assert.equal(client.status, 'replaced');
      assert.equal(FakeWs.all.length, 1, 'it only asked (standby)');
      assert.deepEqual(writes, []);
    } else {
      assert.equal(FakeWs.all.length, 1, `${act} connected`);
      assert.notEqual(client.status, 'replaced');
      assert.deepEqual(writes, [false], 'the stale kept wait was cleared');
    }
    client.dispose();
  }
  // a replacement that comes after the click is a new wait, and the late read does not clear it
  FakeWs.all = [];
  let release: (on: boolean) => void = () => undefined;
  const writes: boolean[] = [];
  const late = new Client({
    WebSocket: FakeWs,
    crypto: webcrypto,
    pairing: async () => ({ port: 47615, secret: SECRET }),
    sessions: { handle: async () => undefined, peerGone: () => undefined },
    version: '0.3.0',
    timers: fakeTimers() as any,
    replacement: { read: () => new Promise<boolean>((r) => (release = r)), write: (on: boolean) => void writes.push(on) },
  });
  const connecting = late.reset();
  await tick();
  late.replaced = true;
  release(true);
  await connecting;
  assert.equal(late.replaced, true);
  assert.deepEqual(writes, []);
  late.dispose();
});

test('CM-Z64: a profile that was replaced asks again by itself and connects once the profile that replaced it is gone; until one connects the advice is to open Chrome', async () => {
  const a = await extensionWorld({ quick: true, connectMs: 200 });
  stops.push(a.stop);
  const b = await otherProfile(a);
  stops.push(b.stop);
  await b.client.connect();
  await until(() => a.client.status === 'replaced' && b.client.status === 'connected');
  // asking while the other profile is connected takes nothing from it: it is turned away, and the wait goes on
  await a.client.connect();
  await quiet();
  assert.equal(a.client.status, 'replaced');
  assert.equal(b.client.status, 'connected');
  // the profile that replaced it goes away (Chrome quit, the extension off) and nobody connects, so the other profile's Chrome is not open either:
  // what helps is to open Chrome, not a button in a Chrome that is closed
  b.stop();
  await until(() => !a.channel.peer?.open);
  const failed = await a.channel.connect('c').then(
    () => null,
    (e: any) => e,
  );
  assert.equal(failed.code, 'not_connected');
  assert.match(failed.message, /did not connect within .* Make sure Chrome is open and the MoPilot extension is turned on/);
  assert.doesNotMatch(failed.message, /profile was using|Use this one/);
  assert.deepEqual(a.channel.status(), { paired: true, connected: false, version: null, asking: false, host: false });
  // the next time it asks, nobody is connected: it takes the connection and the wait is over, here and for the next worker run
  await a.client.connect();
  await until(() => a.client.status === 'connected');
  assert.equal(a.kept.replaced, false);
  assert.equal(a.channel.peer.version, '0.3.0');
  assert.equal(a.channel.status().connected, true);
});

test('CM-Z64: only the profile that waits asks, and only an app that offers it: the others auth as before', async () => {
  const { Client } = await import('../electron/chrome-extension/src/client.mjs');
  const make = (kept: { replaced: boolean }) => {
    FakeWs.all = [];
    return new Client({
      WebSocket: FakeWs,
      crypto: webcrypto,
      pairing: async () => ({ port: 47615, secret: SECRET }),
      sessions: { handle: async () => undefined, peerGone: () => undefined },
      version: '0.3.0',
      timers: fakeTimers() as any,
      replacement: { read: async () => kept.replaced, write: (on: boolean) => void (kept.replaced = on) },
    });
  };
  // a profile nobody replaced connects as always, and says nothing of standby
  const plain = make({ replaced: false });
  await plain.connect();
  await handshake(FakeWs.all[0], { standby: true });
  assert.equal(Object.hasOwn(FakeWs.all[0].sent[0], 'standby'), false);
  assert.equal(plain.status, 'connected');
  plain.dispose();
  // a waiting profile asks, and MoPilot's welcome ends the wait
  const kept = { replaced: true };
  const waiting = make(kept);
  await waiting.connect();
  assert.equal(waiting.status, 'replaced', 'asking is not connecting');
  await handshake(FakeWs.all[0], { standby: true });
  assert.equal(FakeWs.all[0].sent[0].standby, true);
  assert.equal(waiting.status, 'connected');
  assert.equal(kept.replaced, false);
  waiting.dispose();
  // an app that does not offer it would replace the connection in use: the profile closes without a word and goes on waiting
  const old = make({ replaced: true });
  await old.connect();
  const ws = FakeWs.all[0];
  await ws.from({ type: 'hello', protocol: 1, nonce: 'a'.repeat(32), capabilities: [] });
  assert.deepEqual(ws.sent, [], 'no auth was sent');
  assert.equal(ws.closed, 1);
  ws.onclose({ code: 1005 });
  await tick();
  assert.equal(old.status, 'replaced');
  old.dispose();
});
