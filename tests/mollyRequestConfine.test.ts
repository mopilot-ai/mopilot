// A bot's request chat is kept apart in its harness too (#6151): the Claude Code adapter takes the rule beside MoMo's, and a harness that can't take it gets no request chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { world } from './support/molly-ipc-world.ts';
import { eventPrompt } from '../shared/molly/events.mjs';

const require = createRequire(import.meta.url);
const { createBotChats } = require('../electron/molly/chats.cjs');
const { confineRequestChats, closeAllButAsk } = require('../electron/molly/requestChats.cjs');
const { apartSetters } = require('../electron/harness/claude/isolation.cjs');
const { createClaudeHarness } = require('../electron/harness/claude/index.cjs');

const records = new Map<string, any>([
  ['ask', { meta: { bot: 'b1', botRole: 'ask' } }],
  ['home', { meta: { bot: 'b1', botRole: 'home' } }],
  ['momo', { meta: {} }],
]);

test('the adapter keeps request chats apart beside MoMo’s, whichever rule comes first', () => {
  for (const momoFirst of [true, false]) {
    const state: any = {};
    const setters = apartSetters(state);
    const momo = (id: string) => id === 'momo';
    const requests = () => {
      assert.equal(confineRequestChats(setters, () => ({ records }))('claude'), true);
    };
    if (momoFirst) setters.setIsolated(momo);
    requests();
    if (!momoFirst) setters.setIsolated(momo);
    assert.deepEqual(
      ['ask', 'momo', 'home', 'unknown'].map((id) => state.isolated(id)),
      [true, true, false, false],
    );
    const apart = () => false;
    assert.equal(setters.setApart(apart), apart);
    assert.equal(state.apart, apart);
  }
  const rule = () => false;
  assert.equal(createClaudeHarness().alsoIsolate(rule), rule, 'the real adapter takes the rule');
});

test('only Claude Code keeps a request chat apart, and nothing does without the adapter', () => {
  const confines = confineRequestChats({ alsoIsolate: () => undefined }, () => null);
  assert.deepEqual(['claude', 'codex', 'acp:opencode'].map(confines), [true, false, false]);
  for (const missing of [undefined, null, {}]) assert.equal(confineRequestChats(missing, () => null)('claude'), false);
  assert.deepEqual(
    closeAllButAsk({}, () => true),
    [],
  );
});

test('the page is told which bots can answer requests', async () => {
  const w = world();
  await w.handlers.get('molly:state')!();
  await w.handlers.get('molly:create')!({ name: 'Claude Bot', harness: 'claude' });
  const state: any = (await w.handlers.get('molly:state')!()).value;
  assert.deepEqual(Object.fromEntries(state.bots.map((b: any) => [b.harness, b.answersRequests])), { codex: false, claude: true });
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('bot chats made with no word on confinement make no request chat and reuse none', () => {
  const chats = { records: new Map<string, any>([['old', { meta: { botApart: true }, segments: [] }]]), isDeleted: () => false };
  const botChats = createBotChats({ chats, chatStarter: {}, controller: {}, root: '/nowhere', fsOps: fs, send: async () => {} });
  assert.equal(botChats.isApart('old'), false, 'a record with no harness segment');
  assert.equal(botChats.isApart('missing'), false);
  return assert.rejects(botChats.open({ id: 'b', slug: 'b', harness: 'claude' }, 'ask'), (e: any) => e.code === 'cannot_confine');
});

test('the page lists what waits for the owner once peer messaging is running', async () => {
  const w = world();
  await w.handlers.get('molly:state')!();
  w.live.peerRuntime = { service: { data: { messages: [] } } };
  const state: any = (await w.handlers.get('molly:state')!()).value;
  assert.deepEqual(state.bots[0].held, []);
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('an event with no title or body still reaches the automation as quoted data', () => {
  const sent = eventPrompt({ prompt: 'Look at it.' }, { source: 'github', event: 'mention' });
  assert.match(sent, /^Look at it\./);
  assert.match(sent, /"title":""/);
  assert.doesNotMatch(sent, /"body"/);
});
