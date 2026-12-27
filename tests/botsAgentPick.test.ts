// The agent of a bot nobody named one for: it is one that can run here, picked as the bot is made and once more as its first chat is made; an agent its owner picked stays; and a bot never gets two Home Chats at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { botsWorld } from './support/botsWorld.ts';

const require = createRequire(import.meta.url);
const { newBotHarness, canRun } = require('../electron/app/newBotHarness.cjs');

/** Main's services with the agents that can run (`runs`), what is known of their usage and the ones the app found. */
function app(o: { runs?: string[]; quota?: Record<string, any>; basics?: any[]; usable?: (kind: string) => Promise<boolean> } = {}) {
  const basics = o.basics ?? [];
  return {
    orchestrator: {
      o: {
        kinds: () => ['codex', 'claude', ...basics.filter((b) => b.state === 'admitted').map((b) => `acp:${b.id}`)],
        usable: o.usable ?? (async (kind: string) => (o.runs ?? []).includes(kind)),
        quota: (kind: string) => o.quota?.[kind] ?? null,
        prefs: () => ({}),
      },
    },
    acpAdmission: { list: () => basics },
  };
}
const opencode = (state = 'admitted') => ({ id: 'opencode', state });
const pick = (live: any, saved?: string) => newBotHarness(live, () => (saved ? { defaultHarness: saved } : undefined));

test('a bot nobody named an agent for runs where a new chat would start, never on one that is not here', async () => {
  // the only agent here is one whose billing cannot be seen: an automatic choice may not spend on it, but it is what new chats run on
  assert.equal(await pick(app({ runs: ['acp:opencode'], basics: [opencode()] })), 'acp:opencode');
  // a subscription with usage left goes first, the default for new chats among equals
  assert.equal(await pick(app({ runs: ['codex', 'claude'] })), 'codex');
  assert.equal(await pick(app({ runs: ['claude', 'acp:opencode'], basics: [opencode()] })), 'claude');
  assert.equal(await pick(app({ runs: ['codex', 'acp:opencode'], basics: [opencode()] }), 'acp:opencode'), 'codex');
  assert.equal(await pick(app({ runs: ['acp:opencode'], basics: [opencode()] }), 'acp:opencode'), 'acp:opencode');
  // out of usage, the default can still run: nothing is spent elsewhere for it
  const spent = { limited: true, payPerUse: null, fraction: 0, units: 0 };
  assert.equal(await pick(app({ runs: ['codex', 'acp:opencode'], basics: [opencode()], quota: { codex: spent } })), 'codex');
});

test('with nothing that can run, or before the app knows, it is the default for new chats', async () => {
  assert.equal(await pick(app()), 'codex');
  assert.equal(await pick(app({ basics: [opencode('checking')] })), 'codex');
  assert.equal(await pick({}, 'claude'), 'claude', 'the orchestrator is not up');
  assert.equal(await pick({ orchestrator: app().orchestrator }), 'codex', 'the agents are not listed yet');
  const broken = app({ usable: async () => Promise.reject(new Error('the check failed')) });
  assert.equal(await pick(broken, 'claude'), 'claude');
  assert.equal(await canRun({}, 'codex'), true);
  assert.equal(await canRun(app({ runs: ['claude'] }), 'codex'), false);
});

/** A world where the app picks `next` for a bot nobody named an agent for, and `runs` can run. */
function world(o: { next?: () => Promise<string>; runs?: string[] } = {}) {
  const asked: string[] = [];
  const w = botsWorld({
    pickAgent: async () => {
      asked.push('pick');
      return o.next ? o.next() : 'acp:opencode';
    },
    agentRuns: async (kind: string) => (o.runs ?? ['acp:opencode']).includes(kind),
  });
  return { ...w, asked };
}
const kindOf = (w: any, chatId: string) => w.records.get(chatId).segments.at(-1).kind;

test('the first bot moves to an agent that can run as its first chat is made, and stays there', async () => {
  const w = world();
  w.service.makeFirst('codex');
  const [molly] = w.service.list();
  assert.equal(molly.harness, 'codex');
  const { chatId } = await w.service.openChat(molly.id, 'home');
  assert.equal(kindOf(w, chatId), 'acp:opencode');
  assert.equal(w.service.bot(molly.id).harness, 'acp:opencode');
  assert.equal(w.service.bot(molly.id).model, null, 'the other agent’s model does not come along');
  // it has a chat now: nothing is picked for it again
  const side = await w.service.openChat(molly.id, 'side');
  assert.equal(kindOf(w, side.chatId), 'acp:opencode');
  assert.deepEqual(w.asked, ['pick']);
});

test('an agent that can run, one its owner picked, or a pick that changes nothing, stays', async () => {
  const runs = world({ runs: ['codex'] });
  runs.service.makeFirst('codex');
  const [first] = runs.service.list();
  assert.equal(kindOf(runs, (await runs.service.openChat(first.id, 'home')).chatId), 'codex');
  assert.deepEqual(runs.asked, []);
  // named as the bot was made, or changed on its Settings
  const own = world();
  const named = own.service.createBot({ name: 'Scout', harness: 'claude' });
  assert.equal(kindOf(own, (await own.service.openChat(named.id, 'home')).chatId), 'claude');
  own.service.makeFirst('codex');
  const changed = world();
  changed.service.makeFirst('codex');
  const [mine] = changed.service.list();
  changed.service.updateBot(mine.id, { harness: 'claude' });
  assert.equal(kindOf(changed, (await changed.service.openChat(mine.id, 'home')).chatId), 'claude');
  assert.deepEqual([...own.asked, ...changed.asked], []);
  const same = world({ next: async () => 'codex' });
  same.service.makeFirst('codex');
  assert.equal(kindOf(same, (await same.service.openChat(same.service.list()[0].id, 'home')).chatId), 'codex');
  assert.deepEqual(same.asked, ['pick']);
});

test('a pick that fails leaves the chat on the agent the bot has, whose own words say why it cannot run', async () => {
  const w = world({ next: async () => Promise.reject(new Error('no list yet')) });
  w.service.makeFirst('codex');
  const [molly] = w.service.list();
  assert.equal(kindOf(w, (await w.service.openChat(molly.id, 'home')).chatId), 'codex');
  assert.equal(w.errors.at(-1)?.message, 'no list yet');
});

test('whoever asks for the Home Chat while it is being made gets that one', async () => {
  const w = world();
  w.service.makeFirst('codex');
  const [molly] = w.service.list();
  const [a, b] = await Promise.all([w.service.openChat(molly.id, 'home'), w.service.openChat(molly.id, 'home')]);
  assert.equal(a.chatId, b.chatId);
  assert.deepEqual([a.created, b.created], [true, false]);
  assert.equal(w.sent.length, 1, 'met once');
  assert.equal(w.service.listChats(molly.id).length, 1);
  assert.equal((await w.service.openChat(molly.id, 'home')).chatId, a.chatId);
});
