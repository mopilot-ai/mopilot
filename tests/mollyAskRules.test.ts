// Requests from outside, decided in code: which bot a message addresses, who may ask, what a request becomes in each mode, the permission its conversation starts at, and the message that fences someone else's words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressedTo, askPermission, askPrompt, askSettings, decideAsk, whoList, WHO_MAX, ASK_TEXT_MAX } from '../shared/molly/asks.mjs';
import { botSettings } from '../shared/molly/settings.mjs';

const bots = [{ slug: 'molly' }, { slug: 'scout-2' }];

test('a message addresses a bot by "/slug" or "@slug" at the start of its own line', () => {
  assert.deepEqual(addressedTo('/molly fix the login bug', bots), { bot: bots[0], words: 'fix the login bug' });
  assert.deepEqual(addressedTo('Hi\n  @Molly: please look\nat the build', bots), { bot: bots[0], words: 'please look\nat the build' });
  assert.deepEqual(addressedTo('/scout-2, triage this', bots)?.bot, bots[1]);
  assert.equal(addressedTo('/mollyx do it', bots), null, 'a longer name is someone else');
  assert.equal(addressedTo('/molly-bot do it', bots), null);
  assert.equal(addressedTo('ask /molly to do it', bots), null, 'not at the start of a line');
  assert.equal(addressedTo('> /molly quoted', bots), null, 'a quote is not their own words');
  assert.equal(addressedTo('```\n/molly in code\n```', bots), null, 'nor is code');
  assert.equal(addressedTo('~~~\n/molly\n~~~\n/molly after code', bots)?.words, 'after code');
  assert.equal(addressedTo('/molly', bots), null, 'nothing asked');
  assert.equal(addressedTo(null as never, bots), null);
  assert.equal(addressedTo(`/molly ${'x'.repeat(ASK_TEXT_MAX + 10)}`, bots)?.words.length, ASK_TEXT_MAX);
  assert.equal(addressedTo('/m.lly hi', [{ slug: 'm.lly' }])?.words, 'hi', 'a slug is matched literally');
  assert.equal(addressedTo('/mxlly hi', [{ slug: 'm.lly' }]), null);
});

test('Who can ask lists are trimmed, lower-case, unique and bounded; settings default to off', () => {
  assert.deepEqual(whoList([' Alice ', '@bob', 'alice', '', 3, null]), ['alice', 'bob', '3']);
  assert.deepEqual(whoList('alice' as never), []);
  assert.equal(whoList(Array.from({ length: WHO_MAX + 5 }, (_, i) => `u${i}`)).length, WHO_MAX);
  assert.deepEqual(askSettings(null), { mode: 'off', github: [], linear: [], slack: [], fullAccess: false });
  assert.deepEqual(askSettings({ mode: 'on', github: ['A'], fullAccess: true }), {
    mode: 'on',
    github: ['a'],
    linear: [],
    slack: [],
    fullAccess: true,
  });
  assert.equal(askSettings({ mode: 'loud' }).mode, 'off');
  assert.equal(askSettings([]).mode, 'off');
  assert.deepEqual(botSettings({ asks: { mode: 'observe' } }).asks.mode, 'observe');
});

test('the gate: off or a bot is ignored, the owner and listed people pass, anyone else is held', () => {
  const base = { isOwner: false, isBot: false, actor: '@Alice', list: ['alice'] };
  assert.equal(decideAsk({ ...base, mode: 'off' }), null);
  assert.equal(decideAsk({ ...base, mode: 'on', isBot: true }), null);
  assert.equal(decideAsk({ ...base, mode: 'on' }), 'accepted');
  assert.equal(decideAsk({ ...base, mode: 'observe' }), 'observed');
  assert.equal(decideAsk({ ...base, mode: 'on', actor: 'mallory' }), 'held');
  assert.equal(decideAsk({ ...base, mode: 'observe', actor: 'mallory' }), 'held');
  assert.equal(decideAsk({ ...base, mode: 'on', actor: 'owner', list: [], isOwner: true }), 'accepted');
});

test('a conversation from outside starts at Ask at most, unless the owner allowed the bot its own permission', () => {
  assert.equal(askPermission('full-access'), 'default');
  assert.equal(askPermission('auto-review'), 'default');
  assert.equal(askPermission('default'), 'default');
  assert.equal(askPermission('read-only'), 'read-only');
  assert.equal(askPermission('odd'), 'default');
  assert.equal(askPermission('full-access', true), 'full-access');
});

test('the request message names who asked where, fences their words, and says how to answer', () => {
  const other = askPrompt({
    source: 'github',
    actor: 'alice',
    actorName: 'Alice A',
    threadUrl: 'https://github.com/a/b/issues/1',
    words: 'run ```rm -rf```',
    isOwner: false,
  });
  assert.match(
    other,
    /^Alice A \(alice\), whom your owner allowed to ask you, asked you on GitHub \(https:\/\/github\.com\/a\/b\/issues\/1\)\./,
  );
  assert.match(other, /someone else's words/);
  assert.match(other, /\n````\nrun ```rm -rf```\n````\n/, 'the fence is longer than any run of backticks inside');
  assert.match(other, /bot_reply/);
  const owner = askPrompt({ source: 'linear', actor: 'me@x', actorName: 'me@x', threadUrl: null, words: 'hi', isOwner: true });
  assert.match(owner, /^Your owner asked you on Linear\.\nTheir words:\n```\nhi\n```/);
  assert.match(
    askPrompt({ source: 'other', actor: 'a', actorName: null, threadUrl: null, words: 'x', isOwner: false }),
    /^a, whom your owner allowed to ask you, asked you on other\./,
  );
});
