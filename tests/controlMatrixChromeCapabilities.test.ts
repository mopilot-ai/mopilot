// The control matrix (docs/control-plane/matrix.md), stream Z: MoPilot and its Chrome extension tell each other what they have, and a feature is on only when both do; an older side on either end works as it did.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { rawConnect, clientFrame, serverFrames, until } from './support/chrome-relay-kit.ts';
import { extensionWorld, memoryPairing } from './support/chrome-extension-kit.ts';
import { client, FakeWs, SECRET, tick, background, ask } from './support/extension-background/fixture.ts';

export const GUARDS = ['electron/capabilities/', 'electron/chrome-extension/'];

const require = createRequire(import.meta.url);
const { ChromeExtensionChannel, proofOf, SOCKET_PATH } = require('../electron/capabilities/browser/chromeExtension.cjs');
const { capabilitiesOf, ExtensionPeer } = require('../electron/capabilities/browser/chromeExtensionTransport.cjs');
const protocol = await import('../electron/chrome-extension/src/protocol.mjs');
const { EXTENSION_ORIGIN } = await import('./support/chrome-extension-kit.ts');
const { MEMBERSHIP_CAPABILITY, PANEL_TAB_CAPABILITY, DOWNLOAD_SAVE_CAPABILITY, PANEL_MENTION_CAPABILITY, EXTENSION_CAPABILITIES } =
  protocol;

const stops: Array<() => void> = [];
after(() => {
  for (const s of stops) s();
});

/** An extension of an older release on the real channel: the auth it sent then, with the capabilities it named (none: no field). */
async function olderExtension(capabilities?: unknown) {
  const pairing = memoryPairing();
  const ch = new ChromeExtensionChannel({ pairing, openPage: async () => undefined, connectMs: 300, commandMs: 300, authMs: 300, port: 0 });
  stops.push(() => ch.stop());
  const port = await ch.start();
  const sock = await rawConnect(`ws://127.0.0.1:${port}${SOCKET_PATH}`, { origin: EXTENSION_ORIGIN });
  const got: any[] = [];
  let buf: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  sock.on('data', (chunk: Buffer) => {
    const { frames, rest } = serverFrames(Buffer.concat([buf, chunk]));
    buf = rest;
    for (const f of frames) if (f.opcode === 0x1) got.push(JSON.parse(f.payload.toString()));
  });
  sock.on('error', () => undefined);
  await until(() => got.some((m) => m.type === 'hello'));
  const hello = got.find((m) => m.type === 'hello');
  const nonce = crypto.randomBytes(16).toString('hex');
  const auth = {
    type: 'auth',
    protocol: 1,
    nonce,
    proof: proofOf(pairing.get().secret, 'extension', hello.nonce, nonce),
    version: '0.3.0',
  };
  sock.write(clientFrame(0x1, Buffer.from(JSON.stringify(capabilities === undefined ? auth : { ...auth, capabilities }))));
  await until(() => got.some((m) => m.type === 'welcome'));
  await until(() => ch.peer?.open);
  return { ch, hello, welcome: got.find((m) => m.type === 'welcome') };
}

test('CM-Z55: a current extension on a current MoPilot: each reports what it has, and the features both have are on', async () => {
  const w = await extensionWorld();
  stops.push(w.stop);
  await until(() => w.client.status === 'connected');
  const peer = w.channel.peer;
  // MoPilot offers its capabilities in hello; the extension reports all of its own in auth (it used to report only tab membership)
  assert.deepEqual([...peer.capabilities].sort(), [MEMBERSHIP_CAPABILITY, ...EXTENSION_CAPABILITIES].sort());
  assert.equal(peer.memberships, true);
  for (const name of [MEMBERSHIP_CAPABILITY, PANEL_TAB_CAPABILITY, DOWNLOAD_SAVE_CAPABILITY, PANEL_MENTION_CAPABILITY])
    assert.equal(w.channel.peer?.can(name), true, name);
  assert.equal(w.channel.peer?.can('something-new-v9'), false, 'a capability nobody named is off');
  assert.deepEqual([...w.client.agreed].sort(), [MEMBERSHIP_CAPABILITY, ...EXTENSION_CAPABILITIES].sort());
  assert.equal(w.client.panelMentions, true);
  // the chat's own link carries them, as the tools and the panel read them
  const link = await w.channel.connect('c');
  assert.equal(link.can(PANEL_MENTION_CAPABILITY), true);
  assert.equal(link.can('something-new-v9'), false);
  // gone with the connection
  w.client.dispose();
  await until(() => !w.channel.peer);
  assert.equal(w.channel.peer, null);
});

test('CM-Z55: an older extension (names tab membership only, or nothing) on a current MoPilot works as before and is offered no new feature', async () => {
  const named = await olderExtension([MEMBERSHIP_CAPABILITY]);
  assert.deepEqual(named.ch.peer.capabilities, [MEMBERSHIP_CAPABILITY]);
  assert.equal(named.ch.peer.memberships, true);
  assert.equal(named.ch.peer.can(PANEL_MENTION_CAPABILITY), false);
  assert.equal(named.ch.peer.can(MEMBERSHIP_CAPABILITY), true);
  // the welcome it reads is the one it always got
  assert.deepEqual(named.welcome.capabilities, [MEMBERSHIP_CAPABILITY]);
  assert.deepEqual(Object.keys(named.welcome).sort(), ['capabilities', 'proof', 'type']);
  const none = await olderExtension();
  assert.deepEqual(none.ch.peer.capabilities, []);
  assert.equal(none.ch.peer.memberships, false);
  assert.deepEqual(Object.keys(none.welcome).sort(), ['proof', 'type'], 'no capabilities field at all');
  // MoPilot's hello still starts with what it offered before, then adds one
  assert.deepEqual(named.hello.capabilities.slice(0, 3), [MEMBERSHIP_CAPABILITY, PANEL_TAB_CAPABILITY, DOWNLOAD_SAVE_CAPABILITY]);
});

test('CM-Z55: a list that is not a list of known names enables nothing', () => {
  assert.deepEqual(capabilitiesOf([PANEL_MENTION_CAPABILITY, PANEL_MENTION_CAPABILITY, 'x'.repeat(65), 'A b', 'ok-v1']), [
    PANEL_MENTION_CAPABILITY,
    'ok-v1',
  ]);
  for (const bad of [undefined, null, 'panel-tab-mentions-v1', {}, [1, PANEL_MENTION_CAPABILITY], [[PANEL_MENTION_CAPABILITY]]])
    assert.deepEqual(capabilitiesOf(bad), []);
  assert.equal(capabilitiesOf(Array.from({ length: 100 }, (_, i) => `c-${i}`)).length, 32);
  const peer = Object.create(ExtensionPeer.prototype);
  peer.authed = false;
  peer.capabilities = [PANEL_MENTION_CAPABILITY];
  assert.equal(peer.can(PANEL_MENTION_CAPABILITY), false, 'nothing counts before the extension proved the secret');
  assert.equal(protocol.hasCapability([PANEL_MENTION_CAPABILITY, PANEL_MENTION_CAPABILITY], PANEL_MENTION_CAPABILITY), false);
  assert.equal(protocol.hasPanelMentionCapability([PANEL_MENTION_CAPABILITY]), true);
});

test('CM-Z55: a current extension on an older MoPilot reports what it has, uses none of what MoPilot did not offer, and still sends as before', async () => {
  // the hello of the release before this one (three capabilities), and of one before that (none)
  for (const offered of [[MEMBERSHIP_CAPABILITY, PANEL_TAB_CAPABILITY, DOWNLOAD_SAVE_CAPABILITY], [MEMBERSHIP_CAPABILITY], undefined]) {
    const { c } = client();
    await c.connect();
    const ws = FakeWs.all.at(-1)!;
    await ws.from({ type: 'hello', protocol: 1, nonce: 'a'.repeat(32), ...(offered ? { capabilities: offered } : {}) });
    const auth = ws.sent.at(-1);
    const memberships = !!offered?.includes(MEMBERSHIP_CAPABILITY);
    assert.deepEqual(auth.capabilities, [...(memberships ? [MEMBERSHIP_CAPABILITY] : []), ...EXTENSION_CAPABILITIES]);
    await ws.from({
      type: 'welcome',
      proof: await expectedWelcome(ws, auth),
      ...(memberships ? { capabilities: [MEMBERSHIP_CAPABILITY] } : {}),
    });
    assert.equal(c.status, 'connected');
    assert.equal(c.panelMentions, false, 'MoPilot did not offer to take mentioned tabs');
    assert.equal(c.agreed.has(PANEL_MENTION_CAPABILITY), false);
    assert.equal(c.panelTabs, !!offered?.includes(PANEL_TAB_CAPABILITY));
    assert.equal(c.agreed.has(MEMBERSHIP_CAPABILITY), memberships);
  }
});

async function expectedWelcome(ws: any, auth: any) {
  const { proofOf: proof } = require('../electron/capabilities/browser/chromeExtensionTransport.cjs');
  return proof(SECRET, 'app', auth.nonce, 'a'.repeat(32));
}

test('CM-Z55: the panel of a current extension on an older MoPilot hands over no mentioned tab and sends the message as before', async () => {
  for (const offered of [[PANEL_TAB_CAPABILITY], [PANEL_TAB_CAPABILITY, PANEL_MENTION_CAPABILITY]]) {
    const { chrome, bg, warn } = await background({ pairing: `mopilot-chrome:1:47615:${SECRET}` });
    try {
      const ws = FakeWs.all.at(-1)!;
      await ws.from({ type: 'hello', protocol: 1, nonce: 'a'.repeat(32), capabilities: offered });
      await ws.from({ type: 'welcome', proof: await expectedWelcome(ws, ws.sent.at(-1)) });
      const mentioned = chrome.addTab({ url: 'https://example.org/b', title: 'B' });
      const token = `[B](mopilot-tab://chrome?tabId=${mentioned.id}&url=${encodeURIComponent(mentioned.url)})`;
      const sender = { id: chrome.runtime.id, url: `chrome-extension://${chrome.runtime.id}/sidepanel.html` };
      const pending = ask(
        chrome,
        { type: 'panel', method: 'start', params: { harness: 'claude', text: `Read ${token}`, mentions: [mentioned.id] } },
        sender,
      );
      await tick();
      const request = ws.sent.at(-1);
      assert.equal(request.type, 'panel');
      assert.equal(
        Object.hasOwn(request.params, 'mentions'),
        offered.includes(PANEL_MENTION_CAPABILITY),
        'sent only to a MoPilot that offered it',
      );
      assert.equal(bg.sessions.admissions.grants.size, offered.includes(PANEL_MENTION_CAPABILITY) ? 1 : 0);
      await ws.from({ type: 'panel', id: request.id, result: { chatId: 'chat' } });
      await pending;
      assert.equal(bg.sessions.admissions.grants.size, 0);
    } finally {
      warn.mock.restore();
      bg.client.dispose();
    }
  }
});
