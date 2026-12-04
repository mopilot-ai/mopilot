// Antigravity's ACP dialect (electron/harness/quirks/antigravityDialect.cjs) and the hooks the generic adapter calls from it
// (electron/harness/acp/quirkHooks.cjs), on what agy 1.5.20 really sends (mopilot-work VM probe, 2026-12-01) and its documented notices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const d = require('../electron/harness/quirks/antigravityDialect.cjs');
const hooks = require('../electron/harness/acp/quirkHooks.cjs');
const AT = 1_700_000_000_000;
const TWO_H_30 = (2 * 60 + 30) * 60_000;

test('agy’s quota notice is a limit with the reset it names; the model’s own prose about quota is not', () => {
  const notice = '⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h30m0s.';
  assert.deepEqual(d.quotaOf(notice, AT), { resetsAt: AT + TWO_H_30 });
  // no wait named: a limit with no time
  assert.deepEqual(d.quotaOf('⚠️ Individual quota reached.', AT), { resetsAt: null });
  assert.equal(d.quotaOf('⚠ You have exhausted your capacity on this model. Resets in 5m.', AT), null, 'one model out leaves the others');
  assert.equal(d.quotaOf('I hit my quota earlier, which resets in 2h.', AT), null);
  assert.equal(d.quotaOf(`⚠ Individual quota reached.\nmore`, AT), null, 'a notice is one line');
  assert.equal(d.quotaOf(`⚠ Individual quota reached. ${'x'.repeat(3000)}`, AT), null, 'a long chunk is a reply');
  assert.equal(d.quotaOf(null, AT), null);
  assert.equal(d.quotaOf('x'.repeat(20_000), AT), null);
});

test('Google’s Cloud Code Assist error: a 429 or RESOURCE_EXHAUSTED is a limit, its message the words, other errors only the words', () => {
  const body = JSON.stringify({
    error: {
      code: 429,
      message: 'You have exhausted your capacity on this model. Your quota will reset after 3h12m5s.',
      status: 'RESOURCE_EXHAUSTED',
    },
  });
  const quota = `Cloud Code Assist API error (429): ${body}`;
  assert.deepEqual(d.quotaOf(quota, AT), { resetsAt: AT + (3 * 3600 + 12 * 60 + 5) * 1000 });
  assert.equal(
    d.failureWords(quota),
    'Google returned an error: You have exhausted your capacity on this model. Your quota will reset after 3h12m5s.',
  );
  // the status alone is enough, and a non-JSON body is kept as its words
  assert.deepEqual(
    d.quotaOf(`Cloud Code Assist API error (400): ${JSON.stringify({ error: { message: 'x', status: 'RESOURCE_EXHAUSTED' } })}`, AT),
    { resetsAt: null },
  );
  const bad = 'Cloud Code Assist API error (503): backend unavailable';
  assert.equal(d.quotaOf(bad, AT), null);
  assert.equal(d.failureWords(bad), 'Google returned an error: backend unavailable');
  // a JSON error with no message keeps the body
  assert.equal(
    d.failureWords('Cloud Code Assist API error (500): {"error":{"code":500}}'),
    'Google returned an error: {"error":{"code":500}}',
  );
  assert.equal(d.failureWords('something else'), 'something else');
  assert.equal(d.failureWords(undefined), undefined);
  assert.equal(d.failureWords('Cloud Code Assist API error (500): '), 'Cloud Code Assist API error (500): ');
});

test('a lost session is the words agy gives for it', () => {
  assert.equal(d.sessionLost('Session not found: no-such-session'), true);
  assert.equal(d.sessionLost('Agent connection was lost and could not be re-established: Failed to rebuild agent: x'), true);
  assert.equal(d.sessionLost('rate limit'), false);
  assert.equal(d.sessionLost(undefined), false);
});

test('only the commands agy serves over ACP are offered; terminal-only ones are refused with where the thing lives', () => {
  const names = (u: any) => u.availableCommands.map((c: any) => c.name);
  const all = [
    'goal',
    'compact',
    'schedule',
    'browser',
    'plan',
    'grill-me',
    'learn',
    'agy-customizations',
    'antigravity-guide',
    'run-workflow',
    'swarm',
  ];
  const update = {
    sessionUpdate: 'available_commands_update',
    availableCommands: [...all, 'context', 'usage', 'rewind', 'fork', 'boost', 'btw', 'diff'].map((name) => ({ name })),
  };
  assert.deepEqual(names(d.onlyAcpCommands(update)), all);
  assert.deepEqual(names(d.onlyAcpCommands({ ...update, availableCommands: [{ name: '/plan' }, { name: 'x' }, {}] })), ['/plan']);
  const other = { sessionUpdate: 'usage_update', used: 1 };
  assert.equal(d.onlyAcpCommands(other), other);
  assert.equal(d.onlyAcpCommands(undefined), undefined);
  assert.equal(d.onlyAcpCommands({ sessionUpdate: 'available_commands_update' }).availableCommands, undefined);
  assert.equal(d.ACP_COMMANDS.size, 11);

  assert.match(d.refusedCommand('/context'), /^\/context is a terminal command and doesn't run here\. The context ring/);
  assert.match(d.refusedCommand('  /usage now'), /Settings > Harnesses/);
  assert.match(d.refusedCommand('/Rewind'), /Edit an earlier message/);
  for (const ok of ['/plan do it', '/compact', '/tmp/x is a path', '/contexts', 'use /context here', '', undefined, 42])
    assert.equal(d.refusedCommand(ok), null);
});

test('a permission option’s security warning is one short line', () => {
  const opt = (w: any) => ({ optionId: 'a', _meta: { 'agy.security.warning': w } });
  assert.equal(
    d.securityWarning([{ optionId: 'x' }, opt({ title: 'Risky', message: 'This lets\n  it run  anything.' })]),
    'This lets it run anything.',
  );
  assert.equal(d.securityWarning([opt({ title: ' Only a title ' })]), 'Only a title');
  assert.equal(d.securityWarning([opt({ message: 'x'.repeat(500) })])?.length, 200);
  assert.equal(d.securityWarning([opt({ message: ' ', title: '' }), { optionId: 'b' }, null]), null);
  assert.equal(d.securityWarning('no options'), null);
});

test('the session’s plan tier keeps its upgrade page only when it is https', () => {
  const res = (t: any) => ({ _meta: { antigravity: { tier: t } } });
  assert.deepEqual(
    d.tierOf(res({ name: 'Antigravity Starter Quota', id: 'free-tier', upgradeUri: 'https://antigravity.google/g1-upgrade' })),
    {
      name: 'Antigravity Starter Quota',
      id: 'free-tier',
      upgradeUri: 'https://antigravity.google/g1-upgrade',
    },
  );
  assert.deepEqual(d.tierOf(res({ name: 'Pro', upgradeUri: 'javascript:alert(1)' })), { name: 'Pro' });
  assert.equal(d.tierOf(res({ id: 'x' })), null);
  assert.equal(d.tierOf({}), null);
  assert.equal(d.tierOf(undefined), null);
});

test('instructions go in session/new as the one system-prompt append, layers joined, only when initialize offers it', () => {
  const init = (append: any) => ({ agentCapabilities: { _meta: { antigravity: { tier: true, systemPrompt: { append } } } } });
  assert.deepEqual(d.newSessionMeta({ init: init(true), layers: ['one', '', null, ' two '] }), {
    antigravity: { systemPrompt: { append: 'one\n\n two ' } },
  });
  assert.equal(d.newSessionMeta({ init: init(true), layers: [null, ' '] }), null);
  assert.equal(d.newSessionMeta({ init: init(true) }), null);
  assert.equal(d.newSessionMeta({ init: init(false), layers: ['x'] }), null);
  assert.equal(d.newSessionMeta({ init: {}, layers: ['x'] }), null);
  assert.equal(d.newSessionMeta({ layers: ['x'] }), null);
});

test('the adapter hooks do nothing for a harness whose quirks name none, and read the dialect for one that does', () => {
  const q = {
    limitOf: d.quotaOf,
    failureWords: d.failureWords,
    lateReplies: true,
    staleUsageAfterCompact: true,
    refuseText: d.refusedCommand,
    newSessionMeta: d.newSessionMeta,
  };
  const reply = (text: any) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  // late replies: only replies, only after a turn, only for a harness that sends them
  assert.equal(hooks.turnOf(q, { prompting: { turnId: 't2' }, lastTurnId: 't1' }, reply('x')), 't2');
  assert.equal(hooks.turnOf(q, { lastTurnId: 't1' }, reply('x')), 't1');
  assert.equal(hooks.turnOf(q, { lastTurnId: 't1' }, { sessionUpdate: 'agent_thought_chunk' }), 't1');
  assert.equal(hooks.turnOf(q, { lastTurnId: 't1' }, { sessionUpdate: 'tool_call' }), null);
  assert.equal(hooks.turnOf(q, {}, reply('x')), null);
  assert.equal(hooks.turnOf({}, { lastTurnId: 't1' }, reply('x')), null);
  assert.equal(hooks.turnOf(undefined, { lastTurnId: 't1' }, reply('x')), null);
  // a quota notice in the reply, or the failure, is kept on the run
  const chat = { prompting: {} as any, tier: { upgradeUri: 'https://up' } };
  hooks.noteReply(q, chat, reply('fine'), AT);
  hooks.noteReply(q, chat, { sessionUpdate: 'agent_message_chunk', content: { type: 'image' } }, AT);
  hooks.noteReply(q, chat, { sessionUpdate: 'usage_update' }, AT);
  hooks.noteReply(q, { prompting: null }, reply('⚠ Individual quota reached.'), AT);
  hooks.noteReply({}, chat, reply('⚠ Individual quota reached.'), AT);
  assert.equal(chat.prompting.limit, undefined);
  hooks.noteReply(q, chat, reply('⚠ Individual quota reached. Resets in 1h.'), AT);
  assert.deepEqual(hooks.limitOf(q, chat, chat.prompting, null, AT), { resetsAt: AT + 3_600_000, upgradeUri: 'https://up' });
  assert.deepEqual(hooks.limitOf(q, {}, { limit: { resetsAt: null } }, null, AT), { resetsAt: null });
  assert.deepEqual(hooks.limitOf(q, {}, {}, '⚠ Individual quota reached. Resets in 1m.', AT), { resetsAt: AT + 60_000 });
  assert.equal(hooks.limitOf(q, {}, {}, 'boom', AT), null);
  assert.equal(hooks.limitOf(q, {}, {}, null, AT), null);
  assert.equal(hooks.limitOf({}, {}, {}, 'x', AT), null);
  const run: any = {};
  hooks.noteFailure(q, run, 'Cloud Code Assist API error (429): {}', AT);
  assert.deepEqual(run.limit, { resetsAt: null });
  const none: any = {};
  hooks.noteFailure(q, none, 'plain', AT);
  hooks.noteFailure({}, none, 'Cloud Code Assist API error (429): {}', AT);
  assert.equal(none.limit, undefined);
  assert.equal(hooks.failureWords(q, 'Cloud Code Assist API error (500): oops'), 'Google returned an error: oops');
  assert.equal(hooks.failureWords({}, 'plain'), 'plain');
  // a compaction empties the context total and keeps the window
  const c: any = { state: { usage: { used: 900, size: 1000 }, modes: null } };
  assert.deepEqual(hooks.afterCompaction(q, c, { compact: true }), { usage: { used: null, size: 1000 } });
  assert.deepEqual(c.state.usage, { used: null, size: 1000 });
  assert.deepEqual(hooks.afterCompaction(q, {}, { compact: true }), { usage: { used: null, size: null } });
  assert.equal(hooks.afterCompaction(q, c, {}), null);
  assert.equal(hooks.afterCompaction({}, c, { compact: true }), null);
  // a terminal-only command is refused before it is sent; notes (annotated blocks) are not the message
  const note = { type: 'text', text: '/context', annotations: { audience: ['assistant'] } };
  assert.throws(() => hooks.assertSendable(q, [note, { type: 'text', text: '/context' }]), /terminal command/);
  hooks.assertSendable(q, [note, { type: 'text', text: 'hello' }]);
  hooks.assertSendable(q, [{ type: 'image' }]);
  hooks.assertSendable({}, [{ type: 'text', text: '/context' }]);
  assert.equal(hooks.newSessionMeta({}, {}, ['x']), null);
  assert.equal(hooks.newSessionMeta(q, { init: {} }, ['x']), null);
});

test('agy’s command lines come under `command` whatever key they use; its retry notice is not shown', () => {
  const call = (rawInput: any, kind = 'tool_call') => ({ sessionUpdate: kind, toolCallId: 't', rawInput });
  for (const key of ['CommandLine', 'command_line', 'commandLine'])
    assert.deepEqual(d.normalizeUpdate(call({ [key]: 'ls -l', cwd: '/w' })).rawInput, { [key]: 'ls -l', cwd: '/w', command: 'ls -l' });
  assert.equal(d.normalizeUpdate(call({ CommandLine: 'ls' }, 'tool_call_update')).rawInput.command, 'ls');
  // an input that already says `command`, one with none, a blank one and other updates stay as they are
  const own = call({ command: 'pwd', CommandLine: 'ls' });
  assert.equal(d.normalizeUpdate(own), own);
  const listed = call({ command: ['ls'], CommandLine: 'x' });
  assert.equal(d.normalizeUpdate(listed), listed);
  for (const u of [call({ CommandLine: '  ' }), call({ other: 1 }), call(undefined), call('text'), { sessionUpdate: 'plan' }])
    assert.equal(d.normalizeUpdate(u), u);
  // the retry line is dropped; the model's own words and longer or multi-line text are replies
  const chunk = (text: unknown, type = 'text') => ({ sessionUpdate: 'agent_message_chunk', content: { type, text } });
  assert.equal(d.normalizeUpdate(chunk('⚠ Model produced invalid output.')), null);
  assert.equal(d.normalizeUpdate(chunk('⚠️ Model produced invalid output. Retrying…')), null);
  for (const u of [
    chunk('Model produced invalid output earlier'),
    chunk('⚠ Model produced invalid output.\nmore'),
    chunk(`⚠ Model produced invalid output ${'x'.repeat(3000)}`),
    chunk('x', 'image'),
    chunk(undefined),
    { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '⚠ Model produced invalid output.' } },
  ])
    assert.equal(d.normalizeUpdate(u), u);
  // the command list still narrows to ACP's commands
  assert.deepEqual(
    d.normalizeUpdate({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact' }, { name: 'rewind' }] })
      .availableCommands,
    [{ name: 'compact' }],
  );
});

test('a question agy asks as a permission is told apart from a tool permission', () => {
  assert.equal(d.isQuestion({ toolCall: { toolCallId: 'interaction_7' } }), true);
  assert.equal(d.isQuestion({ toolCall: { toolCallId: 'call_7' } }), false);
  assert.equal(d.isQuestion({ toolCall: {} }), false);
  assert.equal(d.isQuestion({}), false);
  assert.equal(d.isQuestion(null), false);
});
