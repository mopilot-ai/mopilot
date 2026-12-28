// The Chrome extension comes back to a MoPilot that runs, from the page MoPilot opens (#6653), and asks again after a Not now when the user presses Connect (#6657): main's real channel and the extension's real background on one loopback socket, the native host answering between them as main does.
import { after, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { webcrypto } from 'node:crypto';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tick, until } from './support/chrome-relay-kit.ts';
import { fakeChromeApi, loopbackWebSocket, memoryPairing } from './support/chrome-extension-kit.ts';
import { ask, client, fakeTimers, handshake, FakeWs, page, startOptions } from './support/extension-background/fixture.ts';

const require = createRequire(import.meta.url);
const { ChromeExtensionChannel } = require('../electron/capabilities/browser/chromeExtension.cjs');
const { firstPort } = require('../electron/capabilities/browser/chromePairing.cjs');
const { startBackground }: any = await import('../electron/chrome-extension/src/background.mjs');
const { ASK_AGAIN_MS, TRY_MS }: any = await import('../electron/chrome-extension/src/hostPairing.mjs');
const { pairingCode }: any = await import('../electron/chrome-extension/src/protocol.mjs');

const MINE = 'M'.repeat(43);
const CONNECT_MS = 10_000;
const stops: (() => void)[] = [];
after(() => stops.forEach((s) => s()));

/** A port nobody listens on. */
async function freePort() {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

/** MoPilot as it starts: it serves on the saved port, or another one while that is taken. `host`: this system has its native host. */
async function mopilot(saved: { secret: string; port: number; paired: boolean }, { host = true, silentMs = 60_000 } = {}) {
  const opened: string[] = [];
  const pairing = memoryPairing(saved);
  const channel = new ChromeExtensionChannel({
    pairing,
    openPage: async (url: string) => opened.push(url),
    hostRoute: () => host,
    graceMs: 5,
    connectMs: CONNECT_MS,
    silentMs,
  });
  stops.push(() => channel.stop());
  const port: number = await channel.start();
  return { channel, pairing, opened, port, host };
}
type MoPilot = Awaited<ReturnType<typeof mopilot>>;

/** The extension, awake since before MoPilot started: its next try by itself never comes, its timers stand still. */
async function extension(code: string, os = 'mac') {
  const chrome: any = fakeChromeApi();
  chrome.store.local.pairing = code;
  chrome.runtime.os = os;
  let app: MoPilot | null = null;
  const asked: any[] = [];
  chrome.runtime.sendNativeMessage = async (_name: string, m: any) => {
    asked.push(m);
    if (os !== 'mac') throw new Error('Specified native messaging host not found.');
    if (!app) return { type: 'none', reason: "MoPilot isn't running" };
    if (m.type === 'open') return { type: 'opened' };
    // as ChromeNativeHostServer hands it on (tests/chromeNativeHost.test.ts)
    const got = app.channel.hostClaim({ auto: m.auto === true, port: m.port, by: m.by });
    return typeof got === 'string' ? { type: 'claim', code: got } : { type: 'none', ...(got ?? {}) };
  };
  const timers = fakeTimers();
  const warn = mock.method(console, 'warn', () => undefined);
  stops.push(() => warn.mock.restore());
  const { LoopbackWebSocket, opened: sockets } = loopbackWebSocket();
  const bg = startBackground({ chrome, WebSocket: LoopbackWebSocket, crypto: webcrypto, ...timers });
  stops.push(() => bg.client.dispose());
  await bg.ready;
  await until(() => bg.client.status !== 'connecting' || sockets.length > 0);
  return {
    chrome,
    asked,
    sockets,
    status: () => bg.client.status,
    /** MoPilot runs from now on: the native host reaches it */
    meets: (a: MoPilot) => (app = a),
    /** The page MoPilot opened, in the extension: it talks to this background. */
    opens: async (url: string) => {
      const p = page(url.slice(url.indexOf('#')));
      (p.g.document as any).addEventListener = () => undefined;
      p.chrome.reply = (m: any) => ask(chrome, m);
      const { ready, refresh } = startOptions(p.g);
      return { ...p, ready, refresh, line: () => p.els.line?.textContent };
    },
    /** Its timers of `ms` come (a retry of the connection may wait as long as what a test means). */
    fire: async (ms: number) => {
      await until(() => timers.timeouts.some((t) => t.ms === ms));
      // what set it is over by the time a real one comes
      await new Promise((r) => setImmediate(r));
      const due = timers.timeouts.filter((t) => t.ms === ms);
      for (const t of due) timers.timeouts.splice(timers.timeouts.indexOf(t), 1);
      for (const t of due) t.f();
    },
  };
}

/** What the agent is told of its step in the end. */
const told = (step: Promise<unknown>) =>
  step.then(
    () => 'connected',
    (e: any) => `${e.code}: ${e.message}`,
  );

/** The user clicks Allow once MoPilot asks, and the extension asks the host again two seconds later. */
async function allow(ext: Awaited<ReturnType<typeof extension>>, app: MoPilot, asks: () => unknown = () => undefined) {
  await asks();
  await until(() => app.channel.offers.asking);
  assert.equal(app.channel.answerAsk(true), true);
  await ext.fire(ASK_AGAIN_MS);
}

for (const host of [true, false])
  test(`MoPilot was closed for a while: the page it opens connects at once, ${host ? 'through no question' : 'also where there is no native host'}`, async () => {
    const port = await freePort();
    const ext = await extension(pairingCode(port, MINE), host ? 'mac' : 'win');
    await until(() => ext.status() === 'offline');
    const app = await mopilot({ secret: MINE, port, paired: true }, { host });
    ext.meets(app);
    const step = app.channel.connect('a');
    await until(() => app.opened.length === 1);
    assert.match(app.opened[0], host ? /#pair=host&wake=1$/ : /#pair=mopilot-claim.*&wake=1$/);
    const p = await ext.opens(app.opened[0]);
    await step;
    await p.ready;
    assert.equal(ext.status(), 'connected');
    assert.equal(p.line(), 'Connected to MoPilot');
    assert.equal(app.channel.offers.asking, false, 'nothing to allow: it is the Chrome the user allowed before');
  });

test('MoPilot had to take another port: the page asks its host for a new code, the user allows it once, and the step goes on', async () => {
  const was = await freePort();
  const ext = await extension(pairingCode(was, MINE));
  await until(() => ext.status() === 'offline');
  const app = await mopilot({ secret: 'N'.repeat(43), port: await freePort(), paired: false });
  ext.meets(app);
  const step = app.channel.connect('a');
  await until(() => app.opened.length === 1);
  const p = await ext.opens(app.opened[0]);
  await p.ready;
  assert.equal(p.line(), 'Allow it in MoPilot to finish connecting.');
  await allow(ext, app);
  await step;
  assert.equal(ext.status(), 'connected');
  assert.equal(ext.chrome.store.local.pairing, pairingCode(app.port, 'N'.repeat(43)));
});

test('another program holds the old port and never answers: the page waits three seconds for it, then asks', async () => {
  const held: net.Socket[] = [];
  const other = net.createServer((s) => void held.push(s));
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
  stops.push(() => (held.forEach((s) => s.destroy()), void other.close()));
  const ext = await extension(pairingCode((other.address() as AddressInfo).port, MINE));
  assert.equal(ext.status(), 'connecting');
  const app = await mopilot({ secret: 'N'.repeat(43), port: await freePort(), paired: false });
  ext.meets(app);
  const step = app.channel.connect('a');
  await until(() => app.opened.length === 1);
  const p = await ext.opens(app.opened[0]);
  await ext.fire(TRY_MS);
  await p.ready;
  await allow(ext, app);
  await step;
  assert.equal(ext.status(), 'connected');
});

test('MoPilot has another secret by now (its data was reset): its refusal is no absence, and the extension asks by itself', async () => {
  const port = await freePort();
  const ext = await extension(pairingCode(port, MINE));
  await until(() => ext.status() === 'offline');
  const app = await mopilot({ secret: 'N'.repeat(43), port, paired: false });
  ext.meets(app);
  // half a minute later at most, with no page and no step: the reconnect alarm
  ext.chrome.alarms.onAlarm.fire({ name: 'mopilot-reconnect' });
  await until(() => ext.status() === 'unauthorized');
  await allow(ext, app);
  await until(() => ext.status() === 'connected');
  assert.deepEqual(app.opened, []);
});

test('MoPilot has just started and does not answer on its port yet: with the right code nobody is asked', async () => {
  const port = await freePort();
  const app = await mopilot({ secret: MINE, port: await freePort(), paired: true });
  // the port it will serve on is the one the extension knows
  app.pairing.set({ secret: MINE, port, paired: true });
  const ext = await extension(pairingCode(port, MINE));
  ext.meets(app);
  await until(() => ext.status() === 'offline');
  await ask(ext.chrome, { type: 'launch' });
  assert.deepEqual(ext.asked.at(-1), { type: 'claim', protocol: 1, auto: true, port, by: 'user' });
  assert.equal(app.channel.offers.asking, false);
  // an offer the user made in Settings is handed over all the same
  app.channel.offers.offer(true);
  assert.match(String(app.channel.hostClaim({ auto: true, port })), /^mopilot-claim:/);
});

// MoPilot installed its host, and what Chrome says is all that tells of the policy (chromePairPage.cjs)
for (const [os, policy, says] of [
  ['win', 'no host at all', 'Access to the native messaging host was disabled by the system administrator.'],
  ['mac', 'no host at all', 'Access to the native messaging host was disabled by the system administrator.'],
  ['win', 'none a user installed', 'Specified native messaging host not found.'],
])
  test(`a company's policy allows ${policy} (${os}): MoPilot opens the page again with a code, one press there connects, and the waiting step goes on (#6672)`, async () => {
    const app = await mopilot({ secret: MINE, port: await freePort(), paired: false }, { silentMs: 30 });
    const ext = await extension('', os);
    ext.chrome.runtime.sendNativeMessage = async () => Promise.reject(new Error(says));
    const step = app.channel.connect('a');
    await until(() => app.opened.length === 1);
    assert.match(app.opened[0], /#pair=host$/);
    const first = await ext.opens(app.opened[0]);
    await first.ready;
    assert.equal(first.line(), "Press Connect in MoPilot's Settings → Browser.");
    await until(() => app.opened.length === 2);
    const p = await ext.opens(app.opened[1]);
    await p.ready;
    assert.equal(p.line(), 'MoPilot asks to use this Chrome.');
    await p.els.connect.listeners.click();
    await step;
    assert.equal(ext.status(), 'connected');
    assert.equal(app.channel.offers.asking, false, 'nothing to allow in MoPilot: the press was the yes');
  });

/** Looks at the page again until it says so: an ask is out before what came of it is known. */
async function shows(p: { refresh: () => unknown }, said: () => boolean) {
  for (const end = Date.now() + 2000; ; await tick(5)) {
    await p.refresh();
    if (said()) return;
    if (Date.now() > end) throw new Error('the page never says so');
  }
}

test('Not now ends the waiting step at once, and the next one asks nothing; Connect pressed in Chrome asks again (#6657)', async () => {
  const app = await mopilot({ secret: MINE, port: await freePort(), paired: false });
  const ext = await extension('');
  ext.meets(app);
  const step = told(app.channel.connect('a'));
  await until(() => app.opened.length === 1);
  const p = await ext.opens(app.opened[0]);
  await p.ready;
  assert.equal(p.line(), 'Allow it in MoPilot to finish connecting.');
  app.channel.answerAsk(false);
  assert.match(await step, /^not_connected: .*answered Not now .* press Connect in MoPilot's Settings → Browser\.$/);
  // told the same without the wait, a page or a question; the extension's own next ask raises none either
  assert.equal(await told(app.channel.connect('a')), await step);
  await ext.fire(ASK_AGAIN_MS);
  await until(() => ext.asked.length === 3);
  assert.deepEqual([app.opened.length, app.channel.offers.asking], [1, false]);
  await shows(p, () => p.line() === 'Not connected');
  // the user changed their mind, in Chrome
  await p.els.connect.listeners.click();
  assert.equal(p.line(), 'Allow it in MoPilot to finish connecting.');
  assert.deepEqual(ext.asked.at(-1), { type: 'claim', protocol: 1, auto: true, by: 'user' });
  await allow(ext, app);
  await until(() => ext.status() === 'connected');
  assert.equal(await told(app.channel.connect('a')), 'connected');
  assert.equal(ext.asked.filter((m: any) => m.type === 'open').length, 0, 'MoPilot runs: nothing starts it');
});

test('a Not now to another profile’s extension leaves the one MoPilot is paired with alone (#6657)', async () => {
  const port = await freePort();
  const app = await mopilot({ secret: MINE, port, paired: true });
  assert.deepEqual(app.channel.hostClaim({ auto: true }), { pending: true });
  app.channel.answerAsk(false);
  const step = app.channel.connect('a');
  await until(() => app.opened.length === 1);
  const ext = await extension(pairingCode(port, MINE));
  await step;
  assert.equal(ext.status(), 'connected');
});

test('Connect pressed while the extension asks by itself: the press reaches MoPilot with the next ask (#6657)', async () => {
  const ext = await extension('');
  const answers: ((a: object) => void)[] = [];
  const asked: any[] = [];
  ext.chrome.runtime.sendNativeMessage = (_name: string, m: any) => (asked.push(m), new Promise((r) => answers.push(r)));
  ext.chrome.alarms.onAlarm.fire({ name: 'mopilot-reconnect' });
  await until(() => asked.length === 1);
  const pressed = ask(ext.chrome, { type: 'connect' });
  await new Promise((r) => setTimeout(r, 5));
  answers[0]({ type: 'none' });
  await until(() => asked.length === 2);
  answers[1]({ type: 'none', pending: true });
  assert.equal(((await pressed) as any).asking, true);
  assert.deepEqual(
    asked.map((m) => m.by),
    [undefined, 'user'],
  );
});

test('MoPilot fails to check the host once: the press is not lost with it (#6657)', async () => {
  const app = await mopilot({ secret: MINE, port: await freePort(), paired: false });
  const ext = await extension('');
  ext.meets(app);
  app.channel.hostClaim({ auto: true });
  app.channel.answerAsk(false);
  const { sendNativeMessage } = ext.chrome.runtime;
  ext.chrome.runtime.sendNativeMessage = async () => {
    ext.chrome.runtime.sendNativeMessage = sendNativeMessage;
    return { type: 'refused', reason: 'no pid' };
  };
  await ask(ext.chrome, { type: 'connect' });
  assert.equal(app.channel.offers.asking, false, 'MoPilot heard nothing');
  await allow(ext, app, () => ext.fire(ASK_AGAIN_MS));
  await until(() => ext.status() === 'connected');
});

test('a press MoPilot never heard ends with a connection or with Disconnect: no later ask of the extension’s own says the user pressed', async () => {
  for (const ends of ['connects', 'disconnects']) {
    const port = await freePort();
    const ext = await extension('');
    const asked: any[] = [];
    ext.chrome.runtime.sendNativeMessage = async (_name: string, m: any) => (asked.push(m), { type: 'refused', reason: 'no pid' });
    await ask(ext.chrome, { type: 'connect' });
    assert.equal(asked[0].by, 'user');
    if (ends === 'connects') {
      const app = await mopilot({ secret: MINE, port, paired: true });
      await ask(ext.chrome, { type: 'pair', code: pairingCode(port, MINE) });
      await until(() => ext.status() === 'connected');
      // later MoPilot has another secret, and refuses the extension
      app.pairing.set({ secret: 'N'.repeat(43), port, paired: false });
      app.channel.peer.close(1001, 'MoPilot quits');
      await until(() => ext.status() === 'offline');
    } else await ask(ext.chrome, { type: 'unpair' });
    await ext.fire(ASK_AGAIN_MS);
    if (ends === 'disconnects') await ask(ext.chrome, { type: 'pair', code: 'mopilot-claim:1:1024:none' });
    ext.chrome.alarms.onAlarm.fire({ name: 'mopilot-reconnect' });
    await until(() => asked.length > 1);
    assert.deepEqual([...new Set(asked.slice(1).map((m) => m.by))], [undefined], ends);
  }
});

test('the extension lost its code, and the user said Not now: a step opens its page once, hears that at once, and the next ones open none (#6657)', async () => {
  const app = await mopilot({ secret: MINE, port: await freePort(), paired: true });
  const ext = await extension('');
  ext.meets(app);
  ext.chrome.alarms.onAlarm.fire({ name: 'mopilot-reconnect' });
  await until(() => app.channel.offers.asking);
  app.channel.answerAsk(false);
  const step = told(app.channel.connect('a'));
  await until(() => app.opened.length === 1);
  const p = await ext.opens(app.opened[0]);
  await p.ready;
  assert.match(await step, /answered Not now/);
  assert.equal(await told(app.channel.connect('a')), await step);
  assert.equal(app.opened.length, 1);
  assert.deepEqual([app.channel.listenerCount('ask'), app.channel.listenerCount('peer')], [0, 0], 'no wait is left behind');
  // the user changed their mind there
  await p.els.connect.listeners.click();
  await allow(ext, app);
  await until(() => ext.status() === 'connected');
  assert.equal(await told(app.channel.connect('a')), 'connected');
});

test('the extension lost its code, and nobody answers the question: the agent is told of Allow, not to look whether Chrome is open', async (t) => {
  const app = await mopilot({ secret: MINE, port: await freePort(), paired: true });
  const timers = t.mock.method(globalThis, 'setTimeout');
  const step = told(app.channel.connect('a'));
  await until(() => app.opened.length === 1);
  assert.deepEqual(app.channel.hostClaim({ auto: true, by: 'page' }), { pending: true });
  timers.mock.calls.find((call) => call.arguments[1] === CONNECT_MS)!.arguments[0]();
  assert.match(await step, /isn't paired\. .* click Allow in MoPilot's "Allow Chrome to connect\?" dialog/);
});

test('Not now while MoPilot is on another port: Open MoPilot, which its page then offers, asks again (#6657)', async () => {
  const ext = await extension(pairingCode(await freePort(), MINE));
  await until(() => ext.status() === 'offline');
  const app = await mopilot({ secret: 'N'.repeat(43), port: await freePort(), paired: false });
  ext.meets(app);
  const step = told(app.channel.connect('a'));
  await until(() => app.opened.length === 1);
  const p = await ext.opens(app.opened[0]);
  await p.ready;
  app.channel.answerAsk(false);
  assert.match(await step, /answered Not now/);
  await ext.fire(ASK_AGAIN_MS);
  await until(() => ext.asked.length === 2);
  await shows(p, () => !p.els.launch.hidden);
  await p.els.launch.listeners.click();
  await allow(ext, app);
  await until(() => ext.status() === 'connected');
});

test('the page the user opens tries MoPilot at once, and shows what came of it', async () => {
  const port = await freePort();
  const ext = await extension(pairingCode(port, MINE));
  await until(() => ext.status() === 'offline');
  const app = await mopilot({ secret: MINE, port, paired: true });
  ext.meets(app);
  const p = await ext.opens('#');
  await p.ready;
  assert.equal(p.line(), 'Connected to MoPilot');
  assert.deepEqual([ext.asked, app.channel.offers.asking], [[], false], 'nothing to allow');
});

test('a run may be given its own first port, so none of several on one machine takes the port of one that restarts', () => {
  assert.deepEqual([firstPort({}), firstPort({ MOPILOT_CHROME_PORT: '20001' })], [47615, 20001]);
});

test('the page MoPilot opens never starts MoPilot or brings it to the front: it runs, whatever it answers (#6657)', async () => {
  const ext = await extension(pairingCode(await freePort(), MINE));
  await until(() => ext.status() === 'offline');
  await ask(ext.chrome, { type: 'connect', by: 'page' });
  assert.deepEqual(
    ext.asked.map((m) => m.type),
    ['claim'],
  );
  // the user's own press starts one that doesn't run
  await ask(ext.chrome, { type: 'connect' });
  assert.deepEqual(
    ext.asked.map((m) => m.type),
    ['claim', 'claim', 'open'],
  );
});

test('an extension that reaches nobody asks MoPilot for nothing by itself', async () => {
  const ext = await extension(pairingCode(await freePort(), MINE));
  await until(() => ext.status() === 'offline');
  ext.chrome.alarms.onAlarm.fire({ name: 'mopilot-reconnect' });
  await until(() => ext.sockets.length === 2 && ext.status() === 'offline');
  assert.deepEqual(ext.asked, []);
});

// Guard (#6653): the extension took MoPilot's refusal (4401) for its absence, as nothing on its side knew the code.
test('the extension has a meaning for every code MoPilot closes its connection with', async () => {
  const means: Record<string, [string, boolean?]> = {
    4401: ['unauthorized'], // the code it has is not MoPilot's any more
    4408: ['offline'], // the handshake took too long: tried again
    4409: ['replaced', true], // another profile's extension took the connection
    4410: ['replaced', true], // a profile that waits asked, and the other one is there
  };
  const { IN_USE_CODE } = await import('../electron/chrome-extension/src/protocol.mjs');
  const sent = ['chromeExtension.cjs', 'chromeExtensionTransport.cjs']
    .map((f) =>
      fs
        .readFileSync(new URL(`../electron/capabilities/browser/${f}`, import.meta.url), 'utf8')
        .replace(/\bIN_USE_CODE\b/g, String(IN_USE_CODE)),
    )
    .flatMap((text) => [...text.matchAll(/\.close\((4\d{3})\b/g)].map((m) => m[1]));
  assert.deepEqual([...new Set(sent)].sort(), Object.keys(means), 'say here what the extension makes of a new code');
  for (const [code, [status, connected]] of Object.entries(means)) {
    const { c } = client();
    await c.connect();
    const ws = FakeWs.all.at(-1)!;
    if (connected) await handshake(ws);
    if (code === '4410') {
      // turned away while it waits, as it was before
      ws.onclose({ code: 4409 });
      await c.connect();
    }
    FakeWs.all.at(-1)!.onclose({ code: Number(code) });
    assert.equal(c.status, status, code);
    c.dispose();
  }
});
