// A bot's own Slack app: the manifest and create link, token shapes, what a Socket Mode event becomes; the connection that checks and seals its tokens, acknowledges each envelope, hands requests to the intake at once, comes back after a drop and catches up direct messages; and replies posted as the bot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { slackManifest, createAppUrl, isAppToken, isBotToken, isMemberId, slackEvent, SLACK_SCOPES } from '../shared/molly/slack.mjs';

const require = createRequire(import.meta.url);
const { createSlackAsks, RETRY_MS, RETRY_MAX_MS } = require('../electron/molly/asks/slack.cjs');

test('the manifest asks for Socket Mode, mentions and direct messages, and the link carries it', () => {
  const m = slackManifest({ name: 'Molly', purpose: 'Your coding work' });
  assert.equal(m.display_information.name, 'Molly');
  assert.equal(m.settings.socket_mode_enabled, true);
  assert.deepEqual(m.settings.event_subscriptions.bot_events, ['app_mention', 'message.im']);
  assert.deepEqual(m.oauth_config.scopes.bot, [...SLACK_SCOPES]);
  assert.equal(slackManifest({ name: '  ', purpose: '' }).display_information.name, 'Bot');
  assert.equal(slackManifest({ name: null as never, purpose: null as never }).display_information.description, 'A MoPilot bot');
  assert.equal(slackManifest({ name: 'x'.repeat(50), purpose: 'p' }).display_information.name.length, 35);
  const url = createAppUrl(m);
  assert.match(url, /^https:\/\/api\.slack\.com\/apps\?new_app=1&manifest_json=/);
  assert.deepEqual(JSON.parse(decodeURIComponent(url.split('manifest_json=')[1])), m);
});

test('token and member ID shapes', () => {
  assert.equal(isAppToken('xapp-1-A0-123-abcdef'), true);
  assert.equal(isAppToken('xoxb-123-abcdefghij'), false);
  assert.equal(isBotToken(' xoxb-123-abcdefghij '), true);
  assert.equal(isBotToken(5 as never), false);
  assert.equal(isMemberId('U012ABC'), true);
  assert.equal(isMemberId('alice'), false);
});

test('a channel mention is answered in its thread; a direct message is one conversation per DM; anything else is not a request', () => {
  const who = { botUserId: 'UBOT', ownerId: 'UOWN' };
  const mention = slackEvent({ event: { type: 'app_mention', user: 'UOWN', text: '<@UBOT> hi', channel: 'C1', ts: '100.5' } }, who);
  assert.deepEqual(mention, {
    externalId: 'C1:100.5',
    threadKey: 'C1:100.5',
    threadUrl: null,
    actor: 'UOWN',
    isBot: false,
    isOwner: true,
    text: '<@UBOT> hi',
    at: 100500,
    replyTo: { channel: 'C1', thread: '100.5' },
  });
  const inThread = slackEvent({ event: { type: 'app_mention', user: 'U2', text: 'x', channel: 'C1', ts: '101', thread_ts: '100.5' } }, who);
  assert.equal(inThread?.threadKey, 'C1:100.5');
  assert.equal(inThread?.isOwner, false);
  const dm = slackEvent(
    { event: { type: 'message', channel_type: 'im', user: 'U2', text: 'hey', channel: 'D1', ts: 'x' } },
    { botUserId: null, ownerId: null },
  );
  assert.equal(dm?.threadKey, 'D1');
  assert.deepEqual(dm?.replyTo, { channel: 'D1', thread: null });
  assert.equal(dm?.at, 0);
  assert.equal(
    slackEvent({ event: { type: 'message', channel_type: 'im', user: 'U2', text: 'x', channel: 'D1', ts: '2', thread_ts: '1' } }, who)
      ?.threadKey,
    'D1:1',
  );
  for (const e of [
    { type: 'message', channel_type: 'channel', user: 'U2', text: 'x', channel: 'C1', ts: '1' },
    { type: 'app_mention', user: 'UBOT', text: 'x', channel: 'C1', ts: '1' },
    { type: 'app_mention', user: 'U2', text: 'x', channel: 'C1', ts: '1', bot_id: 'B1' },
    { type: 'message', channel_type: 'im', user: 'U2', text: 'x', channel: 'D1', ts: '1', subtype: 'message_changed' },
    { type: 'app_mention', text: 'x', channel: 'C1' },
  ])
    assert.equal(slackEvent({ event: e }, who), null);
  assert.equal(slackEvent(null, who), null);
  assert.equal(slackEvent({ event: 'x' }, who), null);
});

class FakeSocket {
  static all: FakeSocket[] = [];
  sent: string[] = [];
  listeners: Record<string, ((e: any) => void)[]> = {};
  closed = false;
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.all.push(this);
  }
  addEventListener(type: string, fn: (e: any) => void) {
    (this.listeners[type] ??= []).push(fn);
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.closed = true;
    for (const fn of this.listeners.close ?? []) fn({});
  }
  emit(data: any) {
    for (const fn of this.listeners.message ?? []) fn({ data: typeof data === 'string' ? data : JSON.stringify(data) });
  }
}

function world(answers: Record<string, any> = {}) {
  FakeSocket.all = [];
  const settings = new Map<string, string>();
  const calls: any[] = [];
  const pushed: any[] = [];
  const timers: any[] = [];
  const errors: Error[] = [];
  const seen: string[] = [];
  const fetch = async (url: string, init: any) => {
    const method = url.replace('https://slack.com/api/', '');
    calls.push({ method, auth: init.headers.authorization, body: JSON.parse(init.body) });
    const a = answers[method] ?? { ok: true };
    if (a === 'http')
      return {
        status: 500,
        json: async () => {
          throw new Error('not json');
        },
      };
    return { status: 200, json: async () => (typeof a === 'function' ? a(JSON.parse(init.body)) : a) };
  };
  const slack = createSlackAsks({
    fetch,
    WebSocket: FakeSocket,
    store: () => ({ setting: { get: (k: string) => settings.get(k) ?? null, set: (k: string, v: string) => settings.set(k, v) } }),
    seal: (t: string) => `sealed:${t}`,
    unseal: (t: string) => {
      if (!t.startsWith('sealed:')) throw new Error('bad seal');
      return t.slice(7);
    },
    push: async (e: any) => {
      pushed.push(e);
      if (e.text === 'boom') throw new Error('intake failed');
    },
    onError: (e: Error) => errors.push(e),
    // what the bot's page reads each time it is told
    onChange: () => seen.push(JSON.stringify(slack.status('b1'))),
    missed: (botId: string) => (botId === 'b1' ? [{ channel: 'D1', oldest: '50' }] : []),
    setTimer: (fn: () => void, ms: number) => {
      const t = { fn, ms, unref() {} };
      timers.push(t);
      return t;
    },
    clearTimer: () => {},
  });
  return { slack, settings, calls, pushed, timers, errors, seen };
}

const TOKENS = { appToken: 'xapp-1-A1-1-abcdefgh', botToken: 'xoxb-1-2-abcdefghij', ownerId: 'UOWN' };

test('connect checks every token shape and the bot token with Slack, seals them, and opens the connection', async () => {
  const w = world({ 'auth.test': { ok: true, user_id: 'UBOT', team: 'Acme' }, 'apps.connections.open': { ok: true, url: 'wss://x' } });
  await assert.rejects(w.slack.connect('b1', { ...TOKENS, appToken: 'nope' }), /app-level token/);
  await assert.rejects(w.slack.connect('b1', { ...TOKENS, botToken: 'nope' }), /bot token/);
  await assert.rejects(w.slack.connect('b1', { ...TOKENS, ownerId: 'me' }), /member ID/);
  await assert.rejects(w.slack.connect('b1'), /app-level token/);
  const status = await w.slack.connect('b1', TOKENS);
  assert.deepEqual(status, { set: true, connected: false, team: 'Acme', error: null });
  assert.equal(w.calls[0].auth, `Bearer ${TOKENS.botToken}`);
  assert.equal(w.calls[1].auth, `Bearer ${TOKENS.appToken}`);
  assert.match(w.settings.get('slack:b1')!, /^sealed:\{/);
  const ws = FakeSocket.all[0];
  assert.equal(ws.url, 'wss://x');
  ws.emit({ type: 'hello' });
  assert.equal(w.slack.status('b1').connected, true);
  assert.equal(w.slack.name, 'slack');
  assert.equal(w.slack.postsAsBot, true);
});

test("the bot's page is told each time its connection is another one, and not when nothing changed", async () => {
  const w = world({ 'auth.test': { ok: true, team: 'Acme' }, 'apps.connections.open': { ok: true, url: 'wss://x' } });
  const told = () => w.seen.splice(0).map((s) => JSON.parse(s));
  const at = (set: boolean, connected: boolean, error: string | null = null) => ({ set, connected, team: set ? 'Acme' : null, error });
  await w.slack.connect('b1', TOKENS);
  assert.deepEqual(told(), [at(true, false)]);
  FakeSocket.all[0].emit({ type: 'hello' });
  FakeSocket.all[0].emit({ type: 'hello' });
  assert.deepEqual(told(), [at(true, true)]);
  FakeSocket.all[0].close();
  assert.deepEqual(told(), [at(true, false)]);
  w.slack.disconnect('b1');
  assert.deepEqual(told(), [at(false, false)]);
  const refused = world({ 'auth.test': { ok: true, team: 'Acme' }, 'apps.connections.open': { ok: false, error: 'invalid_auth' } });
  await refused.slack.connect('b1', TOKENS);
  const [first, ...rest] = refused.seen.map((s) => JSON.parse(s));
  assert.equal(first.connected, false);
  assert.match(first.error, /invalid_auth/);
  assert.equal(rest.length, 1, 'saved, with why it is not connected');
});

test('each envelope is acknowledged; a request goes to the intake at once with its bot; a bad frame is skipped', async () => {
  const w = world({ 'auth.test': { ok: true, user_id: 'UBOT' }, 'apps.connections.open': { ok: true, url: 'wss://x' } });
  await w.slack.connect('b1', TOKENS);
  const ws = FakeSocket.all[0];
  ws.emit('not json');
  ws.emit({
    envelope_id: 'e1',
    type: 'events_api',
    payload: { event: { type: 'app_mention', user: 'UOWN', text: '<@UBOT> fix it', channel: 'C1', ts: '1' } },
  });
  ws.emit({
    envelope_id: 'e2',
    type: 'events_api',
    payload: { event: { type: 'app_mention', user: 'UBOT', text: 'me', channel: 'C1', ts: '2' } },
  });
  ws.emit({
    envelope_id: 'e3',
    type: 'events_api',
    payload: { event: { type: 'app_mention', user: 'U2', text: 'boom', channel: 'C1', ts: '3' } },
  });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(ws.sent, ['{"envelope_id":"e1"}', '{"envelope_id":"e2"}', '{"envelope_id":"e3"}']);
  assert.deepEqual(
    w.pushed.map((e) => [e.botId, e.text, e.isOwner]),
    [
      ['b1', '<@UBOT> fix it', true],
      ['b1', 'boom', false],
    ],
  );
  assert.match(w.errors.at(-1)!.message, /intake failed/);
});

test('a dropped connection comes back with growing waits and catches up direct messages once', async () => {
  let history: any = {
    ok: true,
    messages: [
      { type: 'message', user: 'U2', text: 'later', ts: '60' },
      { type: 'message', user: 'U2', text: 'sooner', ts: '55' },
    ],
  };
  const w = world({
    'auth.test': { ok: true, user_id: 'UBOT' },
    'apps.connections.open': { ok: true, url: 'wss://x' },
    'conversations.history': () => history,
  });
  await w.slack.connect('b1', TOKENS);
  // a timer's work starts the reopen; give its reads a turn to finish
  const fire = async () => {
    w.timers.at(-1).fn();
    await new Promise((r) => setTimeout(r, 0));
  };
  FakeSocket.all[0].emit({ type: 'disconnect' });
  assert.equal(w.timers.at(-1).ms, RETRY_MS);
  await fire();
  const second = FakeSocket.all[1];
  second.emit({ type: 'hello' });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(
    w.pushed.map((e) => e.text),
    ['sooner', 'later'],
  );
  assert.deepEqual(w.calls.find((c) => c.method === 'conversations.history').body, { channel: 'D1', oldest: '50', limit: 50 });
  // a close from an old socket changes nothing
  FakeSocket.all[0].close();
  // the waits grow and stop growing
  second.close();
  second.close();
  history = { ok: true };
  for (let i = 0; i < 10; i++) {
    await fire();
    FakeSocket.all.at(-1)!.close();
  }
  assert.equal(w.timers.at(-1).ms, RETRY_MAX_MS);
  FakeSocket.all.at(-1)!.emit({ type: 'hello' });
  await new Promise((r) => setImmediate(r));
});

test('a connection Slack refuses retries and says why; a saved seal that cannot be read is no connection', async () => {
  const w = world({ 'auth.test': { ok: true }, 'apps.connections.open': { ok: false, error: 'invalid_auth' } });
  await w.slack.connect('b1', TOKENS);
  assert.deepEqual(w.slack.status('b1'), { set: true, connected: false, team: null, error: 'Slack apps.connections.open: invalid_auth.' });
  assert.equal(w.timers.length, 1);
  w.settings.set('slack:b2', 'garbage');
  assert.equal(w.slack.status('b2').set, false);
  assert.match(w.errors.at(-1)!.message, /bad seal/);
  await w.slack.open('b3');
  assert.equal(FakeSocket.all.length, 0);
  const http = world({ 'auth.test': 'http' });
  await assert.rejects(http.slack.connect('b1', TOKENS), /Slack auth\.test: HTTP 500/);
  const silent = world({ 'auth.test': {} });
  await assert.rejects(silent.slack.connect('b1', TOKENS), /Slack auth\.test: failed/);
});

test('startAll opens saved connections once, stopAll and disconnect close them; replies post as the bot in the thread', async () => {
  const w = world({
    'auth.test': { ok: true, team: 'Acme' },
    'apps.connections.open': { ok: true, url: 'wss://x' },
    'chat.postMessage': { ok: true, ts: '9.9' },
  });
  await w.slack.connect('b1', TOKENS);
  await w.slack.startAll(['b1', 'b2']);
  assert.equal(FakeSocket.all.length, 1, 'already open, and b2 has nothing saved');
  w.slack.stopAll();
  assert.equal(FakeSocket.all[0].closed, true);
  assert.equal(w.timers.length, 0, 'a close we asked for does not retry');
  await w.slack.startAll(['b1']);
  assert.equal(FakeSocket.all.length, 2);
  assert.deepEqual(await w.slack.reply({ botId: 'b1', replyTo: { channel: 'C1', thread: '1.5' } }, 'On it'), { url: null, ts: '9.9' });
  assert.deepEqual(w.calls.at(-1), {
    method: 'chat.postMessage',
    auth: `Bearer ${TOKENS.botToken}`,
    body: { channel: 'C1', text: 'On it', thread_ts: '1.5' },
  });
  await w.slack.reply({ botId: 'b1', replyTo: { channel: 'D1', thread: null } }, 'hi');
  assert.deepEqual(w.calls.at(-1).body, { channel: 'D1', text: 'hi' });
  await assert.rejects(w.slack.reply({ botId: 'b1', replyTo: {} }, 'x'), /no Slack thread/);
  await assert.rejects(w.slack.reply({ botId: 'b1' }, 'x'), /no Slack thread/);
  assert.deepEqual(w.slack.disconnect('b1'), { set: false, connected: false, team: null, error: null });
  await assert.rejects(w.slack.reply({ botId: 'b1', replyTo: { channel: 'C1' } }, 'x'), /no Slack connection/);
  const noTs = world({ 'chat.postMessage': { ok: true } });
  noTs.settings.set('slack:b1', `sealed:${JSON.stringify({ botToken: 'x' })}`);
  assert.deepEqual(await noTs.slack.reply({ botId: 'b1', replyTo: { channel: 'C1' } }, 'x'), { url: null, ts: null });
});

test('a store that is closed reads as nothing saved', () => {
  const slack = createSlackAsks({
    fetch: async () => ({}),
    WebSocket: FakeSocket,
    store: () => null,
    seal: (t: string) => t,
    unseal: (t: string) => t,
    push: async () => {},
    onError: () => {},
  });
  assert.deepEqual(slack.status('b1'), { set: false, connected: false, team: null, error: null });
  assert.deepEqual(slack.disconnect('b1'), { set: false, connected: false, team: null, error: null });
});

test('a connection stopped while it was opening does not try again; without a catch-up list a reconnect reads nothing', async () => {
  let release: (v: any) => void = () => {};
  const timers: any[] = [];
  const calls: string[] = [];
  const settings = new Map<string, string>([
    ['slack:b1', `sealed:${JSON.stringify({ appToken: 'xapp', botToken: 'xoxb', ownerId: 'U1', botUserId: null })}`],
  ]);
  let answer: any = () => new Promise((r) => (release = r));
  const slack = createSlackAsks({
    fetch: async (url: string) => (calls.push(url), { status: 200, json: async () => answer() }),
    WebSocket: FakeSocket,
    store: () => ({ setting: { get: (k: string) => settings.get(k) ?? null, set: (k: string, v: string) => settings.set(k, v) } }),
    seal: (t: string) => `sealed:${t}`,
    unseal: (t: string) => t.slice(7),
    push: async () => {},
    onError: () => {},
    setTimer: (fn: () => void) => (timers.push(fn), { unref() {} }),
    clearTimer: () => {},
  });
  FakeSocket.all = [];
  const opening = slack.open('b1');
  // the open is waiting on Slack's answer when it is stopped
  await new Promise((r) => setTimeout(r, 0));
  slack.stopAll();
  release({ ok: false, error: 'invalid_auth' });
  await opening;
  assert.equal(timers.length, 0, 'stopped: no retry');
  answer = async () => ({ ok: true, url: 'wss://x' });
  await slack.open('b1');
  const ws = FakeSocket.all.at(-1)!;
  ws.close();
  timers.at(-1)();
  await new Promise((r) => setTimeout(r, 0));
  FakeSocket.all.at(-1)!.emit({ type: 'hello' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(
    calls.some((u) => u.endsWith('conversations.history')),
    false,
  );
});
