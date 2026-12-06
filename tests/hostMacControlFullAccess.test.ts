// A Host chat's calls on this Mac follow the mode picked for it here: Full access asks no card, and "Allow in this chat" covers the connection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { tick } from './support/host-wire-kit.ts';
import { fakeHost, setup } from './support/host/relayIpcKit.ts';

const require = createRequire(import.meta.url);
const { OwnershipStore } = require('../electron/host/ownership.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { chatAnchorOf } = require('../electron/capabilities/anchor.cjs');
const { onThisMac, thisMacFull } = require('../electron/capabilities/contract/thisMacControl.cjs');

const chatId = 'acp:host-claude:chat';
const machine = 'ssh:box';

function harness(t: any, config: Record<string, unknown> | null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-this-mac-full-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new OwnershipStore(path.join(dir, 'host-ownership.json'));
  const bind = (epoch: number) => store.set(chatId, { hostId: machine, ownerHostId: machine, epoch });
  bind(2);
  const registry = new Registry();
  const anchors: string[] = [];
  const sessions = { get: () => ({ activeTurn: { id: 'turn' }, permission: 'full-access' }) };
  const controller = { ref: () => ({ kind: 'acp:host-claude' }) };
  registry.register({
    name: 'desktop_app_click',
    policy: 'act',
    authorizesItself: true,
    handler: () => (anchors.push(chatAnchorOf(chatId, { sessions, controller })), 'Clicked'),
  });
  const cards: { choices: { id: string }[]; answer: (a: unknown) => void }[] = [];
  const meta: { config: Record<string, unknown> | null } = { config };
  const live = {
    capabilities: registry,
    sessions,
    controller,
    chats: { get: (id: string) => (id === chatId ? { meta } : null) },
    computerUse: {
      apps: { turnEnded: () => undefined },
      broker: { ask: (_c: string, _k: string, params: any) => new Promise((answer) => cards.push({ ...params, answer })) },
    },
  };
  const opts = setup(live, dir, { [machine]: { name: 'box' } });
  const { host, events, sent } = fakeHost();
  t.after(opts.onRemoteHost(machine, host));
  const call = (epoch = 2) => {
    for (const fn of events)
      fn({
        event: 'tool',
        chatId,
        segmentId: 'seg',
        callId: crypto.randomUUID(),
        name: 'this_mac_control',
        epoch,
        arguments: { action: 'call', tool: 'desktop_app_click', arguments: { app: 'Notes' } },
      });
  };
  return { call, cards, anchors, sent, bind, meta, last: () => sent.at(-1)[1] };
}

test('Full access picked on this Mac runs a Host chat’s calls here without a card, under Full access', async (t) => {
  const h = harness(t, { hostPermission: { hostId: machine, harness: 'claude', value: 'full-access' } });
  h.call();
  await tick();
  h.call();
  await tick();
  assert.equal(h.cards.length, 0);
  assert.deepEqual(h.anchors, ['full', 'full']);
  assert.deepEqual(h.last().content, [{ type: 'text', text: 'Clicked' }]);
});

test('a Full access pick for another machine, or the agent’s own mode on the Host, still asks each call under Ask', async (t) => {
  for (const config of [
    { hostPermission: { hostId: 'ssh:other', harness: 'claude', value: 'full-access' } },
    // a pick for the agent the chat ran before a switch, and a mode copied from the Host's report
    { hostPermission: { hostId: machine, harness: 'codex', value: 'full-access' } },
    { hostAgent: 'codex', hostPermission: { hostId: machine, harness: 'claude', value: 'full-access' } },
    { hostPermission: { hostId: machine, harness: 'claude', value: 'full-access', fromHost: true } },
    { hostOwnMode: machine, hostPermission: { hostId: machine, harness: 'claude', value: 'full-access' } },
    { hostPermission: { hostId: machine, harness: 'claude', value: 'default' } },
    null,
  ]) {
    const h = harness(t, config);
    h.call();
    await tick();
    assert.equal(h.cards.length, 1);
    h.cards[0].answer({ decision: 'allow', choice: 'once' });
    await tick();
    h.call();
    await tick();
    assert.equal(h.cards.length, 2, 'Allow once covers one call');
    h.cards[1].answer({ decision: 'deny' });
    await tick();
    assert.equal(h.last().error.code, 'denied');
    assert.deepEqual(h.anchors, ['ask']);
  }
});

test('“Allow in this chat” covers later calls until the connection changes', async (t) => {
  const h = harness(t, null);
  h.call();
  await tick();
  assert.deepEqual(
    h.cards[0].choices.map((c) => c.id),
    ['once', 'chat'],
  );
  h.cards[0].answer({ decision: 'allow', choice: 'chat' });
  await tick();
  h.call();
  await tick();
  assert.equal(h.cards.length, 1, 'the chat’s allowance covers the next call');
  assert.deepEqual(h.anchors, ['ask', 'ask']);
  // a Read only pick the Host has not taken yet asks each call again
  h.meta.config = { hostPermission: { hostId: machine, harness: 'claude', value: 'read-only' } };
  h.call();
  await tick();
  assert.equal(h.cards.length, 2, 'Read only sets the chat’s allowance aside');
  h.cards[1].answer({ decision: 'deny' });
  await tick();
  h.meta.config = null;
  h.call();
  await tick();
  assert.equal(h.cards.length, 2, 'the allowance covers the chat again once the pick is not Read only');
  h.bind(3);
  h.call(3);
  await tick();
  assert.equal(h.cards.length, 3, 'a new connection asks again');
  h.cards[2].answer({ decision: 'allow', choice: 'something-else' });
  await tick();
  assert.equal(h.last().error.code, 'denied');
});

test('a call on this Mac keeps Read only, and runs under Full access only when the call carries it', () => {
  const controller = { ref: () => ({ kind: 'claude' }) };
  const anchor = (permission: string) => chatAnchorOf('c', { sessions: { get: () => ({ permission }) }, controller });
  assert.equal(thisMacFull('c'), false);
  assert.equal(anchor('full-access'), 'full');
  onThisMac(
    'c',
    'tool',
    () => {
      assert.equal(thisMacFull('c'), true);
      assert.equal(thisMacFull('other'), false);
      assert.equal(anchor('read-only'), 'readOnly');
      assert.equal(anchor('default'), 'full');
    },
    { full: true },
  );
  onThisMac('c', 'tool', () => {
    assert.equal(thisMacFull('c'), false);
    assert.equal(anchor('full-access'), 'ask');
  });
});
