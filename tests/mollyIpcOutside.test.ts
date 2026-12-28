// Molly's IPC for what reaches outside the computer: requests and where their sources stand, Slack connecting and catching up after a drop, groups, webhooks and the gateway's servers in the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { world } from './support/molly-ipc-world.ts';

const require = createRequire(import.meta.url);
const { recentIgnored } = require('../electron/ignored.cjs');

test("requests: the page sees each source's last error, and allows or ignores a held one", async () => {
  const w = world({
    flags: ['molly.asks'],
    sources: {
      github: {
        read: async () => ({
          events: [
            { externalId: 'e1', threadKey: 't', actor: 'mallory', text: '/molly hi', replyTo: {} },
            { externalId: 'e2', threadKey: 't', actor: 'eve', text: '/molly hi', replyTo: {} },
            // one the store refuses (no id) is noted, and the rest are still taken
            { threadKey: 't', actor: 'trent', text: '/molly hi', replyTo: {} },
          ],
          cursor: {},
        }),
        reply: async () => ({}),
      },
    },
  });
  const molly: any = ((await w.handlers.get('molly:state')!()).value as any).bots[0];
  // a request is answered only where its chat can be kept apart
  await w.handlers.get('molly:update')!(molly.id, { harness: 'claude' });
  await w.handlers.get('molly:settings')!(molly.id, { asks: { mode: 'on' } });
  await w.live.mollyAsks.poll();
  const state: any = (await w.handlers.get('molly:state')!()).value;
  assert.deepEqual(state.sources, { github: null });
  const held = state.bots[0].asks;
  assert.equal(held.length, 2);
  assert.ok(recentIgnored().some((e: any) => e.context === 'take a request from outside for a bot'));
  assert.equal(held[0].replyTo, undefined, 'where a reply goes stays in main');
  assert.equal(((await w.handlers.get('molly:askIgnore')!(molly.id, held[0].id)).value as any).status, 'refused');
  assert.equal(((await w.handlers.get('molly:askAllow')!(molly.id, held[1].id)).value as any).status, 'accepted');
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('Slack: the manifest link, connecting with sealed tokens, the status in the page, and disconnecting', async () => {
  const w = world({
    flags: ['molly.slack'],
    slackFetch: async (url: string) => ({
      status: 200,
      json: async () => (url.endsWith('auth.test') ? { ok: true, user_id: 'UBOT', team: 'Acme' } : { ok: true, url: 'wss://x' }),
    }),
  });
  const molly: any = ((await w.handlers.get('molly:state')!()).value as any).bots[0];
  assert.deepEqual(molly.slack, { set: false, connected: false, team: null, error: null });
  const made: any = (await w.handlers.get('molly:slackManifest')!(molly.id)).value;
  assert.match(made.url, /manifest_json=/);
  assert.equal(made.manifest.display_information.name, 'Molly');
  assert.equal((await w.handlers.get('molly:slackManifest')!('nope')).error.code, 'not_found');
  assert.equal((await w.handlers.get('molly:slackConnect')!('nope', {})).error.code, 'not_found');
  const status: any = (
    await w.handlers.get('molly:slackConnect')!(molly.id, {
      appToken: 'xapp-1-A1-1-abcdefgh',
      botToken: 'xoxb-1-2-abcdefghij',
      ownerId: 'UOWN',
    })
  ).value;
  assert.equal(status.team, 'Acme');
  assert.equal(w.store.setting.get(`slack:${molly.id}`)!.includes('xoxb'), false, 'kept sealed');
  assert.equal(((await w.handlers.get('molly:state')!()).value as any).bots[0].slack.set, true);
  // the page reads the bot again when its connection changed
  const told = () => w.broadcasts.filter((b: any) => b.channel === 'molly:changed').length;
  const before = told();
  assert.ok(before > 0);
  assert.equal(((await w.handlers.get('molly:slackDisconnect')!(molly.id)).value as any).set, false);
  assert.equal(told(), before + 1);
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('groups: made, spoken in, changed and removed through the handlers, and listed in the page', async () => {
  const w = world();
  const molly: any = ((await w.handlers.get('molly:state')!()).value as any).bots[0];
  const scout: any = (await w.handlers.get('molly:create')!({ name: 'Scout' })).value;
  const g: any = (await w.handlers.get('molly:groupCreate')!({ name: 'Ship', botIds: [molly.id, scout.id] })).value;
  assert.equal(g.name, 'Ship');
  const posted: any = (await w.handlers.get('molly:groupPost')!(g.id, 'hello')).value;
  assert.deepEqual(posted.to, [molly.id, scout.id]);
  // a delivery that fails is noted, and the message is still kept
  const send = w.live.controller.send;
  w.live.controller.send = () => {
    throw new Error('chat is gone');
  };
  assert.deepEqual(((await w.handlers.get('molly:groupPost')!(g.id, 'again')).value as any).to, [molly.id, scout.id]);
  assert.ok(recentIgnored().some((e: any) => e.context === 'deliver a group message to a bot' && /chat is gone/.test(e.message)));
  w.live.controller.send = send;
  assert.equal(((await w.handlers.get('molly:groupUpdate')!(g.id, { replies: 'mentioned' })).value as any).replies, 'mentioned');
  const state: any = (await w.handlers.get('molly:state')!()).value;
  assert.equal(state.groups[0].messages[0].text, 'hello');
  assert.equal((await w.handlers.get('molly:groupRemove')!(g.id)).value, true);
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('webhooks: made with an automation and its URL answered once, removed with it; the page lists the gateway servers', async () => {
  const made: any[] = [];
  const w = world({
    gatewayView: { servers: [{ key: 'k1', name: 'Sentry', status: 'ready', tools: [] }] },
    webhook: {
      read: async () => ({ events: [], notices: [], cursor: null }),
      create: async (botId: string, name: string) => (
        made.push([botId, name]), { id: '123e4567-e89b-12d3-a456-426614174000', url: 'https://m/api/hooks/t' }
      ),
      remove: async (id: string) => void made.push(['removed', id]),
    },
  });
  const state: any = (await w.handlers.get('molly:state')!()).value;
  assert.deepEqual(state.toolServers, [{ key: 'k1', name: 'Sentry', status: 'ready' }]);
  const molly = state.bots[0];
  assert.equal((await w.handlers.get('molly:hookCreate')!(molly.id, { name: 'Deploys', prompt: ' ' })).error.code, 'bad_prompt');
  assert.equal((await w.handlers.get('molly:hookCreate')!('nope', { prompt: 'x' })).error.code, 'not_found');
  assert.equal((await w.handlers.get('molly:hookCreate')!(molly.id)).error.code, 'bad_prompt');
  const hook: any = (await w.handlers.get('molly:hookCreate')!(molly.id, { prompt: 'Check the deploy' })).value;
  assert.equal(hook.url, 'https://m/api/hooks/t');
  assert.deepEqual(made[0], [molly.id, 'Webhook']);
  assert.deepEqual(w.service.bot(molly.id).settings.events, [
    { id: hook.id, source: 'webhook', event: hook.id, prompt: 'Check the deploy' },
  ]);
  const after: any = (await w.handlers.get('molly:hookRemove')!(molly.id, hook.id)).value;
  assert.deepEqual(after.settings.events, []);
  assert.deepEqual(made.at(-1), ['removed', hook.id]);
  assert.equal((await w.handlers.get('molly:hookRemove')!('nope', hook.id)).error.code, 'not_found');
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('without a gateway the page lists no servers, and the default webhook source needs a signed-in account', async () => {
  const w = world();
  const state: any = (await w.handlers.get('molly:state')!()).value;
  assert.deepEqual(state.toolServers, []);
  assert.match((await w.handlers.get('molly:hookCreate')!(state.bots[0].id, { prompt: 'x' })).error.message, /Sign in/);
  w.live.mopilot = { api: async () => ({ ok: true, json: async () => ({ hook: { id: 'h' }, url: 'u' }) }) };
  assert.deepEqual((await w.handlers.get('molly:hookCreate')!(state.bots[0].id, { prompt: 'x' })).value, { id: 'h', url: 'u' });
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('Slack: after a dropped connection the wiring reads back the direct messages it answered before', async () => {
  const sockets: any[] = [];
  class Socket {
    listeners: Record<string, ((e: any) => void)[]> = {};
    constructor() {
      sockets.push(this);
    }
    addEventListener(type: string, fn: (e: any) => void) {
      (this.listeners[type] ??= []).push(fn);
    }
    send() {}
    close() {
      for (const fn of this.listeners.close ?? []) fn({});
    }
    emit(data: any) {
      for (const fn of this.listeners.message ?? []) fn({ data: JSON.stringify(data) });
    }
  }
  const asked: any[] = [];
  const timers: any[] = [];
  let historyFails = false;
  const w = world({
    flags: ['molly.slack'],
    socket: Socket,
    timers,
    slackFetch: async (url: string, init: any) => {
      asked.push([url.split('/').pop(), JSON.parse(init.body)]);
      return {
        status: 200,
        json: async () =>
          url.endsWith('auth.test')
            ? { ok: true, user_id: 'UBOT' }
            : url.endsWith('history')
              ? historyFails
                ? { ok: false, error: 'ratelimited' }
                : { ok: true, messages: [] }
              : { ok: true, url: 'wss://x' },
      };
    },
  });
  const molly: any = ((await w.handlers.get('molly:state')!()).value as any).bots[0];
  await w.handlers.get('molly:slackConnect')!(molly.id, {
    appToken: 'xapp-1-A1-1-abcdefgh',
    botToken: 'xoxb-1-2-abcdefghij',
    ownerId: 'UOWN',
  });
  w.store.asks.add({
    id: 'a0',
    botId: molly.id,
    source: 'slack',
    externalId: 'D9:1.0',
    threadKey: 'D9',
    actor: 'U2',
    text: 'w',
    replyTo: { channel: 'D9', thread: null },
    status: 'observed',
  });
  w.store.asks.add({
    id: 'a1',
    botId: molly.id,
    source: 'slack',
    externalId: 'D9:100.5',
    threadKey: 'D9',
    actor: 'U2',
    text: 'x',
    replyTo: { channel: 'D9', thread: null },
    status: 'observed',
  });
  w.store.asks.add({
    id: 'a2',
    botId: molly.id,
    source: 'slack',
    externalId: 'D9:50.1',
    threadKey: 'D9',
    actor: 'U2',
    text: 'y',
    replyTo: { channel: 'D9', thread: null },
    status: 'observed',
  });
  w.store.asks.add({
    id: 'a3',
    botId: molly.id,
    source: 'slack',
    externalId: 'C1:7',
    threadKey: 'C1:7',
    actor: 'U2',
    text: 'z',
    replyTo: { channel: 'C1', thread: '7' },
    status: 'observed',
  });
  w.store.asks.add({
    id: 'a4',
    botId: molly.id,
    source: 'github',
    externalId: 'g',
    threadKey: 't',
    actor: 'a',
    text: 'q',
    replyTo: {},
    status: 'observed',
  });
  sockets.at(-1).close();
  timers.at(-1)();
  await new Promise((r) => setTimeout(r, 0));
  sockets.at(-1).emit({ type: 'hello' });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(
    asked.filter(([m]) => m === 'conversations.history').map(([, b]) => b),
    [{ channel: 'D9', oldest: '100.5', limit: 50 }],
  );
  // a live direct message goes to the intake as a Slack request
  await w.handlers.get('molly:settings')!(molly.id, { asks: { mode: 'observe' } });
  sockets.at(-1).emit({
    type: 'events_api',
    envelope_id: 'e1',
    payload: { event: { type: 'message', channel_type: 'im', channel: 'D9', user: 'UOWN', text: 'hello', ts: '200.1' } },
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.store.asks.list(molly.id, 200).find((a: any) => a.externalId === 'D9:200.1')?.status, 'observed');
  // a catch-up that Slack refuses is noted, and the connection stays
  historyFails = true;
  sockets.at(-1).close();
  timers.at(-1)();
  await new Promise((r) => setTimeout(r, 0));
  sockets.at(-1).emit({ type: 'hello' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(asked.filter(([m]) => m === 'conversations.history').length, 2);
  assert.ok(recentIgnored().some((e: any) => e.context === "keep a bot's Slack connection" && /ratelimited/.test(e.message)));
  assert.equal(((await w.handlers.get('molly:state')!()).value as any).bots[0].slack.connected, true);
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});
