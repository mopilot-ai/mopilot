// A chat on a machine may bind its PR monitor: the app announces get_pr_monitor and set_pr_monitor (and no other app tool) to the Host, a relayed call reaches the tool as the Mac chat's current segment, so the tool's own owner check passes for the chat the relay checked, and a bind from another machine is allowed on this Mac first (this Mac's GitHub sign-in reads the PR, and what it reads goes to the machine).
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
const { ownerOf } = require('../electron/platform/segmentOwner.cjs');
const { bindRefusal, NOT_BY_LINK } = require('../electron/host/prMonitorMachine.cjs');

const URL_ = 'https://github.com/o/r/pull/1';

function world(t: any, { machine = 'ssh:box', name = 'box' as string | null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-pr-monitor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const chatId = 'acp:host-claude:chat';
  const store = new OwnershipStore(path.join(dir, 'host-ownership.json'));
  store.set(chatId, { hostId: machine, ownerHostId: machine, epoch: 3 });
  // a chat the Host runs that this Mac has no record of yet
  store.set('acp:host-claude:unknown', { hostId: machine, ownerHostId: machine, epoch: 3 });
  const records = new Map([[chatId, { segments: [{ kind: 'acp:host-claude', nativeId: 'chat' }] }]]);
  const registry = new Registry();
  registry.setHostScope(() => ({ iab: true, bu: false, desktop: false }));
  const seen: any[] = [];
  // as electron/app/ipc/prMonitor.cjs registers them: the call is the chat's only when it names the chat's current segment
  const owned = (tool: string, policy: string) => ({
    name: tool,
    policy,
    authorizesItself: policy === 'act',
    handler: (_args: unknown, ctx: any) => {
      seen.push([tool, ctx.chatId, ctx.segmentId]);
      if (!ownerOf(records, ctx, { current: true })) throw new Error('The caller does not own the current chat segment');
      return `${tool} ok`;
    },
  });
  registry.register(owned('get_pr_monitor', 'observe'));
  registry.register(owned('set_pr_monitor', 'act'));
  registry.register({ name: 'list_chats', policy: 'observe', handler: () => 'chats' });
  registry.register({ name: 'browser_navigate', policy: 'act', authorizesItself: true, handler: (_a: unknown, ctx: any) => ctx.segmentId });
  const cards: any[] = [];
  let answer: (card: any) => unknown = () => ({ decision: 'allow', choice: 'once' });
  const meta: { config: Record<string, unknown> | null } = { config: null };
  const live: any = {
    capabilities: registry,
    chats: { records, get: (id: string) => (id === chatId ? { meta } : null) },
    sessions: { get: () => ({ activeTurn: { id: 'turn' } }) },
    controller: { ref: () => ({ kind: 'acp:host-claude' }) },
    computerUse: {
      apps: { turnEnded: () => undefined },
      broker: { ask: async (chat: string, kind: string, card: any) => (cards.push({ chat, kind, ...card }), answer(card)) },
    },
  };
  const opts = setup(live, dir, name === null ? {} : { [machine]: { name } });
  const { host, sent, events, states } = fakeHost();
  t.after(opts.onRemoteHost(machine, host));
  let n = 0;
  const call = async (tool: string, { chat = chatId, epoch = 3, url = URL_ } = {}) => {
    const callId = `call-${String(++n).padStart(8, '0')}`;
    for (const fn of events)
      fn({ event: 'tool', chatId: chat, segmentId: 'claude:host-session', callId, name: tool, epoch, arguments: { url } });
    await tick();
    return sent.find(([method, p]) => method === 'host.toolResult' && p.callId === callId)?.[1];
  };
  return {
    chatId,
    store,
    seen,
    cards,
    meta,
    machine,
    call,
    announced: () => sent[0][1].tools.map((tool: any) => tool.name),
    answer: (fn: typeof answer) => (answer = fn),
    state: (next: string) => {
      for (const fn of states) fn(next);
    },
  };
}

test('the PR monitor tools reach a machine chat, checked against the chat’s segment on this Mac; other app tools are not announced', async (t) => {
  const w = world(t);
  assert.ok(w.announced().includes('get_pr_monitor'));
  assert.ok(w.announced().includes('set_pr_monitor'));
  assert.ok(w.announced().includes('browser_navigate'));
  assert.ok(!w.announced().includes('list_chats'));
  // the Host names its own session; the tool sees the Mac chat's segment and owns the call
  assert.equal((await w.call('set_pr_monitor'))?.ok, true);
  assert.equal((await w.call('get_pr_monitor'))?.ok, true);
  assert.deepEqual(w.seen.slice(0, 2), [
    ['set_pr_monitor', w.chatId, 'acp:host-claude:chat'],
    ['get_pr_monitor', w.chatId, 'acp:host-claude:chat'],
  ]);
  // a browser tool keeps the segment the Host named
  assert.equal((await w.call('browser_navigate'))?.content[0].text, 'claude:host-session');
  // a chat this Mac has no record of keeps the Host's segment, which owns nothing here
  assert.equal((await w.call('set_pr_monitor', { chat: 'acp:host-claude:unknown' }))?.ok, false);
  assert.deepEqual(w.seen.at(-1), ['set_pr_monitor', 'acp:host-claude:unknown', 'claude:host-session']);
  // the relay's own check still holds: an old epoch, or an app tool it did not announce, never runs
  const before = w.seen.length;
  assert.equal((await w.call('set_pr_monitor', { epoch: 2 }))?.ok, false);
  assert.equal((await w.call('list_chats'))?.ok, false);
  assert.equal(w.seen.length, before);
});

test('a bind from another machine asks on this Mac, naming the repository and the machine: once, for the repository, or refused', async (t) => {
  const w = world(t);
  assert.equal((await w.call('set_pr_monitor'))?.ok, true);
  assert.equal(w.cards.length, 1);
  assert.equal(w.cards[0].chat, w.chatId);
  assert.equal(w.cards[0].kind, 'hostAsk');
  assert.match(w.cards[0].message, /This chat on box wants to monitor o\/r#1/);
  assert.equal(w.cards[0].macOnly, true);
  // "Allow once" asks again next time
  assert.equal((await w.call('set_pr_monitor'))?.ok, true);
  assert.equal(w.cards.length, 2);
  // "Allow o/r" covers the repository for this machine; another repository asks
  w.answer(() => ({ decision: 'allow', choice: 'repo' }));
  assert.equal((await w.call('set_pr_monitor', { url: 'https://github.com/O/R/pull/2' }))?.ok, true);
  assert.equal((await w.call('set_pr_monitor'))?.ok, true);
  assert.equal(w.cards.length, 3);
  // a drop of the machine's connection ends it: the next bind asks again
  w.state('offline');
  w.state('online');
  w.answer(() => ({ decision: 'allow', choice: 'repo' }));
  assert.equal((await w.call('set_pr_monitor'))?.ok, true);
  assert.equal(w.cards.length, 4);
  assert.equal((await w.call('set_pr_monitor'))?.ok, true);
  assert.equal(w.cards.length, 4);
  const binds = w.seen.filter(([tool]: string[]) => tool === 'set_pr_monitor').length;
  w.answer(() => ({ decision: 'deny' }));
  assert.equal((await w.call('set_pr_monitor', { url: 'https://github.com/victim/private/pull/7' }))?.error.code, 'denied');
  w.answer(() => null);
  assert.equal((await w.call('set_pr_monitor', { url: 'https://github.com/victim/private/pull/7' }))?.error.code, 'approval_unavailable');
  w.answer(() => ({ decision: 'allow', choice: 'always' }));
  assert.equal((await w.call('set_pr_monitor', { url: 'https://github.com/victim/private/pull/7' }))?.error.code, 'denied');
  // another code host is refused before any card
  const cards = w.cards.length;
  assert.equal((await w.call('set_pr_monitor', { url: 'https://gitlab.com/o/r/-/merge_requests/1' }))?.error.code, 'bad_args');
  assert.equal(w.cards.length, cards);
  assert.equal(w.seen.filter(([tool]: string[]) => tool === 'set_pr_monitor').length, binds);
  // reading the monitor asks nothing
  assert.equal((await w.call('get_pr_monitor'))?.ok, true);
  assert.equal(w.cards.length, cards);
});

test('a bind whose card outlived the chat’s place on the machine is not made; Full access picked here asks nothing', async (t) => {
  const w = world(t);
  w.answer(() => {
    // the chat moved on while the card was open
    w.store.set(w.chatId, { hostId: w.machine, ownerHostId: w.machine, epoch: 4 });
    return { decision: 'allow', choice: 'once' };
  });
  const stale = await w.call('set_pr_monitor');
  assert.equal(stale?.ok, false);
  assert.equal(w.seen.length, 0);
  // a Full access pick the Host reported is not this Mac's: it still asks
  w.meta.config = { hostPermission: { hostId: w.machine, harness: 'claude', value: 'full-access', fromHost: true } };
  w.answer(() => ({ decision: 'deny' }));
  const asked = w.cards.length;
  assert.equal((await w.call('set_pr_monitor', { epoch: 4 }))?.error.code, 'denied');
  assert.equal(w.cards.length, asked + 1);
  w.meta.config = { hostPermission: { hostId: w.machine, harness: 'claude', value: 'full-access' } };
  const cards = w.cards.length;
  assert.equal((await w.call('set_pr_monitor', { epoch: 4 }))?.ok, true);
  assert.equal(w.cards.length, cards);
});

test('a chat on the Host that runs on this Mac binds with no card: its agent already has this Mac’s sign-ins', async (t) => {
  const w = world(t, { machine: 'this-mac-host', name: null });
  assert.equal((await w.call('set_pr_monitor', { url: 'https://gitlab.com/o/r/-/merge_requests/1' }))?.ok, true);
  assert.equal(w.cards.length, 0);
});

test('a machine with no name of its own is named as the remote machine on the card; a bind with no link asks nothing', async (t) => {
  const w = world(t, { machine: 'ssh:unnamed', name: null });
  w.answer(() => null);
  await w.call('set_pr_monitor');
  assert.match(w.cards[0].message, /This chat on the remote machine wants to monitor o\/r#1/);
  assert.deepEqual(await bindRefusal({ url: 42, machine: 'box', full: false, allowed: new Set(), ask: () => assert.fail('asked') }), {
    code: 'bad_args',
    message: NOT_BY_LINK,
  });
});
