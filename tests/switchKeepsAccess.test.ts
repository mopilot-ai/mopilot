// A switch never leaves the chat with more access than it had (#6336 A1, flag chat.switchKeepsAccess): Plan stays Plan, Full access asks, and a target with no equally safe mode keeps the chat where it is until a choice names the looser level.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup } from './support/acp-switch-world.ts';

const require = createRequire(import.meta.url);
const { carried } = require('../electron/session/switchPermission.cjs');

const FLAGS = ['chat.switchKeepsAccess'];
const modes = (ids: string[], current = ids[0]) => ({ currentModeId: current, availableModes: ids.map((id) => ({ id, name: id })) });
const modeOf = (s: any) => s.host.chats.get(s.controller.ref('chat').key).state.modes.currentModeId;
const toasts = (s: any) => s.events.filter((e: any) => e.kind === 'toast').map((e: any) => e.text);
const toClaude = (s: any) => s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
const toBasic = (s: any, access?: string) =>
  s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto', ...(access ? { access } : {}) });
const segmentsOf = (s: any) => s.chats.record('chat').meta?.segments?.length ?? 0;

test('Plan stays Plan on a target that has a plan mode, and lands on Read-only, said, when it has none', async (t) => {
  const withPlan = setup(t, { modes: modes(['mopilot-ask', 'plan', 'mopilot-full']), livePermission: 'plan', flags: FLAGS });
  await toClaude(withPlan);
  assert.equal((await toBasic(withPlan)).ready, true);
  assert.equal(modeOf(withPlan), 'plan');
  const noPlan = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'plan', flags: FLAGS });
  await toClaude(noPlan);
  const out = await toBasic(noPlan);
  assert.equal(out.ready, false);
  assert.match(out.error, /has no plan mode\. This chat is Plan now\. Staying on Claude Code\./);
});

test('a target with no equally safe mode keeps the chat on its agent; a choice naming the level switches', async (t) => {
  const s = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'read-only', flags: FLAGS });
  await toClaude(s);
  const before = segmentsOf(s);
  const refused = await toBasic(s);
  assert.equal(refused.ready, false);
  assert.match(refused.error, /has no Read-only mode or safer\. This chat is Read-only now\. Staying on Claude Code\./);
  assert.equal(segmentsOf(s), before);
  assert.deepEqual(toasts(s).filter((x: string) => /Staying on/.test(x)).length, 1);
  // a choice that is not one of the offered ones is no choice
  assert.equal((await toBasic(s, 'allow-full-access')).ready, false);
  assert.equal((await toBasic(s, 'stay')).ready, false);
  assert.equal((await toBasic(s, 'allow-default')).ready, true);
  assert.equal(modeOf(s), 'mopilot-ask');
});

test('Full access asks before it carries, and the lower choice lands on the nearest lower row', async (t) => {
  // the chat is on Full access before either call (the world's livePermission is the chat's live state, not a harness's own): the very first switch onto Claude Code needs the tap too
  const asks = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'full-access', flags: FLAGS });
  assert.equal(
    (await asks.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto', access: 'allow-full-access' })).ready,
    true,
  );
  const refused = await toBasic(asks);
  assert.equal(refused.ready, false);
  assert.match(refused.error, /This chat has Full access\. opencode gets it only if you say so\. Staying on Claude Code\./);
  assert.equal((await toBasic(asks, 'allow-full-access')).ready, true);
  assert.equal(modeOf(asks), 'mopilot-full');
  const lower = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'full-access', flags: FLAGS });
  await lower.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto', access: 'allow-full-access' });
  assert.equal((await toBasic(lower, 'allow-default')).ready, true);
  assert.equal(modeOf(lower), 'mopilot-ask');
});

test('an equal or lower row carries without asking, and a lowered one is said', async (t) => {
  const equal = setup(t, { modes: modes(['mopilot-full', 'mopilot-ask']), livePermission: 'default', flags: FLAGS });
  await toClaude(equal);
  assert.equal((await toBasic(equal)).ready, true);
  assert.equal(modeOf(equal), 'mopilot-ask');
  const lowered = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'auto', flags: FLAGS });
  await toClaude(lowered);
  assert.equal((await toBasic(lowered)).ready, true);
  assert.equal(modeOf(lowered), 'mopilot-ask');
  assert.match(toasts(lowered).join(), /Approve for me isn't on .*; using Ask/);
});

test('a target whose modes the agent has not anchored is no safe row: the chat stays, and the choice names the level its default truly lands on', async (t) => {
  const s = setup(t, { modes: modes(['mystery']), livePermission: 'default', flags: FLAGS });
  await toClaude(s);
  const refused = await toBasic(s);
  assert.equal(refused.ready, false);
  assert.match(refused.error, /has no Ask mode or safer/);
  // 'mystery' is unlisted in opencode's real anchors, which reads as Ask (same convention as blocker #1's unknown-from floor)
  assert.equal((await toBasic(s, 'allow-own-default')).ready, true);
  assert.equal(modeOf(s), 'mystery');
});

test('a Claude Code target takes Plan from a basic chat whose own "plan" is its agent mode, not an anchored row', async (t) => {
  // cursor's quirks mark ask/plan/agent as its own modes (agentModes), so none is a row to carry: establishing needs the tap too.
  // cursor's own anchors still say plan is Read-only, so the no-row choice names that, not a generic "own rules"
  const planned = setup(t, { modes: modes(['ask', 'plan'], 'plan'), flags: FLAGS });
  assert.equal(
    (await planned.runner.perform('chat', { harness: 'acp:cursor', model: '', mode: 'auto', access: 'allow-own-read-only' })).ready,
    true,
  );
  assert.equal((await toClaude(planned)).ready, true);
  assert.equal(planned.chats.record('chat').meta.config.permission, 'plan');
});

test('Full access from a basic chat carries to Claude Code only on a tap', async (t) => {
  const full = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full'], 'mopilot-full'), livePermission: 'full-access', flags: FLAGS });
  // establishing full access on opencode itself needs the tap (opencode has a full-access row, so the ask applies there too)
  assert.equal(
    (await full.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto', access: 'allow-full-access' })).ready,
    true,
  );
  const refused = await toClaude(full);
  assert.equal(refused.ready, false);
  assert.match(refused.error, /This chat has Full access\. Claude Code gets it only if you say so/);
  assert.equal(
    (await full.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto', access: 'allow-full-access' })).ready,
    true,
  );
  assert.equal(full.chats.record('chat').meta.config.permission, 'full-access');
});

test('the saved row of a chat in Plan is not what it may do now, and its base after the plan never turns into Full access', async (t) => {
  const s = setup(t, { modes: modes(['mopilot-ask', 'plan']), livePermission: 'plan', flags: FLAGS });
  await s.chats.patchMeta('chat', { config: { permission: 'full-access', planBasePermission: 'full-access' } });
  await toClaude(s);
  assert.equal(s.chats.record('chat').meta.config.permission, 'plan');
  assert.equal(s.chats.record('chat').meta.config.planBasePermission, 'default');
});

test('with the flag off a switch behaves as before: nothing is refused', async (t) => {
  const s = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'read-only' });
  await toClaude(s);
  assert.equal((await toBasic(s)).ready, true);
});

// "plan" is not itself a row of the ladder (shared/acpMode.mjs's ROW_OF_ANCHOR has no entry for it): with the flag off,
// a chat whose live state merely says "plan" falls back to its saved row rather than reading as some other free pass
test('with the flag off, a chat live in "plan" falls back to its saved row: "plan" is never read as a row itself', async (t) => {
  const s = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'plan' });
  await s.chats.patchMeta('chat', { config: { permission: 'default' } });
  await toClaude(s);
  assert.equal((await toBasic(s)).ready, true);
});

// with the flag on but no live session to read (a fresh tier chat), a saved "plan" is still read as Plan: the ternary's
// other arm, since currentRow's live-permission lookup alone (appPermission(undefined) => null) never short-circuits it
test('with the flag on, a tier chat with no live session falls back to its own saved "plan"', async (t) => {
  const s = setup(t, { modes: modes(['mopilot-ask', 'plan', 'mopilot-full']), flags: FLAGS });
  await s.chats.patchMeta('chat', { config: { permission: 'plan' } });
  await toClaude(s);
  assert.equal(s.chats.record('chat').meta.config.permission, 'plan');
});

// #6336 A1 review, should-fix 5: setMode's own failure is the switch's, not swallowed (electron/session/switchPermission.cjs setModeId)
test('a mode that will not set fails the switch; it never leaves the chat on whatever it landed on', async (t) => {
  const s = setup(t, {
    modes: modes(['mopilot-ask', 'mopilot-full'], 'mopilot-full'),
    livePermission: 'default',
    flags: FLAGS,
    setMode: () => {
      throw new Error('agent hung up');
    },
  });
  await toClaude(s);
  const out = await toBasic(s);
  assert.equal(out.ready, false);
  assert.match(out.error, /Couldn't set opencode's access \(agent hung up\)/);
});

// #6336 A1 review, should-fix 4: a tap is read against the decision recomputed at settle time, never a cached one
test("a stale tap for the Full-access choice an earlier ask offered never re-grants it once the chat's row already fell", async (t) => {
  const s = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'full-access', flags: FLAGS });
  await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto', access: 'allow-full-access' });
  await toBasic(s, 'allow-default'); // another switch already lowered the chat to Ask
  assert.equal(modeOf(s), 'mopilot-ask');
  // replaying the earlier tap: the decision is recomputed fresh (the chat is already on Ask, an equal row: no ask at all)
  const replayed = await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto', access: 'allow-full-access' });
  assert.equal(replayed.ready, true);
  assert.equal(s.chats.record('chat').meta.config.permission, 'default', 'the stale tap never re-grants Full access');
});

// #6336 A1 review, should-fix 6: an auto switch (limitContinue.cjs, fallbackMoves.cjs) resolves access itself — the
// lower row of an "ask" decision, never the risky one it would otherwise ask about, and never silently widens
test('an auto switch (nobody to tap) carries the lower row of an ask decision on its own, and holds rather than widen', async (t) => {
  const lowered = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'full-access', flags: FLAGS });
  const out = await lowered.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto', auto: 'step' });
  assert.equal(out.ready, true, 'never asks: the lower row is picked on its own');
  assert.equal(modeOf(lowered), 'mopilot-ask');

  const held = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'read-only', flags: FLAGS });
  const refused = await held.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto', auto: 'step' });
  assert.equal(refused.ready, false);
  assert.match(
    refused.error,
    /^Couldn't move to opencode: it has no Read-only mode or safer\./,
    'the "it has no…" wording, not "This chat is… now"',
  );
});

// the flag is a server kill: turned off, a switch the user taps goes back to the old rule, and one with nobody to tap must not
test('an auto switch holds with the flag killed too: Plan and Read-only never land on a mode that may write', async (t) => {
  for (const live of ['plan', 'read-only']) {
    const s = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: live });
    await s.chats.patchMeta('chat', { config: { permission: 'full-access' } });
    const out = await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto', auto: 'step' });
    assert.equal(out.ready, false, live);
    assert.match(out.error, /^Couldn't move to opencode: it has no /, live);
  }
});

// #6336 A1 review: an isolated (MoMo) chat's mode is pinned at session creation (electron/harness/acp/isolation.cjs
// guardSetting) and never moves; the real guard throws if setMode/setConfigOption is ever attempted on it. The old
// enterRow path (flag off, or now any isolated chat) already swallows that error via noteIgnored — this proves the
// switch still routes an isolated chat there instead of through the new keeps-access path, whose setModeId would
// surface the same failure as a hard switch error.
test("an isolated (MoMo) chat's switch never attempts to move its pinned mode, so the guard's refusal never surfaces", async (t) => {
  const s = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'default', flags: FLAGS, isolated: true });
  await toClaude(s);
  const out = await toBasic(s);
  assert.equal(out.ready, true, 'the guard would throw if asked to move the mode; it is never asked');
  assert.equal(modeOf(s), 'mopilot-ask', 'the fake session/new always reports the mode its options start on');
});

// #6336 A1 review: a basic target reporting no mode control at all (neither ACP modes nor a config option of category
// "mode") is no free pass: targetModes() falls back to an empty row set, so the switch refuses like any other no-row target.
test('a basic target with no mode control at all refuses rather than reading as a free pass', async (t) => {
  const s = setup(t, { newSession: async () => ({ sessionId: 'native-1' }), livePermission: 'default', flags: FLAGS });
  const out = await toBasic(s);
  assert.equal(out.ready, false);
  assert.match(out.error, /has no Ask mode or safer/);
});

// #6336 A1 review: opencode may offer its mode as a select config option (session/set_config_option) rather than an
// ACP mode (session/set_mode) — acpModeControl's "via: 'config'" path. The carry still lowers it on setModeId's own branch.
test("an opencode session whose mode is a config option, not an ACP mode, still gets carried onto the chat's row", async (t) => {
  const configs: any[] = [];
  const s = setup(t, {
    newSession: async () => ({
      sessionId: 'native-1',
      configOptions: [
        {
          id: 'mode',
          category: 'mode',
          type: 'select',
          currentValue: 'mopilot-full',
          options: [
            { value: 'mopilot-ask', name: 'Ask' },
            { value: 'mopilot-full', name: 'Full' },
          ],
        },
      ],
    }),
    setConfig: (p: any) => (configs.push(p), {}),
    livePermission: 'default',
    flags: FLAGS,
  });
  assert.equal((await toBasic(s)).ready, true);
  assert.deepEqual(configs.at(-1), { sessionId: 'native-1', configId: 'mode', value: 'mopilot-ask' });
});

// #6336 A1 review: an auto switch (nobody to tap) held on Full access says the decision's own reason untouched when
// that reason does not start with the target's own label (the "This chat has Full access…" wording): a target with
// no row at or below Auto-review for autoAccess to carry to instead, unlike the "has no…" wording the other branch
// already covers (the existing "holds rather than widen" test above), which does start with the target's label.
test('an auto switch held on Full access, with no lower row to carry to, keeps its "This chat has Full access" wording whole', async (t) => {
  const s = setup(t, { modes: modes(['mopilot-full']), livePermission: 'full-access', flags: FLAGS });
  const out = await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto', auto: 'step' });
  assert.equal(out.ready, false);
  assert.match(out.error, /^Couldn't move to opencode: This chat has Full access\. opencode gets it only if you say so\./);
});

// #6336 A1 review: a chat in Plan returning from it keeps whatever non-Full-access permission it had before Plan,
// unchanged (line 177's inner ternary, the arm that is not "full-access -> default"): "auto-review" stays "auto-review".
test('plan keeps a base permission other than Full access unchanged when the chat returns from Plan', async (t) => {
  const s = setup(t, { modes: modes(['mopilot-ask', 'plan']), livePermission: 'plan', flags: FLAGS });
  await s.chats.patchMeta('chat', { config: { permission: 'auto-review', planBasePermission: 'auto-review' } });
  await toClaude(s);
  assert.equal(s.chats.record('chat').meta.config.permission, 'plan');
  assert.equal(s.chats.record('chat').meta.config.planBasePermission, 'auto-review');
});

// Codex, Claude Code, opencode and back with Plan on: each stop knows what Plan goes back to, or the chat would come out Read-only
test("Plan carried onto a basic agent remembers the chat's own row, which leaving Plan and the next switch land on", async (t) => {
  const ids = ['mopilot-ask', 'plan', 'mopilot-full'];
  const options = ids.map((value) => ({ value, name: value }));
  const option = (currentValue: string) => [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue, options }];
  const planBefore = (s: any) => s.host.chats.get(s.controller.ref('chat').key).planBefore;
  // as opencode has it, its modes a config option
  const s = setup(t, {
    newSession: async () => ({ sessionId: 'native-option', configOptions: option('mopilot-ask') }),
    setConfig: (p: any) => ({ configOptions: option(p.value) }),
    livePermission: 'plan',
    flags: FLAGS,
  });
  await s.chats.patchMeta('chat', { config: { permission: 'default' } });
  await toClaude(s);
  // the saved row is the base even when no base was saved beside it
  assert.equal(s.chats.record('chat').meta.config.permission, 'plan');
  assert.equal(s.chats.record('chat').meta.config.planBasePermission, 'default');
  await toBasic(s);
  assert.deepEqual(planBefore(s), { via: 'config', configId: 'mode', value: 'mopilot-ask' });
  await toClaude(s);
  assert.equal(s.chats.record('chat').meta.config.permission, 'default');

  // an agent with a list of modes; a chat with nothing saved goes back to asking, as everywhere else
  const m = setup(t, { modes: modes(ids), livePermission: 'plan', flags: FLAGS });
  await m.chats.patchMeta('chat', { config: { permission: 'plan' } });
  await toClaude(m);
  await toBasic(m);
  assert.equal(modeOf(m), 'plan');
  assert.deepEqual(planBefore(m), { via: 'mode', value: 'mopilot-ask' });

  // held to the machine's ceiling, where the plan mode is itself the Read-only row: nothing else to go back to
  const low = setup(t, { modes: modes(ids), livePermission: 'plan', flags: FLAGS, ceiling: () => 'read-only' });
  await low.chats.patchMeta('chat', { config: { permission: 'auto-review' } });
  await toClaude(low);
  assert.equal(low.chats.record('chat').meta.config.planBasePermission, 'read-only');
  await toBasic(low);
  assert.equal(planBefore(low), undefined);
});

test('Plan switched off since the last turn is not carried: the switch starts from the chat own row again', async (t) => {
  const s = setup(t, { modes: modes(['mopilot-ask', 'plan', 'mopilot-full']), flags: FLAGS });
  await s.chats.patchMeta('chat', { config: { permission: 'default' } });
  // the harness goes on reporting plan until the next message
  s.runner.sessions = { get: () => ({ permission: 'plan', plan: false }) };
  await toClaude(s);
  assert.equal(s.chats.record('chat').meta.config.permission, 'default');
  await toBasic(s);
  assert.equal(modeOf(s), 'mopilot-ask');
});

// #6336 A1 review: carried().config() is called only after refuse() has already confirmed the tapped choice resolves
// (switch.cjs never calls one without the other) — a stale tap that resolves to no choice at that point, reached here
// by calling carried() directly as switchPermissionCeiling.test.ts does, falls through with no permission to apply.
test('config() applies no permission when the tapped choice no longer resolves to one (carried() called directly, as there is no way to observe this through the gated switch pipeline)', async (t) => {
  const s = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'full-access', flags: FLAGS });
  const carry = carried(s.runner, 'chat', { kind: 'claude', nativeId: 'x' }, 'claude', 'not-a-real-choice', false);
  assert.deepEqual(carry.config(), {});
});
