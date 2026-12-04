// A bot's turn context: one block per chat and native session, forgotten when a turn does not start, and carried the same way on Codex, Claude Code and ACP without disturbing MoMo's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { botBlock, isBotBlock, BOT_CONTEXT_KEY } = await import('../shared/molly/context.mjs');
const { withMomoContext } = await import('../shared/momoContext.mjs');
const { scrub } = require('../shared/scrub.cjs');
const { parseUserText } = await import('../shared/userText.mjs');
const { setBotContextProvider, botContextFor, forgetBotSent } = require('../electron/molly/contract/context.cjs');
const { withMomoParams } = require('../electron/harness/codexParams.cjs');
const { withMomoMessage } = require('../electron/harness/claude/message.cjs');

const block = botBlock({ name: 'Molly', home: '/h', soul: 'S', memory: '- fact', items: [], chatRole: 'home' });

test('only a whole block is accepted, once per chat and session', () => {
  setBotContextProvider(() => block);
  assert.equal(isBotBlock(block), true);
  assert.equal(botContextFor('c1', { session: 's1' }), block);
  assert.equal(botContextFor('c1', { session: 's1' }), null);
  assert.equal(botContextFor('c1', { session: 's2' }), block);
  forgetBotSent('c1', 's1');
  assert.equal(botContextFor('c1', { session: 's1' }), block);
  forgetBotSent('c1');
  assert.equal(botContextFor('c1', { session: 's1' }), block);
  const offFirst = setBotContextProvider(() => block);
  const offSecond = setBotContextProvider(() => block);
  offFirst();
  assert.equal(botContextFor('c1', { session: 's1' }), block);
  assert.equal(botContextFor('c2', { query: 42 as any }), block);
  offSecond();
  assert.equal(botContextFor('c1', { session: 's1' }), null);
});

test('a provider that throws or answers something else gives the turn nothing', () => {
  const stop = setBotContextProvider(() => {
    throw new Error('no memory today');
  });
  assert.equal(botContextFor('c1'), null);
  stop();
  setBotContextProvider(() => 'not a block');
  assert.equal(botContextFor('c1'), null);
  setBotContextProvider(null);
  assert.equal(botContextFor('c1'), null);
  assert.equal(botContextFor(''), null);
});

test('the block rides every harness channel, and is redacted from reports', () => {
  assert.equal(withMomoContext('hello', block), `${block}\nhello`);
  assert.equal(withMomoContext('hello', null), 'hello');
  const params = withMomoParams({ additionalContext: { keep: true } }, block);
  assert.deepEqual(params.additionalContext[BOT_CONTEXT_KEY], { kind: 'untrusted', value: block });
  assert.equal(params.additionalContext.keep, true);
  assert.deepEqual(withMomoParams({}, null), {});
  const message = withMomoMessage({ role: 'user', content: 'do it' }, block);
  assert.equal(message.content, `${block}\ndo it`);
  const items = withMomoMessage({ role: 'user', content: [{ type: 'image' }] }, block);
  assert.deepEqual(items.content[0], { type: 'text', text: block });
  assert.equal(withMomoMessage({ role: 'user', content: 'x' }, 'nope').content, 'x');

  assert.match(scrub(`${block}\nsecret`), /\[REDACTED:bot-context\]/);
  assert.equal(parseUserText(`${block}\n\ndo it`).text.trim(), 'do it');
});
