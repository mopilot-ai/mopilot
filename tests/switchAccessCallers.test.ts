// What a chat may do when it changes agents with nobody to tap (#6336): every switch nobody confirms in the window is automatic, one that access stops never holds a message, a lowered Full access is said on the divider, and the user's own setting lets Full access go along. Through the real SwitchRunner, session settings and Global Auto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup } from './support/acp-switch-world.ts';
import { family, fakeHost, owner, registryFor, settingsFor, textOf } from './support/sessionManagementFakes.ts';
import { autoAccess, loweredFullSay, switchAccess } from '../shared/switchAccess.mjs';
import { keepFullOnAutoSwitch } from '../shared/limitPolicy.mjs';

const require = createRequire(import.meta.url);
const { createSessionSettings } = require('../electron/app/sessionSettings.cjs');
const { createAutoRoute } = require('../electron/autoRoute/service.cjs');
const { accessStops, accessRow } = require('../electron/session/switchPreflight.cjs');
const { carried } = require('../electron/session/switchPermission.cjs');
const { createPanelOptions } = require('../electron/app/chromePanelOptions.cjs');
const { COMMANDS, NEVER } = require('../electron/cli/policy.cjs');
const { registerSessionControlTools } = require('../electron/capabilities/tools/sessionControl.cjs');
const remoteChat = require('../electron/remote/methods/chat.cjs');

const FLAGS = ['chat.switchKeepsAccess'];
const KEEP = { keepFullAccessOnAutoSwitch: true };
const modes = (ids: string[], current = ids[0]) => ({ currentModeId: current, availableModes: ids.map((id) => ({ id, name: id })) });
const modeOf = (s: any) => s.host.chats.get(s.controller.ref('chat').key).state.modes.currentModeId;
const toClaude = (s: any) => s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto', access: 'allow-full-access' });
const AUTO = { harness: 'acp:opencode', model: '', mode: 'auto', auto: true };
const toasts = (s: any) => s.events.filter((e: any) => e.kind === 'toast').map((e: any) => e.text);
const segments = (s: any) => s.chats.record('chat').segments;

test('the words of a lowered Full access, and the setting that keeps it', () => {
  // the rows are called what the composer's permission menu calls them
  assert.equal(loweredFullSay('full-access', 'auto-review'), 'Full access lowered to Approve for me');
  assert.equal(loweredFullSay('full-access', 'default'), 'Full access lowered to Ask for approval');
  assert.equal(loweredFullSay('full-access', 'read-only'), 'Full access lowered to Read-only');
  for (const [from, to] of [
    ['full-access', 'full-access'],
    ['auto-review', 'default'],
    [null, 'default'],
    ['full-access', null],
    ['full-access', 'plan'],
    ['full-access', 'bogus'],
  ] as const)
    assert.equal(loweredFullSay(from, to), null, `${from} -> ${to}`);
  const ask = switchAccess({
    from: 'full-access',
    rows: ['default', 'auto-review', 'full-access'].map((p) => ({ id: p, permission: p })),
    label: 'T',
    fromLabel: 'S',
  });
  assert.equal(autoAccess(ask).permission, 'auto-review');
  assert.equal(autoAccess(ask, { keepFull: true }).permission, 'full-access');
  const noFull = switchAccess({ from: 'full-access', rows: [{ id: 'a', permission: 'default' }], label: 'T', fromLabel: 'S' });
  assert.equal(noFull.kind, 'ask' in noFull ? noFull.kind : 'carry');
  assert.equal(autoAccess(noFull, { keepFull: true }).go, true, 'a target without Full access takes the lower row');
  const blocked = switchAccess({ from: 'read-only', rows: [{ id: 'a', permission: 'default' }], label: 'T', fromLabel: 'S' });
  assert.deepEqual(autoAccess(blocked, { keepFull: true }), { go: false, id: null, permission: null, held: true });
  assert.equal(keepFullOnAutoSwitch({ keepFullAccessOnAutoSwitch: true }), true);
  for (const v of [false, 'true', 1, undefined]) assert.equal(keepFullOnAutoSwitch({ keepFullAccessOnAutoSwitch: v }), false);
  assert.equal(keepFullOnAutoSwitch(null), false);
});

test('an automatic switch from Full access lowers it, says so on the divider and in the saved segment; the setting keeps it for a usage limit, the fallback order and Global Auto only', async (t) => {
  for (const flags of [FLAGS, []]) {
    // first-tier target
    const low = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'full-access', flags });
    const out = await low.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto', auto: 'step' });
    assert.equal(out.ready, true);
    assert.equal(low.chats.record('chat').meta.config.permission, 'auto-review');
    assert.equal(out.note.lowered.to, 'auto-review');
    // the live divider draws what was lowered on a line of its own, under the words before it
    assert.equal(out.note.text, `${out.note.head} · Full access lowered to Approve for me`);
    assert.match(out.note.text, / · Full access lowered to Approve for me$/);
    assert.deepEqual(segments(low).at(-1).handoff.lowered, { from: 'full-access', to: 'auto-review' });
    // the setting keeps it for 'step' (usage limit, fallback order) and 'route' (Global Auto); a tool, the phone, the panel and the command line (true) always lower it
    for (const [mark, keeps] of [
      ['step', true],
      ['route', true],
      [true, false],
    ] as const) {
      const w = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'full-access', flags, prefs: KEEP });
      const done = await w.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto', auto: mark });
      assert.equal(w.chats.record('chat').meta.config.permission, keeps ? 'full-access' : 'auto-review', `${mark}`);
      assert.equal(done.note.lowered === undefined, keeps, `${mark}`);
      assert.equal(done.note.text.includes('Full access lowered'), !keeps, `${mark}`);
      assert.equal(segments(w).at(-1).handoff.lowered === undefined, keeps, `${mark}`);
    }
  }
});

test('a basic target: Full access lowers to the nearest row it has, and the setting takes the Full mode', async (t) => {
  const low = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'full-access', flags: FLAGS });
  const out = await low.runner.perform('chat', { ...AUTO, auto: 'step' });
  assert.equal(out.ready, true);
  assert.equal(modeOf(low), 'mopilot-ask');
  assert.equal(out.note.lowered.to, 'default');
  assert.match(out.note.text, /Full access lowered to Ask for approval$/);
  const keep = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'full-access', flags: FLAGS, prefs: KEEP });
  const stays = await keep.runner.perform('chat', { ...AUTO, auto: 'step' });
  assert.equal(stays.ready, true);
  assert.equal(modeOf(keep), 'mopilot-full');
  assert.equal(stays.note.lowered, undefined);
  // a tool, the phone, the panel or the command line (true) lowers it whatever the setting says
  const tool = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'full-access', flags: FLAGS, prefs: KEEP });
  assert.equal((await tool.runner.perform('chat', { ...AUTO, auto: true })).ready, true);
  assert.equal(modeOf(tool), 'mopilot-ask');
  // the setting never widens beyond Full access, and a target with no mode that safe still holds
  const read = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'read-only', flags: FLAGS, prefs: KEEP });
  assert.equal((await read.runner.perform('chat', { ...AUTO, auto: 'step' })).ready, false);
  // a chat below Full access is not lowered, whatever it lands on
  const ask = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'default', flags: FLAGS });
  assert.equal((await ask.runner.perform('chat', { ...AUTO, auto: 'step' })).note.lowered, undefined);
});

test('a tapped switch never reads the setting: Full access still asks', async (t) => {
  const s = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'full-access', flags: FLAGS, prefs: KEEP });
  await toClaude(s);
  const out = await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  assert.equal(out.ready, false);
  assert.match(out.error, /gets it only if you say so/);
});

test('each access row against both targets: an automatic switch is never wider than the chat, with the flag on or killed', async (t) => {
  const rank: Record<string, number> = { plan: 0, 'read-only': 0, default: 1, 'auto-review': 2, 'full-access': 3 };
  const ANCHOR: Record<string, number> = { plan: 0, 'mopilot-ask': 1, 'mopilot-full': 3 };
  for (const flags of [FLAGS, []])
    for (const prefs of [{}, KEEP])
      for (const from of Object.keys(rank)) {
        const s = setup(t, { modes: modes(['mopilot-ask', 'plan', 'mopilot-full']), livePermission: from, flags, prefs });
        const tier = await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto', auto: 'step' });
        assert.equal(tier.ready, true, `${from} to a first-tier agent`);
        const row = s.chats.record('chat').meta.config.permission;
        assert.ok(rank[row] <= rank[from], `${from} landed on ${row}`);
        const basic = setup(t, { modes: modes(['mopilot-ask', 'plan', 'mopilot-full']), livePermission: from, flags, prefs });
        const out = await basic.runner.perform('chat', { ...AUTO, auto: 'step' });
        if (out.ready) assert.ok(ANCHOR[modeOf(basic)] <= Math.max(rank[from], 0), `${from} landed on ${modeOf(basic)}`);
      }
});

test('a move access stops is never held: the chat stays on its agent, the pending pick is dropped and nothing is kept in the queue', async (t) => {
  for (const flags of [FLAGS, []]) {
    const s = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'read-only', flags });
    await toClaude(s);
    const before = segments(s).length;
    const out = await s.runner.perform('chat', AUTO);
    assert.deepEqual(out, { ready: true, dropped: true });
    assert.equal(s.controller.ref('chat').kind, 'claude');
    assert.equal(segments(s).length, before);
    assert.ok(toasts(s).some((x: string) => /^Couldn't move to opencode: it has no Read-only mode or safer/.test(x)));
    // the session the switch had started for it is let go
    assert.equal(s.host.chats.get(`acp:opencode:${'native-1'}`), undefined);
  }
  // Plan with no equivalent stays where it is
  const plan = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'plan', flags: FLAGS });
  await toClaude(plan);
  assert.deepEqual(await plan.runner.perform('chat', AUTO), { ready: true, dropped: true });
  // the move a usage limit or the fallback order makes keeps its step: it reads the refusal and skips
  const step = await plan.runner.perform('chat', { ...AUTO, auto: 'step' });
  assert.equal(step.ready, false);
  assert.match(step.error, /^Couldn't move to opencode: /);
});

test('a switch the user taps in the window is never dropped: it keeps its message queued', async (t) => {
  const s = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: 'read-only', flags: FLAGS });
  await toClaude(s);
  const out = await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  assert.equal(out.ready, false);
  assert.match(out.error, /Staying on/);
});

test('an isolated (MoMo) chat changes brain without being refused or lowered, flag on', async (t) => {
  for (const from of ['plan', 'read-only', 'full-access']) {
    const s = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: from, flags: FLAGS, isolated: true });
    const out = await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto', auto: true });
    assert.equal(out.ready, true, from);
    assert.equal(out.note.lowered, undefined);
    assert.equal(
      s.chats.record('chat').meta.config.permission,
      from === 'plan' ? 'plan' : from === 'read-only' ? 'read-only' : 'full-access',
    );
  }
  const s = setup(t, { modes: modes(['mopilot-ask']), livePermission: 'full-access', flags: FLAGS, isolated: true });
  const carry = carried(s.runner, 'chat', { kind: 'claude', nativeId: 'x' }, 'claude', null, true);
  assert.equal(carry.refuse(), null);
  assert.equal(carry.preflight({ modes: modes(['mopilot-ask']) }), null);
  assert.equal(carry.held(), false);
  const basic = carried(s.runner, 'chat', { kind: 'claude', nativeId: 'x' }, 'acp:opencode', null, true);
  assert.equal(basic.preflight({ modes: modes(['mopilot-ask']) }), null, 'an isolated chat is judged by nothing');
});

/** The session settings, Global Auto and a send over one chat on Claude Code, with a basic agent whose modes `catalog` names (none: not reported yet). */
function route(t: any, o: { permission: string; catalog?: any; prefs?: any }) {
  const s = setup(t, { modes: modes(['mopilot-ask', 'mopilot-full']), livePermission: o.permission, flags: FLAGS, prefs: o.prefs });
  const live: any = {
    controller: s.controller,
    chats: s.chats,
    switchRunner: s.runner,
    acpAdmission: { list: () => (o.catalog ? [{ id: 'opencode', catalog: o.catalog }] : []) },
  };
  const settings = createSessionSettings({ live, prefs: () => ({}), usable: async () => true });
  const scored: string[] = [];
  const auto = createAutoRoute({
    controller: s.controller,
    chats: s.chats,
    settings,
    router: async () => null,
    scorer: {
      score: (_t: string, candidates: any[]) => (
        scored.push(candidates.map((c) => c.kind).join()),
        candidates.map((c) => ({ kind: c.kind, score: c.kind === 'acp:opencode' ? 1 : 0 })).sort((a, b) => b.score - a.score)
      ),
    },
    harnesses: { kinds: () => ['claude', 'acp:opencode'], fit: async () => true, billing: () => 'subscription' },
    prefs: () => ({}),
    changed: () => undefined,
  });
  s.controller.beforeStart = auto.beforeStart;
  s.controller.onSwitchSettled = auto.switchSettled;
  const ask = { id: 'm', text: 'refactor the module', opts: { human: true, autoMode: 'global' } };
  return { s, settings, scored, auto, ask, live };
}

test('Global Auto: a move access stops goes out at once on the agent the chat is on, and is not picked again while the access is the same', async (t) => {
  // the target's modes are not known before the switch: the pick is dropped at the send
  const r = route(t, { permission: 'read-only' });
  await toClaude(r.s);
  const first = await r.s.controller.send('chat', { ...r.ask, id: 'one' }, null, true);
  assert.equal(first.action, 'started');
  assert.equal(r.s.controller.ref('chat').kind, 'claude', 'the message went out where the chat is');
  assert.equal(r.s.sent.at(-1).item.id, 'one');
  assert.equal(r.s.state.get('chat').pendingSwitch, null);
  assert.equal(segments(r.s).length, 2, 'nothing but the move to Claude Code');
  // the chip and the ladder name the agent the chat is on, and the move does not count: the chat has not moved
  assert.equal(r.s.state.get('chat').autoRoute.harness, 'claude');
  assert.equal(r.s.chats.record('chat').meta.config.autoRouteState?.switchedAt ?? null, null);
  // the next message does not meet the same refusal: Global Auto leaves the agent out for this chat
  r.s.state.patch('chat', { turn: 'idle' });
  const second = await r.s.controller.send('chat', { ...r.ask, id: 'two' }, null, true);
  assert.equal(second.action, 'started');
  assert.equal(r.s.sent.at(-1).item.id, 'two');
  assert.equal(r.s.state.get('chat').pendingSwitch, null);
  assert.ok(
    r.scored
      .at(-1)
      ?.split(',')
      .every((k) => k !== 'acp:opencode'),
    `scored ${r.scored.at(-1)}`,
  );
  assert.equal(toasts(r.s).filter((x: string) => /Couldn't move/.test(x)).length, 1, 'refused once, not on every message');
  // the access changed: the agent is a candidate again
  r.s.runner.sessions = { get: () => ({ permission: 'default' }) };
  r.s.state.patch('chat', { turn: 'idle' });
  await r.s.controller.send('chat', { ...r.ask, id: 'three' }, null, true);
  assert.ok(r.scored.at(-1)?.split(',').includes('acp:opencode'), `scored ${r.scored.at(-1)}`);
  assert.equal(accessRow(r.live, 'chat'), 'default');
});

test('Global Auto: a move known to be refused is refused at once, records nothing and is not asked for again', async (t) => {
  const r = route(t, { permission: 'plan', catalog: { modes: modes(['mopilot-ask', 'mopilot-full']) } });
  await toClaude(r.s);
  assert.match(accessStops(r.live, 'chat', 'acp:opencode') ?? '', /^Couldn't move to opencode: it has no plan mode/);
  assert.equal(accessStops(r.live, 'chat', 'claude'), null, 'a first-tier agent never refuses');
  assert.equal(accessStops({ switchRunner: null }, 'chat', 'claude'), null);
  assert.equal(accessRow({ switchRunner: null }, 'chat'), null);
  // a chat with no segment yet stands on no row
  const bare = { switchRunner: { chats: { record: () => ({ segments: [] }) } } };
  assert.equal(accessStops(bare, 'chat', 'claude'), null);
  assert.equal(accessRow(bare, 'chat'), null);
  await assert.rejects(r.settings.switchHarness('chat', { harness: 'acp:opencode' }), { code: 'access_held' });
  assert.equal(r.s.state.get('chat').pendingSwitch, null);
  const sent = await r.s.controller.send('chat', { ...r.ask, id: 'one' }, null, true);
  assert.equal(sent.action, 'started');
  assert.equal(r.s.controller.ref('chat').kind, 'claude');
  r.s.state.patch('chat', { turn: 'idle' });
  await r.s.controller.send('chat', { ...r.ask, id: 'two' }, null, true);
  assert.ok(
    r.scored.slice(1).every((c) => !c.includes('acp:opencode')),
    'left out after the first refusal',
  );
});

test('Global Auto: a move access allows is made, marked automatic, and carries the access it can', async (t) => {
  const r = route(t, { permission: 'full-access', catalog: { modes: modes(['mopilot-ask', 'mopilot-full']) } });
  await toClaude(r.s);
  const sent = await r.s.controller.send('chat', { ...r.ask, id: 'one' }, null, true);
  assert.equal(sent.action, 'started');
  assert.equal(r.s.controller.ref('chat').kind, 'acp:opencode');
  assert.equal(modeOf(r.s), 'mopilot-ask', 'Full access was lowered, nobody having confirmed it');
  const divider = r.s.events.find((e: any) => e.kind === 'turnStarting')?.note;
  assert.match(divider.text, /Full access lowered to Ask for approval$/);
  const keep = route(t, { permission: 'full-access', catalog: { modes: modes(['mopilot-ask', 'mopilot-full']) }, prefs: KEEP });
  await toClaude(keep.s);
  await keep.s.controller.send('chat', { ...keep.ask, id: 'one' }, null, true);
  assert.equal(modeOf(keep.s), 'mopilot-full');
});

test('an agent tool, the phone and the panel record an automatic move; a pick from the switch sheet keeps its tap', async (t) => {
  const r = route(t, { permission: 'default' });
  await toClaude(r.s);
  await r.settings.switchHarness('chat', { harness: 'acp:opencode' });
  assert.equal(r.s.state.get('chat').pendingSwitch.auto, true);
  // the same agent again keeps the move, still automatic
  await r.settings.switchHarness('chat', { harness: 'acp:opencode' });
  assert.equal(r.s.state.get('chat').pendingSwitch.auto, true);
  // a sheet pick (no auto) waits: the tool's call for that agent leaves its tap alone, even where access would refuse it now
  const pick = { harness: 'acp:opencode', model: '', modelLabel: '', mode: 'summary', access: 'allow-default' };
  r.s.state.patch('chat', { pendingSwitch: pick });
  await r.settings.switchHarness('chat', { harness: 'acp:opencode' });
  assert.equal(r.s.state.get('chat').pendingSwitch.auto, undefined);
  assert.equal(r.s.state.get('chat').pendingSwitch.access, 'allow-default');
});

test('Global Auto: only a move the send dropped for access is remembered; a Stop, an Undo, a failed start and an account limit are not', async (t) => {
  const pickedAgain = async (r: ReturnType<typeof route>, id: string) => {
    r.s.state.patch('chat', { turn: 'idle' });
    await r.s.controller.send('chat', { ...r.ask, id }, null, true);
    return r.scored.at(-1)?.split(',').includes('acp:opencode');
  };
  // a Stop while Global Auto checked: the pick it recorded is taken back, and the next message still considers the agent
  const stop = route(t, { permission: 'default' });
  await toClaude(stop.s);
  let stale = true;
  await stop.auto.beforeStart({ chatId: 'chat', item: { ...stop.ask, id: 'a' }, stale: () => stale });
  assert.equal(stop.s.state.get('chat').pendingSwitch, null);
  stale = false;
  stop.s.runner.sessions = { get: () => ({ permission: 'read-only' }) };
  assert.equal(await pickedAgain(stop, 'b'), true, 'the Stop was no refusal');
  // an Undo (the chip's X) before the send: nothing was dropped, so the agent stays a candidate
  const undo = route(t, { permission: 'read-only' });
  await toClaude(undo.s);
  await undo.auto.beforeStart({ chatId: 'chat', item: { ...undo.ask, id: 'a' } });
  assert.equal(undo.s.state.get('chat').pendingSwitch?.auto, 'route');
  undo.s.state.patch('chat', { pendingSwitch: null });
  assert.equal(await pickedAgain(undo, 'b'), true, 'the Undo was no refusal');
  // a start that failed (not a drop): the move is kept for the retry, nothing is remembered
  const failed = route(t, { permission: 'default' });
  await toClaude(failed.s);
  const realPerform = failed.s.runner.perform;
  failed.s.runner.perform = async () => ({ ready: false, error: 'The switch did not finish.' });
  await failed.s.controller.send('chat', { ...failed.ask, id: 'a' }, null, true);
  failed.s.runner.perform = realPerform;
  failed.s.state.patch('chat', { turn: 'idle', pendingSwitch: null });
  assert.equal(await pickedAgain(failed, 'b'), true, 'a failed start was no refusal');
  // a drop that did not come from Global Auto's own pick (an agent's tool recorded it) is not Global Auto's to remember
  const tool = route(t, { permission: 'read-only' });
  await toClaude(tool.s);
  tool.s.state.patch('chat', { pendingSwitch: { ...AUTO } });
  await tool.s.controller.send('chat', { ...tool.ask, id: 'a' }, null, true);
  assert.equal(await pickedAgain(tool, 'b'), true);
  // a drop of Global Auto's own pick is remembered, and the chat's access changing releases it
  const own = route(t, { permission: 'read-only' });
  await toClaude(own.s);
  await own.s.controller.send('chat', { ...own.ask, id: 'a' }, null, true);
  assert.equal(await pickedAgain(own, 'b'), false);
});

test('Global Auto: the move that happened starts the ladder again, names the new agent and counts', async (t) => {
  const r = route(t, { permission: 'default', catalog: { modes: modes(['mopilot-ask', 'mopilot-full']) } });
  await toClaude(r.s);
  await r.s.controller.send('chat', { ...r.ask, id: 'one' }, null, true);
  assert.equal(r.s.controller.ref('chat').kind, 'acp:opencode');
  assert.equal(r.s.state.get('chat').autoRoute.harness, 'acp:opencode');
  assert.equal(r.s.chats.record('chat').meta.config.autoRouteState.switchedAt, 0);
  // a settled move nobody asked Global Auto for changes nothing of its own
  r.auto.switchSettled({ chatId: 'chat', ps: { harness: 'claude' }, dropped: false });
  assert.equal(r.s.state.get('chat').autoRoute.harness, 'acp:opencode');
});

/** The caller's own move, then the send: with Full access and the setting on, what the chat lands on. */
async function callerMove(t: any, record: (r: ReturnType<typeof route>) => Promise<unknown>) {
  const r = route(t, { permission: 'full-access', prefs: KEEP, catalog: { modes: modes(['mopilot-ask', 'mopilot-full']) } });
  await toClaude(r.s);
  await record(r);
  assert.equal(r.s.state.get('chat').pendingSwitch.auto, true, 'marked: nobody confirmed it in the window');
  await r.s.controller.send('chat', { id: 'm', text: 'go on', opts: { human: true } }, null, true);
  assert.equal(r.s.controller.ref('chat').kind, 'acp:opencode');
  assert.equal(modeOf(r.s), 'mopilot-ask', 'Full access lowered, whatever the setting says');
  assert.match(r.s.events.find((e: any) => e.kind === 'turnStarting')?.note.text, /Full access lowered to Ask for approval$/);
}

test('an agent tool always lowers Full access, the setting on', async (t) => {
  await callerMove(t, async ({ s, settings }) => {
    const fam = family();
    fam.children.chat = { parentId: 'top', name: 'chat', title: 'chat', cwd: '/w' };
    fam.orchestrator.o = {
      controller: s.controller,
      kinds: () => ['claude', 'acp:opencode'],
      usable: async () => true,
      said: () => 'move it to opencode please',
    };
    const host = fakeHost({ top: { settings: settingsFor('claude') }, chat: { settings: settingsFor('claude') } });
    host.switchHarness = settings.switchHarness;
    const { r, call } = registryFor(true);
    registerSessionControlTools(r, { orchestrator: fam.orchestrator, owner, host });
    const res = await call('top', 'set_session_harness', { session_id: 'chat', harness: 'acp:opencode' });
    assert.equal(res.ok, true, textOf(res));
  });
});

/** The side panel's own options over the same chat, as chromePanel.cjs wires them. */
const panelOver = ({ s }: ReturnType<typeof route>) =>
  createPanelOptions({
    live: {
      controller: s.controller,
      chats: s.chats,
      switchRunner: s.runner,
      acpHost: s.host,
      acpAdmission: { list: () => [{ id: 'opencode', catalog: { modes: modes(['mopilot-ask', 'mopilot-full']) } }] },
    },
    claude: {},
    prefs: () => KEEP,
    kindOf: (id: string) => s.controller.ref(id).kind,
    labelOf: (k: string | null) => k,
    usable: async () => true,
  });

test('the Chrome side panel always lowers Full access, the setting on', async (t) => {
  await callerMove(t, (r) => panelOver(r).switchTo({ chatId: 'chat', harness: 'acp:opencode' }));
});

test('the phone (its chat.switch request, through the panel) always lowers Full access, the setting on; the command line has no way to switch', async (t) => {
  await callerMove(t, async (r) => {
    const menus = panelOver(r);
    await remoteChat['chat.switch'](
      { ops: { switchHarness: (p: any) => menus.switchTo(p) } },
      {},
      { chatId: 'chat', harness: 'acp:opencode' },
    );
  });
  // the command line reaches neither the phone's switch request nor the agent tool
  assert.ok(NEVER.methods.includes('chat.switch'));
  for (const c of Object.values(COMMANDS) as any[])
    assert.ok(c.method !== 'chat.switch' && c.tool !== 'set_session_harness', 'no command switches agents');
});

test('Global Auto being told how its move settled can fail without losing the message', async (t) => {
  const r = route(t, { permission: 'default', catalog: { modes: modes(['mopilot-ask', 'mopilot-full']) } });
  r.s.controller.onSwitchSettled = async () => {
    throw new Error('x');
  };
  await toClaude(r.s);
  await r.s.controller.send('chat', { ...r.ask, id: 'one' }, null, true);
  assert.equal(r.s.controller.ref('chat').kind, 'acp:opencode');
});
