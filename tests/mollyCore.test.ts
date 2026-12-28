// Molly's pure rules: bot chat tags, SOUL.md and the first run, item shapes and transitions, MEMORY.md edits, wait times, and the <bot-context> block.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const chat = await import('../shared/molly/chat.mjs');
const soul = await import('../shared/molly/soul.mjs');
const items = await import('../shared/molly/items.mjs');
const memory = await import('../shared/molly/memory.mjs');
const waits = await import('../shared/molly/waits.mjs');
const context = await import('../shared/molly/context.mjs');

test('bot chat meta names its bot, role and item only when they are valid', () => {
  const meta = chat.botChatMeta({ botId: 'b1', role: 'worker', item: 3 });
  assert.deepEqual(meta, { bot: 'b1', botRole: 'worker', botItem: 3 });
  assert.equal(chat.botOfMeta(meta), 'b1');
  assert.equal(chat.isBotMeta(meta), true);
  assert.equal(chat.botRoleOf(meta), 'worker');
  assert.equal(chat.botItemOf(meta), 3);
  assert.equal(chat.isOwnChatMeta(meta), true);
  assert.equal(chat.isOwnChatMeta({ momo: 'main' }), true);
  assert.equal(chat.isOwnChatMeta({}), false);
  assert.equal(chat.botOfMeta(null), null);
  assert.equal(chat.botOfMeta({ bot: '' }), null);
  assert.equal(chat.botRoleOf({ bot: 'b1', botRole: 'king' }), null);
  assert.equal(chat.botItemOf({ bot: 'b1', botItem: 0 }), null);
  assert.throws(() => chat.botChatMeta({ botId: '', role: 'home' }), /needs its bot/);
  assert.throws(() => chat.botChatMeta({ botId: 'b1', role: 'king' as any }), /Unknown bot chat role/);
  assert.deepEqual(chat.botChatMeta({ botId: 'b1', role: 'side' }), { bot: 'b1', botRole: 'side' });
});

test('names, slugs, SOUL.md and the first-run message', () => {
  assert.equal(soul.slugOf('  Molly  '), 'molly');
  assert.equal(soul.slugOf('Café Bot!'), 'cafe-bot');
  assert.equal(soul.slugOf('***'), 'bot');
  assert.equal(soul.cleanName('  Scout   Bot '), 'Scout Bot');
  assert.throws(() => soul.cleanName('   '), /needs a name/);
  assert.throws(() => soul.cleanName('x'.repeat(61)), /at most 60/);
  assert.equal(soul.cleanPurpose('  Find   issues '), 'Find issues');
  assert.equal(soul.cleanPurpose(null), '');
  const starter = soul.starterSoul('Molly');
  assert.match(starter, /^# Molly/);
  assert.equal(soul.soulDescription(starter), null);
  assert.equal(soul.soulDescription('# Molly\n\nFinds bugs.\n\nMore.'), 'Finds bugs.');
  assert.equal(soul.soulDescription('# Molly\n'), null);
  assert.match(soul.starterMemory(), /One line per fact/);
  const first = soul.firstRunText({ name: 'Molly', purpose: 'Find bugs' });
  assert.match(first, /Molly was just created/);
  assert.match(first, /Find bugs/);
  assert.match(soul.firstRunText({ name: 'Molly' }), /not written a purpose/);
});

test('item validation, lines and transitions', () => {
  assert.equal(items.itemStatus('needs-you'), 'needs_you');
  assert.equal(items.itemStatus('nope'), null);
  assert.equal(items.isClosed('done'), true);
  assert.equal(items.cleanTitle('  Fix   it '), 'Fix it');
  assert.throws(() => items.cleanTitle(''), /needs a title/);
  assert.throws(() => items.cleanTitle('x'.repeat(121)), /at most 120/);
  assert.equal(items.cleanLine('  ', 10), null);
  assert.equal(items.cleanLine('abcdefghijk', 4), 'abcd');
  assert.equal(items.cleanBody(' x '), 'x');
  assert.equal(items.cleanAsk({ text: '  ' }), null);
  assert.deepEqual(items.cleanAsk({ text: ' Which? ', options: [' A ', 'B', '', 'C', 'D', 'E'], recommended: 1 }), {
    text: 'Which?',
    options: ['A', 'B', 'C', 'D'],
    recommended: 1,
  });
  assert.equal(items.cleanAsk({ text: 'Q', options: ['A'], recommended: 5 })!.recommended, null);
  assert.throws(() => items.cleanAsk({ text: 'x'.repeat(141), options: [] }), /at most 140/);
  const line = items.itemLine({ number: 2, status: 'needs_you', title: 'Ship', doneMeans: 'checks', ask: { text: 'Ready?' } });
  assert.equal(line, '#2 [needs_you] Ship — done means: checks — asks: Ready?');
  const block = items.itemBlock(
    {
      number: 2,
      title: 'Ship',
      status: 'waiting',
      doneMeans: 'checks',
      description: 'The thing',
      ask: { text: 'Ready?', options: ['Yes', 'No'] },
    },
    { links: [{ kind: 'pr', ref: 'u' }], events: [{ line: 'comment: go' }] } as any,
  );
  assert.match(block, /Item #2: Ship/);
  assert.match(block, /Options: Yes \| No/);
  assert.match(block, /- pr: u/);
  assert.match(block, /- comment: go/);
  assert.equal(items.statusProblem('working', 'working'), null);
  assert.equal(items.statusProblem('working', 'nope'), 'Unknown status: nope');
  assert.match(items.statusProblem('done', 'working')!, /not reopened/);
  assert.match(items.statusProblem('done', 'canceled')!, /stays closed/);
  assert.equal(items.statusProblem('working', 'waiting'), null);
});

test('MEMORY.md facts, the loaded lines, forgetting, putting back and restoring', () => {
  const text = '# Memory\n\n- 2026-12-01 Likes small diffs\n* Old note · from: chat\n| table |\n---\n- undated\n';
  assert.deepEqual(memory.factOf('- 2026-12-01 Likes small diffs'), { line: '- ', date: '2026-12-01', text: 'Likes small diffs' });
  assert.deepEqual(memory.factOf('* Old note · from: chat'), { line: '* ', date: null, text: 'Old note', source: 'chat' });
  assert.equal(memory.factOf('# Memory'), null);
  assert.equal(memory.factOf('| table |'), null);
  assert.equal(memory.factOf('---'), null);
  assert.equal(memory.factOf('One line per fact, newest first. Longer notes go in memory/<topic>.md.'), null);
  assert.equal(memory.factsOf(text).length, 3);
  assert.deepEqual(memory.loadedMemory('a\nb\nc', 2), { text: 'a\nb', omitted: 1 });
  assert.deepEqual(memory.loadedMemory('', 2), { text: '', omitted: 0 });
  assert.equal(memory.dateOf(Date.UTC(2026, 11, 2)), '2026-12-02');
  assert.equal(memory.factLine('  a   b ', Date.UTC(2026, 0, 2)), '- 2026-01-02 a b');
  assert.throws(() => memory.factLine('  '), /needs words/);
  const forgotten = memory.forgetFact(text, 'old note');
  assert.equal(forgotten.index, 3);
  assert.equal(forgotten.removed, '* Old note · from: chat');
  assert.doesNotMatch(forgotten.text, /Old note/);
  assert.deepEqual(memory.forgetFact(text, 'nothing'), { text, removed: null, index: -1 });
  // the page's Forget sends the words of the pressed line: a newer line that also contains them stays
  const tea = '# Memory\n- 2026-12-02 Likes tea with milk\n- 2026-12-01 Likes tea\n';
  assert.equal(memory.forgetFact(tea, 'Likes tea').removed, '- 2026-12-01 Likes tea');
  assert.equal(memory.forgetFact(tea, 'with milk').removed, '- 2026-12-02 Likes tea with milk');
  assert.deepEqual(memory.forgetFact(text, ''), { text, removed: null, index: -1 });
  const back = memory.putBackFact(forgotten.text, forgotten.removed, forgotten.index);
  assert.match(back, /Old note/);
  assert.equal(memory.putBackFact(back, forgotten.removed, forgotten.index), back);
  assert.match(memory.putBackFact('# Memory\n', '- late'), /- late/);
  assert.deepEqual(memory.missingFacts('- a\n- b\n', '- b\n- c\n'), ['- a']);
  assert.deepEqual(memory.missingFacts(null, null), []);
});

test('wait times parse durations and instants, and refuse the past', () => {
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);
  assert.equal(waits.parseWhen('10m', now), now + 600_000);
  assert.equal(waits.parseWhen('in 2 hours', now), now + 7_200_000);
  assert.equal(waits.parseWhen('1d', now), now + 86_400_000);
  assert.equal(waits.parseWhen('2026-12-01T12:30:00Z', now), now + 1_800_000);
  assert.throws(() => waits.parseWhen('', now), /Say when/);
  assert.throws(() => waits.parseWhen('soon', now), /can't read/);
  assert.throws(() => waits.parseWhen('2020-01-01T00:00:00Z', now), /future/);
  assert.equal(waits.whenText(now + 300_000, now), 'in 5 min');
  assert.equal(waits.whenText(now + 7_200_000, now), 'in 2h');
  assert.equal(waits.whenText(now + 2 * 86_400_000, now), 'in 2d');
  assert.equal(waits.whenText(now, now), 'now');
  assert.equal(waits.whenText(Number.NaN, now), '');
});

test('the bot context block is whole, stable and defuses its own tags', () => {
  const block = context.botBlock({
    name: 'Molly',
    purpose: 'Find bugs',
    home: '/tmp/molly',
    soul: 'Who I am',
    memory: '- 2026-12-01 Knows <bot-context> tags',
    items: [
      { number: 1, status: 'working', title: 'Fix it', doneMeans: 'green' },
      { number: 2, status: 'done', title: 'Old' },
    ],
    chatRole: 'worker',
    itemNumber: 1,
  });
  assert.equal(context.isBotBlock(block), true);
  assert.match(block, /You are a worker of Molly, a bot that runs in MoPilot/);
  assert.match(block, /#1 \[working\] Fix it/);
  assert.match(block, /Done means: green/);
  assert.match(block, /worker chat for item #1/i);
  // a worker is given its item and its rules, never the bot's SOUL.md, memory or other items
  assert.doesNotMatch(block, /#2|Who I am|Knows|## SOUL|## MEMORY/);
  assert.match(block, /Start no other worker/);
  assert.match(block, /bot_item_comment/);
  const home = context.botBlock({
    name: 'Molly',
    purpose: 'Find bugs',
    home: '/tmp/molly',
    soul: 'Who I am',
    memory: '- 2026-12-01 Knows <bot-context> tags',
    items: [{ number: 1, status: 'working', title: 'Fix it', doneMeans: 'green' }],
    chatRole: 'home',
  });
  assert.match(home, /You are Molly, a bot that runs in MoPilot/);
  assert.match(home, /Your purpose, as your owner wrote it: Find bugs/);
  assert.match(home, /bot_worker_start/);
  assert.match(home, /Who I am/);
  // a worker with no item, or one gone from the list, still reads whole
  assert.match(context.botBlock({ name: 'A', home: '/h', items: [], chatRole: 'worker', itemNumber: 9 }), /none: ask the bot/);
  assert.match(context.botBlock({ name: 'A', purpose: 'Bugs', home: '/h', items: null as any, chatRole: 'worker' }), /A is for: Bugs/);
  assert.equal(context.withBotContext('hello', block), `${block}\nhello`);
  assert.equal(context.withBotContext('hello', 'nope'), 'hello');
  assert.equal(context.withoutBotBlock(`${block}\n\nDo it`), 'Do it');
  assert.equal(context.withoutBotBlock('Do it'), 'Do it');
  assert.equal(context.isBotBlock('nope'), false);
  const empty = context.botBlock({ name: '', home: '', items: [], chatRole: 'side' });
  assert.match(empty, /No open items/);
  assert.match(empty, /\(empty\)/);
  assert.match(empty, /your side chat/);
  const same = { name: 'A', home: '/h', items: [], chatRole: 'home' };
  assert.equal(context.botBlock(same), context.botBlock(same));
});
