// A usage limit that a basic harness retries in silence (opencode: no update and no prompt result, its errors on stderr)
// would hold the prompt until the limit resets: the host ends that turn as the limit, so the chat's limit handling runs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transcriptFixture } from './support/transcript-fixture.ts';
import { acpFixtureStop } from './support/acp-fixture-stop.mjs';

const require = createRequire(import.meta.url);
const acp = require('../electron/harness/acp.cjs');
const { ItemsLog } = require('../electron/platform/chats.cjs');
const pty = require('../electron/platform/pty.cjs');
const { SessionStore } = require('../electron/session/state.cjs');
const { ChatController } = require('../electron/session/controller.cjs');
const { watchProviderErrors, providerRecovered, stopRun, RATE_LIMIT_STOP_MS } = require('../electron/harness/acp/providerErrors.cjs');
const opencode = require('../electron/harness/quirks/opencode.cjs');
const { acpStop, isLimitError, isHardLimitError } = await import('../shared/acpStop.mjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = path.join(ROOT, 'tests/fixtures/fake-acp-agent.mjs');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sage-acp-limit-')));
const fixture = transcriptFixture(dir);
after(() => fixture.cleanup());

function setup(o: { rateLimitStopMs?: number } = {}) {
  const items = fixture.own(new ItemsLog(path.join(dir, `threads-${Math.random().toString(36).slice(2)}`)));
  const log = path.join(dir, `agent-${Math.random().toString(36).slice(2)}.jsonl`);
  const events: any[] = [];
  const host = new acp.AcpHost({
    items,
    quirks: (id: string) =>
      id === 'fake'
        ? {
            label: 'Fake',
            args: [AGENT],
            env: { FAKE_ACP_LOG: log, FAKE_ACP_STATE: path.join(dir, 'state') },
            providerError: opencode.providerError,
          }
        : null,
    ids: ['fake'],
    resolveBin: () => process.execPath,
    env: () => process.env,
    pty,
    cwd: dir,
    cancelRetryMs: 50,
    cancelForceMs: 2000,
  });
  // how long a rate limit may hold a prompt (acp/providerErrors.cjs; its default otherwise)
  if (o.rateLimitStopMs) host.rateLimitStopMs = o.rateLimitStopMs;
  fixture.stopWith(acpFixtureStop(host));
  host.on('event', (e: any) => events.push(e));
  const cancels = () =>
    fs.existsSync(log)
      ? fs
          .readFileSync(log, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l))
          .filter((l: any) => l.kind === 'in' && l.msg.method === 'session/cancel').length
      : 0;
  return { host, events, items, cancels };
}
const until = async (fn: () => any, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};
const text = (t: string) => ({ cwd: dir, blocks: [{ type: 'text', text: t }], display: [{ type: 'text', text: t, text_elements: [] }] });

/** A ChatController with one chat on the fake ACP harness, fed the host's own events, and the chats it saw hit a limit. */
function controller(key: string) {
  const state = new SessionStore();
  const nativeId = key.split(':')[2];
  const rec = { id: nativeId, segments: [{ kind: 'acp:fake', nativeId }] };
  const limits: string[] = [];
  const said: any[] = [];
  const c = new ChatController({
    state,
    chats: { record: () => rec, records: new Map([[nativeId, rec]]) },
    codex: {},
    claudeTurns: {},
    acpTurns: {},
    acp: { send: async () => true, cancel: () => true },
    notify: (kind: string, chatId: string, o: any) => said.push([kind, chatId, o.body]),
    onLimit: (chatId: string) => limits.push(chatId),
  });
  state.patch(nativeId, { plan: false });
  return { c, limits, said };
}

const LIMIT = 'Weekly usage limit reached. Resets in 3 days. To continue using this model now, enable usage from your available balance';

test('a usage limit the harness retries in silence ends the turn as that limit: cancelled there, failed here, onLimit fires', async () => {
  const { host, events, items, cancels } = setup();
  const key = 'acp:fake:hard';
  const { c, limits, said } = controller(key);
  host.on('event', (e: any) => c.onAcpEvent(e));
  const { turnId } = await host.send(key, text(`PROVIDERFAIL "AI_APICallError: ${LIMIT}"`), { uuid: 'h1' });
  const end = await until(() => events.find((e) => e.kind === 'turnEnd'));
  // the harness was asked to stop, and the turn ended failed with the limit's words, not as a Stop
  assert.equal(cancels(), 1);
  assert.deepEqual(
    { stopReason: end.stopReason, error: end.error, providerError: end.providerError, turnId: end.turnId },
    { stopReason: 'error', error: LIMIT, providerError: LIMIT, turnId },
  );
  assert.deepEqual(limits, ['hard']);
  assert.match(said.at(-1)[2], /^The harness reached its usage limit \(Weekly usage limit reached/);
  // the chat's note, live and on replay, is the limit note
  const stop = acpStop(end.stopReason, end.error, end.providerError);
  assert.equal(stop.status, 'failed');
  assert.equal(stop.note?.kind, 'limit');
  const rec = (await items.readAsync(key)).find((r: any) => r.t === 'end');
  assert.deepEqual([rec.stopReason, rec.error], ['error', LIMIT]);
  // the session is free for the next message (the resume after the reset)
  assert.equal(host.chats.get(key).prompting, null);
});

test('a rate limit counts once it has held the prompt for the window with no progress', async () => {
  const { host, events, cancels } = setup({ rateLimitStopMs: 150 });
  const key = 'acp:fake:rate';
  const { c, limits } = controller(key);
  host.on('event', (e: any) => c.onAcpEvent(e));
  const started = Date.now();
  await host.send(key, text('PROVIDERFAIL'), { uuid: 'r1' });
  await until(() => events.find((e) => e.kind === 'providerError'));
  // inside the window it only retries
  assert.equal(
    events.some((e) => e.kind === 'turnEnd'),
    false,
  );
  const end = await until(() => events.find((e) => e.kind === 'turnEnd'));
  assert.ok(Date.now() - started >= 140, 'not before the window');
  assert.deepEqual([end.stopReason, end.error], ['error', 'Rate limit exceeded']);
  assert.equal(cancels(), 1);
  assert.deepEqual(limits, ['rate']);
});

test('a rate limit the harness recovers from leaves the turn running, past the window', async () => {
  const { host, events, cancels } = setup({ rateLimitStopMs: 150 });
  const key = 'acp:fake:recover';
  // failing, then 50ms later a reply that holds (SLOW) until Stop
  const { turnId } = await host.send(key, text('PROVIDERFAIL SLOW'), { uuid: 'v1' });
  await until(() => events.find((e) => e.kind === 'update' && e.turnId === turnId));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(
    events.some((e) => e.kind === 'turnEnd'),
    false,
  );
  assert.equal(cancels(), 0);
  host.cancel(key);
  const end = await until(() => events.find((e) => e.kind === 'turnEnd'));
  assert.equal(end.stopReason, 'cancelled');
});

test('a provider error that is no limit only retries; the user’s Stop stays a Stop and reaches no limit handling', async () => {
  const { host, events, cancels } = setup({ rateLimitStopMs: 50 });
  const key = 'acp:fake:other';
  const { c, limits } = controller(key);
  host.on('event', (e: any) => c.onAcpEvent(e));
  await host.send(key, text('PROVIDERFAIL "ProviderHeaderTimeoutError: no headers in 300s"'), { uuid: 'o1' });
  await until(() => events.find((e) => e.kind === 'providerError'));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(
    events.some((e) => e.kind === 'turnEnd'),
    false,
  );
  assert.equal(cancels(), 0);
  host.cancel(key);
  const end = await until(() => events.find((e) => e.kind === 'turnEnd'));
  assert.deepEqual([end.stopReason, end.error, end.providerError], ['cancelled', null, 'no headers in 300s']);
  assert.deepEqual(limits, []);

  // Stopped inside a rate limit's window: a Stop, and the window that ends later does nothing
  const key2 = 'acp:fake:stopped';
  const two = controller(key2);
  host.on('event', (e: any) => two.c.onAcpEvent(e));
  await host.send(key2, text('PROVIDERFAIL'), { uuid: 'o2' });
  await until(() => events.find((e) => e.kind === 'providerError' && e.key === key2));
  host.cancel(key2);
  const end2 = await until(() => events.find((e) => e.kind === 'turnEnd' && e.key === key2));
  assert.equal(end2.stopReason, 'cancelled');
  assert.equal(acpStop(end2.stopReason, end2.error, end2.providerError).status, 'interrupted');
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(two.limits, []);
  assert.equal(events.filter((e) => e.kind === 'turnEnd' && e.key === key2).length, 1);
});

test('watchProviderErrors: the limit stop asks the host once, keeps the latest limit words, and skips a gone or stopped prompt', () => {
  const agent = new EventEmitter();
  const chat: any = { key: 'acp:o:a', agent, prompting: null };
  const cancelled: string[] = [];
  const host: any = {
    chats: new Map([[chat.key, chat]]),
    chatOf: () => chat,
    emitEvent: () => {},
    cancel: (key: string) => (cancelled.push(key), (chat.prompting.cancelled = true)),
    rateLimitStopMs: 10_000,
  };
  watchProviderErrors(host, agent, (l: string) => ({ sessionId: 's', text: l }));
  // a rate limit arms one window; another while it runs does not arm a second
  chat.prompting = { turnId: 't1' };
  agent.emit('stderr', 'Too many requests\nRate limit exceeded\n');
  const first = chat.prompting.limitTimer;
  assert.ok(first);
  // a hard limit while the window runs stops at once, with its own words
  agent.emit('stderr', 'Subscription quota exceeded. Retry in 2 hours.\n');
  assert.deepEqual(cancelled, ['acp:o:a']);
  assert.equal(chat.prompting.limitStop, 'Subscription quota exceeded. Retry in 2 hours.');
  assert.equal(chat.prompting.limitTimer, null);
  // a stopped prompt takes no more
  agent.emit('stderr', 'usage limit reached\n');
  assert.equal(cancelled.length, 1);

  // progress clears the window; a run without one is nothing to clear
  chat.prompting = { turnId: 't2' };
  agent.emit('stderr', 'Rate limit exceeded\n');
  assert.ok(chat.prompting.limitTimer);
  providerRecovered(chat.prompting);
  assert.equal(chat.prompting.limitTimer, null);
  providerRecovered(chat.prompting);
  providerRecovered(null);
  assert.equal(RATE_LIMIT_STOP_MS, 120_000);
});

test('the window stops only the prompt that armed it, while it still runs here', async () => {
  const agent = new EventEmitter();
  const chat: any = { key: 'acp:o:w', agent, prompting: null };
  const cancelled: string[] = [];
  const host: any = {
    chats: new Map([[chat.key, chat]]),
    chatOf: () => chat,
    emitEvent: () => {},
    cancel: (key: string) => (cancelled.push(key), (chat.prompting.cancelled = true)),
    rateLimitStopMs: 20,
  };
  watchProviderErrors(host, agent, (l: string) => ({ sessionId: 's', text: l }));
  const wait = () => new Promise((r) => setTimeout(r, 50));
  // a later non-limit failure keeps the first limit's words
  chat.prompting = { turnId: 'a' };
  agent.emit('stderr', 'Rate limit exceeded\nOverloaded\n');
  await wait();
  assert.equal(chat.prompting.limitStop, 'Rate limit exceeded');
  assert.deepEqual(cancelled, ['acp:o:w']);
  // the prompt ended (another one runs now): its window does nothing
  chat.prompting = { turnId: 'b' };
  agent.emit('stderr', 'Rate limit exceeded\n');
  chat.prompting = { turnId: 'c' };
  await wait();
  assert.equal(cancelled.length, 1);
  // the chat closed meanwhile
  agent.emit('stderr', 'Rate limit exceeded\n');
  host.chats.delete(chat.key);
  await wait();
  assert.equal(cancelled.length, 1);
  assert.equal(chat.prompting.limitStop, undefined);
});

test('finish: a prompt stopped at its limit ends failed with the limit however the agent answers, forced or not', () => {
  const { host, events } = setup();
  const chat: any = { key: 'acp:fake:f', prompting: null };
  host.chats.set(chat.key, chat);
  chat.prompting = { turnId: 't1', cancelled: true, limitStop: LIMIT, providerError: LIMIT };
  host.finish(chat, 'cancelled', null);
  assert.deepEqual([events.at(-1).stopReason, events.at(-1).error], ['error', LIMIT]);
  chat.prompting = { turnId: 't2', cancelled: true, limitStop: LIMIT };
  host.finish(chat, 'error', 'Fake did not stop when asked.', chat.prompting, { forced: true });
  assert.deepEqual([events.at(-1).stopReason, events.at(-1).error], ['error', LIMIT]);
  // a reply that finished anyway, as the limit stopped it, is the reply
  chat.prompting = { turnId: 't2b', cancelled: true, limitStop: LIMIT };
  host.finish(chat, 'end_turn', null);
  assert.deepEqual([events.at(-1).stopReason, events.at(-1).error], ['end_turn', null]);
  // a plain Stop is still a Stop
  chat.prompting = { turnId: 't3', cancelled: true };
  host.finish(chat, 'cancelled', null);
  assert.deepEqual([events.at(-1).stopReason, events.at(-1).error], ['cancelled', null]);
  // a Stop after the limit's own (the user's, while the agent was still stopping) ends the turn as a Stop
  const run: any = { turnId: 't4' };
  stopRun(run);
  run.limitStop = LIMIT;
  stopRun(run);
  assert.deepEqual([run.cancelled, run.limitStop], [true, undefined]);
  chat.prompting = run;
  host.finish(chat, 'cancelled', null);
  assert.deepEqual([events.at(-1).stopReason, events.at(-1).error], ['cancelled', null]);
});

test('limit wording: hard limits and rate limits, and the spending limit opencode Zen words', () => {
  for (const t of [
    LIMIT,
    '5-hour usage limit reached. Resets in 2 hours.',
    'Subscription quota exceeded. Retry in 4 hours.',
    'You have reached your monthly spending limit of $20. Manage your limits here: https://opencode.ai/x',
    'Your workspace has reached its monthly spending limit of $50.',
    'Insufficient balance. Manage your billing here: https://opencode.ai/x',
    'quota exhausted',
  ]) {
    assert.equal(isHardLimitError(t), true, t);
    assert.equal(isLimitError(t), true, t);
  }
  for (const t of ['Rate limit exceeded. Please try again later.', 'Too Many Requests', 'RESOURCE_EXHAUSTED']) {
    assert.equal(isHardLimitError(t), false, t);
    assert.equal(isLimitError(t), true, t);
  }
  for (const t of ['Provider is overloaded', 'no headers in 300s', '', null, 7]) {
    assert.equal(isHardLimitError(t), false, String(t));
    assert.equal(isLimitError(t), false, String(t));
  }
});
