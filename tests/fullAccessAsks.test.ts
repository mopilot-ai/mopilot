// Full access answers a harness's own asks without a card (electron/harness/claude/fullAccessAsks.cjs, electron/harness/acp/permission.cjs),
// as Claude desktop does; questions, plan approvals, the user's ask rules and every other mode still reach the user.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { fullAccessAllow, notePermission } = require('../electron/harness/claude/fullAccessAsks.cjs');
const { requestPermission } = require('../electron/harness/acp/permission.cjs');
const { noteDesiredPermission, reconcilePermission, serializeNativeSettings } = require('../electron/harness/claude/permissions.cjs');

const full = { nativeMode: 'bypassPermissions', permission: 'full-access' };

test('Claude Code: a safety check in confirmed Full access is allowed with its own input', async () => {
  const input = { command: "grep -cF '$(' f.ts" };
  assert.deepEqual(await fullAccessAllow(full, 'Bash', input, { toolUseID: 't1' }), { behavior: 'allow', updatedInput: input });
  assert.deepEqual(await fullAccessAllow(full, 'Write', undefined, undefined), { behavior: 'allow', updatedInput: {} });
});

test("Claude Code: a session keeps the chat's latest choice, and nothing else", () => {
  const s: { permission?: string } = { permission: 'full-access' };
  assert.equal(notePermission(s, 'read-only'), true);
  assert.equal(s.permission, 'read-only');
  assert.equal(notePermission(s, null), true);
  assert.equal(s.permission, 'read-only');
});

test('Claude Code: the ask needs a card unless both the CLI and the chat say Full access', () => {
  for (const s of [
    { nativeMode: 'default', permission: 'full-access' }, // the CLI has not confirmed Full access yet
    { nativeMode: 'bypassPermissions', permission: 'default' }, // the chat left Full access; the CLI has not confirmed it
    { nativeMode: 'bypassPermissions', permission: 'plan' },
    { nativeMode: 'auto', permission: 'auto-review' },
    { permission: 'full-access' }, // no mode reported
    {},
  ])
    assert.equal(fullAccessAllow(s, 'Bash', { command: 'x' }, {}), null, JSON.stringify(s));
});

test("Claude Code: questions, plans, the user's ask rules and a cancelled ask still need the user", () => {
  assert.equal(fullAccessAllow(full, 'AskUserQuestion', { questions: [] }, {}), null);
  assert.equal(fullAccessAllow(full, 'ExitPlanMode', { plan: 'p' }, {}), null);
  const rule = { matchedAskRule: { source: 'userSettings', toolName: 'Bash', ruleContent: 'rm:*' } };
  assert.equal(fullAccessAllow(full, 'Bash', { command: 'rm -rf x' }, rule), null);
  const ac = new AbortController();
  ac.abort();
  assert.equal(fullAccessAllow(full, 'Bash', { command: 'x' }, { signal: ac.signal }), null);
});

test("Claude Code: every permission change tells the chat's own live session its choice, read-only included", () => {
  const noted: unknown[][] = [];
  const adapter = (api: object, routed = 'k1') => ({
    api,
    chatOf: (key: string) => `chat:${key}`,
    refOf: () => ({ kind: 'claude', key: routed }),
    settings: () => ({ permission: 'read-only' }),
  });
  const api = { notePermission: (...a: unknown[]) => void noted.push(a) };
  noteDesiredPermission(adapter(api), 'k1');
  // a session the chat no longer routes to is not told; an API without the note is left alone
  noteDesiredPermission(adapter(api, 'k2'), 'k1');
  noteDesiredPermission(adapter({}), 'k1');
  assert.deepEqual(noted, [['k1', 'read-only']]);
});

test('Claude Code: a turn start queued before a move to read-only cannot leave its older Full access on the session', async () => {
  let desired = 'full-access';
  let session = desired;
  const adapter = {
    api: { notePermission: (_key: string, p: string) => void (session = p), isLive: () => true },
    live: new Map([['k1', { permission: 'full-access' }]]),
    chatOf: () => 'chat',
    refOf: () => ({ kind: 'claude', key: 'k1' }),
    settings: () => ({ permission: desired }),
  };
  // a turn start read Full access and is still waiting before its send notes it (sessions.cjs send)
  let release = () => {};
  const waiting = new Promise<void>((resolve) => (release = resolve));
  const turn = serializeNativeSettings(adapter, 'k1', async () => {
    await waiting;
    adapter.api.notePermission('k1', 'full-access');
  });
  // the user picks read-only meanwhile: the session hears it at once, and the queued reconcile does not apply it to the CLI
  desired = 'read-only';
  const reconciled = reconcilePermission(adapter, 'k1');
  assert.equal(session, 'read-only');
  release();
  await turn;
  assert.equal(await reconciled, false);
  assert.equal(session, 'read-only');
});

/** An ACP host whose cards are recorded, and a chat prompting in `mode` of a harness anchored by `anchors`. */
function acp(state: any, anchors: Record<string, string> | null = { default: 'ask', bypassPermissions: 'full' }) {
  const cards: any[] = [];
  const host = {
    permSeq: 0,
    perms: new Map(),
    items: { flush: () => undefined },
    quirksOf: (id: string) => (anchors && id === 'claude-acp' ? { anchors } : undefined),
    emitEvent: (e: any) => cards.push(e),
    unattended: (): void => assert.fail('a prompting chat is not unattended'),
  };
  const chat = { key: 'acp:1', harness: 'claude-acp', serverName: 'sage_0123456789ab', prompting: { turnId: 'turn-1' }, state };
  return { host, chat, cards };
}
const modes = (current: string) => ({
  modes: { availableModes: [{ id: 'default' }, { id: 'bypassPermissions' }], currentModeId: current },
});
const OPTIONS = [
  { optionId: 'always', kind: 'allow_always', name: 'Always' },
  { optionId: 'once', kind: 'allow_once', name: 'Allow' },
  { optionId: 'no', kind: 'reject_once', name: 'Reject' },
];
const toolCall = { toolCallId: 'c1', title: "grep -cF '$(' f.ts", kind: 'execute' };

test('ACP: a chat in a mode its harness anchors at Full access is allowed once without a card', async () => {
  const { host, chat, cards } = acp(modes('bypassPermissions'));
  assert.deepEqual(await requestPermission(host, chat, { toolCall, options: OPTIONS }), {
    outcome: { outcome: 'selected', optionId: 'once' },
  });
  // a harness whose mode is a config option counts the same way
  const viaConfig = acp({
    configOptions: [
      {
        id: 'mode',
        category: 'mode',
        type: 'select',
        currentValue: 'bypassPermissions',
        options: [{ value: 'default' }, { value: 'bypassPermissions' }],
      },
    ],
  });
  assert.deepEqual(await requestPermission(viaConfig.host, viaConfig.chat, { toolCall, options: OPTIONS }), {
    outcome: { outcome: 'selected', optionId: 'once' },
  });
  assert.equal(cards.length + viaConfig.cards.length, 0);
});

test('ACP: another mode, an unknown mode or harness, a mode switch or no allow option shows the card', async () => {
  const plan = { toolCallId: 'c2', title: 'Ready to code?', kind: 'switch_mode' };
  const cases: [any, Record<string, string> | null | undefined, any[], any][] = [
    [modes('default'), undefined, OPTIONS, toolCall],
    [{}, undefined, OPTIONS, toolCall], // no modes reported
    [modes('bypassPermissions'), null, OPTIONS, toolCall], // a harness with no quirks
    [modes('bypassPermissions'), undefined, [{ optionId: 'no', kind: 'reject_once', name: 'Reject' }], toolCall],
    [modes('bypassPermissions'), undefined, OPTIONS, plan], // an agent's plan to accept is the user's
  ];
  for (const [state, anchors, options, call] of cases) {
    const { host, chat, cards } = acp(state, anchors);
    const answer = requestPermission(host, chat, { toolCall: call, options });
    assert.equal(cards.length, 1, JSON.stringify([state, call.kind]));
    assert.equal(cards[0].kind, 'permission');
    host.perms.get(cards[0].requestId).resolve({ outcome: { outcome: 'cancelled' } });
    assert.deepEqual(await answer, { outcome: { outcome: 'cancelled' } });
  }
});

test('ACP: Full access does not reach past the isolated and unattended refusals', async () => {
  const isolated = acp(modes('bypassPermissions'));
  const refused = await requestPermission(isolated.host, { ...isolated.chat, isolated: true }, { toolCall, options: OPTIONS });
  assert.deepEqual(refused, { outcome: { outcome: 'selected', optionId: 'no' } });
  const idle = acp(modes('bypassPermissions'));
  let unattended = 0;
  idle.host.unattended = () => void unattended++;
  const cancelled = await requestPermission(idle.host, { ...idle.chat, prompting: null }, { toolCall, options: OPTIONS });
  assert.deepEqual([cancelled, unattended], [{ outcome: { outcome: 'cancelled' } }, 1]);
});
