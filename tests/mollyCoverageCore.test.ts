// Molly's pure rules, edge branches: malformed meta, blanks, non-string inputs, missing facts and the default harness fallback.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const chat = await import('../shared/molly/chat.mjs');
const context = await import('../shared/molly/context.mjs');
const items = await import('../shared/molly/items.mjs');
const memory = await import('../shared/molly/memory.mjs');
const soul = await import('../shared/molly/soul.mjs');
const waits = await import('../shared/molly/waits.mjs');
const harness = await import('../shared/defaultHarness.mjs');

test('bot meta refuses malformed values', () => {
  for (const meta of [null, undefined, 0, 'bot', [], { bot: 0 }, { bot: {} }]) assert.equal(chat.botOfMeta(meta), null);
  assert.equal(chat.isBotMeta(null), false);
  assert.equal(chat.botRoleOf({ bot: 'b', botRole: 3 }), null);
  assert.equal(chat.botRoleOf(null), null);
  assert.equal(chat.botItemOf(null), null);
  assert.equal(chat.botItemOf({ bot: 'b', botItem: 1.5 }), null);
  assert.deepEqual(chat.botChatMeta({ botId: 'b', role: 'home', item: 0 }), { bot: 'b', botRole: 'home' });
});

test('context falls back for absent fields and a non-string query or block', () => {
  const block = context.botBlock(null as any);
  assert.equal(context.isBotBlock(block), true);
  assert.match(block, /You are your bot/);
  assert.match(block, /This is your chat/);
  assert.match(block, /\(empty\)/);
  assert.equal(context.withoutBotBlock(null), '');
  assert.equal(context.withoutBotBlock('<bot-context>only an opener'), '<bot-context>only an opener');
  assert.equal(context.withoutBotBlock(`${block}\nbody`), 'body');
  assert.equal(context.isBotBlock(''), false);
  assert.equal(context.isBotBlock('<bot-context>\n</bot-context>'), true);
  assert.equal(
    context
      .botBlock({ name: 'A', home: '/h', purpose: null, soul: null, memory: null, items: [null, { status: 'done' }], chatRole: null })
      .includes('No open items'),
    true,
  );
});

test('item validation accepts blanks and non-string lines', () => {
  assert.equal(items.cleanLine(3, 10), null);
  assert.equal(items.cleanBody(3), null);
  assert.equal(items.cleanAsk({ text: 'Q', options: 'A' })!.options.length, 0);
  assert.equal(items.cleanAsk({ text: 'Q', options: ['A'], recommended: -1 })!.recommended, null);
  assert.equal(items.itemBlock({ number: 1, title: 'T', status: 'working' }), 'Item #1: T\nStatus: working');
  assert.equal(items.statusProblem('working', 'nonsense'), 'Unknown status: nonsense');
  assert.equal(items.statusProblem('planned', 'working'), null);
});

test('memory handles blank and non-string inputs', () => {
  assert.equal(memory.factOf(null), null);
  assert.equal(memory.factOf('<!-- hidden -->'), null);
  assert.equal(memory.factOf('* * *'), null);
  assert.equal(memory.factOf('-    '), null);
  assert.equal(memory.factLine(3), `- ${memory.dateOf(Date.now())} 3`);
  assert.throws(() => memory.factLine(null as any), /needs words/);
  assert.deepEqual(memory.forgetFact(null, 'x'), { text: '', removed: null, index: -1 });
  assert.equal(memory.putBackFact('# Memory\n', '- late', -2), '# Memory\n\n- late');
  assert.equal(memory.putBackFact('a\nb', '- late', 1), 'a\n- late\nb');
  assert.match(memory.putBackFact(null as any, '- late'), /- late/);
  assert.deepEqual(memory.missingFacts('', ''), []);
  assert.equal(memory.factsOf('').length, 0);
});

test('soul and first run accept blanks', () => {
  assert.equal(soul.slugOf(null), 'bot');
  assert.throws(() => soul.cleanName(null), /needs a name/);
  assert.equal(soul.cleanPurpose(null), '');
  assert.equal(soul.soulDescription(soul.starterSoul('Molly')), null);
  assert.equal(soul.firstRunText({ name: 'Molly' }).includes('not written a purpose'), true);
});

test('wait times cover blank, upper-case and every phrase', () => {
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);
  assert.throws(() => waits.parseWhen(null as any, now), /Say when/);
  assert.throws(() => waits.parseWhen('in   ', now), /can't read/);
  assert.equal(waits.parseWhen('10M', now), now + 600_000);
  assert.equal(waits.whenText(now + 1_000, now), 'in 0 min');
  assert.equal(waits.whenText(now + 3_600_000, now), 'in 1h');
  assert.equal(waits.whenText(now + 3 * 86_400_000, now), 'in 3d');
});

test('the saved default harness falls back to Codex', () => {
  assert.equal(harness.savedHarnessKind(null), 'codex');
  assert.equal(harness.savedHarnessKind([]), 'codex');
  assert.equal(harness.savedHarnessKind({ defaultHarness: 'auto' }), 'codex');
  assert.equal(harness.savedHarnessKind({ defaultHarness: 'acp:kimi' }), 'acp:kimi');
  assert.equal(harness.savedHarnessKind({ defaultHarness: 'claude' }), 'claude');
  assert.deepEqual(harness.defaultHarnessPatch({ harness: 'claude' }), { set: { defaultHarness: 'claude' }, unset: ['harness'] });
  assert.deepEqual(harness.defaultHarnessPatch({ basicHarness: 'kimi' }), { set: { defaultHarness: 'acp:kimi' }, unset: ['basicHarness'] });
  assert.deepEqual(harness.defaultHarnessPatch({ harness: 'other' }), { set: { defaultHarness: 'codex' }, unset: ['harness'] });
  assert.deepEqual(harness.defaultHarnessPatch({ defaultHarness: 'claude', harness: 'x' }), { set: {}, unset: ['harness'] });
  assert.equal(harness.defaultHarnessPatch(null), null);
  assert.equal(harness.defaultHarnessPatch([]), null);
});
