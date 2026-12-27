// Plan stays on while its switch is on: from one basic agent to the next, on a message that does not name it, and what a chat goes back to after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup } from './support/acp-switch-world.ts';

const require = createRequire(import.meta.url);
const { SessionStore } = require('../electron/session/state.cjs');
const { ChatController } = require('../electron/session/controller.cjs');
const { accessRow } = require('../electron/session/switchPreflight.cjs');
const { turnParams } = require('../electron/harness/codexParams.cjs');
const { claudeTurnSettings } = require('../electron/harness/claude/turnSettings.cjs');
const { typed } = require('../electron/app/chromePanelInput.cjs');
const quirks = require('../electron/harness/quirks/index.cjs');

const FLAGS = ['chat.switchKeepsAccess'];
const ANCHORS = { plan: 'readOnly', chat: 'readOnly', 'mopilot-ask': 'ask', approve: 'ask', auto: 'auto', 'mopilot-full': 'full' };
/** A session that has these modes as its `mode` option, the way opencode and Kimi declare them. */
const session = (ids: string[], currentValue = ids[0]) => ({
  sessionId: `native-${ids.join()}`,
  configOptions: [
    { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue, options: ids.map((value) => ({ value, name: value })) },
  ],
});
const OPENCODE = ['mopilot-ask', 'plan', 'mopilot-full'];

/** A chat with Plan on, moved from Codex to opencode, and an agent with the modes `next` to move on to; with `first`, the chat is still on Codex and those are the first agent's modes. */
async function planned(t: any, next: string[] = [], first?: string[]) {
  const sessions = first ? [session(first)] : [session(OPENCODE), session(next)];
  let current: any;
  const s = setup(t, {
    newSession: async () => (current = sessions.shift()),
    setConfig: (p: any) =>
      (current = session(
        current.configOptions[0].options.map((v: any) => v.value),
        p.value,
      )),
    anchors: ANCHORS,
    livePermission: 'plan',
    flags: FLAGS,
  });
  const chat = () => s.host.chats.get(s.controller.ref('chat').key);
  const to = (harness: string) => s.runner.perform('chat', { harness, model: '', mode: 'auto' });
  await s.chats.patchMeta('chat', { config: { permission: 'default' } });
  if (!first) assert.equal((await to('acp:opencode')).ready, true);
  return {
    s,
    to,
    mode: () => chat().state.configOptions[0].currentValue,
    back: () => chat().planBefore?.value,
    chat,
    errors: () => s.events.filter((e: any) => e.kind === 'toast' && e.tone === 'error').map((e: any) => e.text),
  };
}

test('Plan goes from one basic agent to the next as Plan, and never as the access it goes back to', async (t) => {
  const own = await planned(t, OPENCODE);
  assert.equal(own.mode(), 'plan');
  assert.equal(accessRow({ switchRunner: own.s.runner }, 'chat'), 'plan', 'what Global Auto remembers a refusal against');
  await own.to('acp:kimi');
  assert.equal(own.mode(), 'plan');
  assert.equal(own.back(), 'mopilot-ask', 'and it still knows what Plan goes back to');

  // no plan mode, as Goose: Read-only, not the mode that asks
  const none = await planned(t, ['approve', 'chat', 'auto']);
  await none.to('acp:kimi');
  assert.equal(none.mode(), 'chat');

  // neither: the chat stays where it is and the switch says why
  const open = await planned(t, ['approve', 'auto']);
  const out = await open.to('acp:kimi');
  assert.equal(out.ready, false);
  assert.match(out.error, /has no plan mode\. This chat is Plan now\. Staying on/);
  assert.equal(open.s.controller.ref('chat').kind, 'acp:opencode');

  // switched off since: the access Plan goes back to is the chat's again
  const off = await planned(t, ['approve', 'chat', 'auto']);
  off.s.runner.sessions = { get: () => ({ permission: null, plan: false }) };
  assert.equal(accessRow({ switchRunner: off.s.runner }, 'chat'), 'default');
  await off.to('acp:kimi');
  assert.equal(off.mode(), 'approve');
});

test('Plan over Full access moves to Claude Code without asking: the chat plans, and goes back to asking', async (t) => {
  const p = await planned(t);
  p.chat().planBefore.value = 'mopilot-full';
  assert.equal((await p.to('claude')).ready, true);
  const { meta, segments } = p.s.chats.record('chat');
  assert.equal(meta.config.permission, 'default');
  assert.deepEqual(segments.at(-1).handoff.lowered, { from: 'full-access', to: 'default' }, 'said in the divider, with the way back');
});

test('Plan switched on before any message is Plan for a switch too, from Codex and from a basic agent', async (t) => {
  const GOOSE = ['approve', 'chat', 'auto'];
  const on = (p: any) => (p.s.runner.sessions = { get: () => ({ permission: 'default', plan: true }) });
  // the last turn ran asking, and the agent hears of Plan with the next message
  const codex = await planned(t, [], GOOSE);
  on(codex);
  assert.equal(accessRow({ switchRunner: codex.s.runner }, 'chat'), 'plan');
  await codex.to('acp:kimi');
  assert.equal(codex.mode(), 'chat');

  const basic = await planned(t, GOOSE);
  await basic.s.host.setConfigOption(basic.chat().key, 'mode', 'mopilot-ask');
  assert.equal(basic.mode(), 'mopilot-ask');
  on(basic);
  await basic.to('acp:kimi');
  assert.equal(basic.mode(), 'chat');

  // over Full access: no question the sheet did not put, lowered and said
  const full = await planned(t, [], GOOSE);
  full.s.chats.patchMeta('chat', { config: { permission: 'full-access' } });
  full.s.runner.sessions = { get: () => ({ permission: 'full-access', plan: true }) };
  assert.equal((await full.to('claude')).ready, true);
  assert.deepEqual(full.s.chats.record('chat').segments.at(-1).handoff.lowered, { from: 'full-access', to: 'default' });
});

test('Plan goes to an agent whose plan mode has another name as Plan, and still knows the way back', async (t) => {
  const copilot = quirks.describe('copilot');
  const modeOf = (row: string) => Object.keys(copilot.anchors).find((id) => copilot.anchors[id] === row)!;
  const p = await planned(t, [modeOf('ask'), copilot.plan.mode]);
  const describe = p.s.runner.acpQuirks.describe;
  p.s.runner.acpQuirks.describe = (id: string) => (id === 'kimi' ? copilot : describe(id));
  await p.to('acp:kimi');
  assert.equal(p.mode(), copilot.plan.mode);
  assert.equal(p.back(), modeOf('ask'));
  assert.deepEqual(
    p.s.events.filter((e: any) => /no plan mode/.test(e.text ?? '')),
    [],
  );
});

test("a plan mode picked as the agent's own goes back to asking, not to what the chat had on an agent before", async (t) => {
  const p = await planned(t);
  const describe = p.s.runner.acpQuirks.describe;
  p.s.runner.acpQuirks.describe = (id: string) => ({ ...describe(id), agentModes: ['plan'] });
  await p.s.chats.patchMeta('chat', { config: { permission: 'auto-review' } });
  p.chat().planBefore = null;
  await p.to('claude');
  const { permission, planBasePermission } = p.s.chats.record('chat').meta.config;
  assert.deepEqual([permission, planBasePermission], ['plan', 'default']);
});

/** What each harness makes of the message it is handed, with Full access saved for the chat. */
const RUNS: Record<string, (item: any) => unknown> = {
  codex: (item) => turnParams('t', 'c', item, { permission: 'full-access' }, '/repo').collaborationMode.mode,
  claude: (item) =>
    claudeTurnSettings(
      {
        prefs: () => ({}),
        accountOf: () => null,
        savedSettings: () => ({ permission: 'full-access' }),
        own: new Map(),
        pinnedModel: () => null,
        pinnedEffort: () => null,
        probeInfo: () => null,
      },
      'chat',
      item.opts,
    ).permission,
  'acp:gemini': (item) => (item.opts.plan ? 'plan' : 'as it is'),
};

for (const [kind, runs] of Object.entries(RUNS))
  test(`${kind}: a message that does not name Plan runs in the chat's Plan while that is on`, async () => {
    const items: any[] = [];
    const adapter = { startTurn: async (_id: string, _ref: any, item: any) => (items.push(item), { started: true, turnId: item.id }) };
    const state = new SessionStore();
    const records = new Map([['chat', { segments: [{ kind, nativeId: 'n' }], meta: {} }]]);
    const chats = { records, record: (id: string) => records.get(id) };
    const controller = new ChatController({ state, chats, codex: adapter, claudeTurns: adapter, acpTurns: adapter });
    let n = 0;
    const send = async (opts: any, more = {}) => {
      const out = await controller.send('chat', { id: `m${++n}`, text: 'go on', attachments: [], opts, ...more }, null, true);
      assert.equal(out.action, 'started');
      controller.end('chat');
      return items.at(-1);
    };
    // the phone's message, a linked session's report, and a button's
    const phone = typed({ text: 'go on', model: null, effort: null, attachments: [] }, { take: () => [] }, [], []).opts;
    const report = { sideSession: { id: 'done' } };
    state.patch('chat', { plan: true });
    for (const item of [await send(phone), await send({ human: false }, report), await send({ human: true })])
      assert.equal(runs(item), 'plan');
    // one that says it leaves Plan does, and one with a permission of its own runs on that
    assert.equal((await send({ human: true, plan: false })).opts.plan, false);
    assert.equal((await send({ human: false, permission: 'read-only' })).opts.plan, undefined);
    state.patch('chat', { plan: false });
    assert.equal((await send(phone)).opts.plan, undefined);
  });

test('a message that did not start waits as it was sent, and runs as the chat stands when it goes', async () => {
  const taken: any[] = [];
  let up = false;
  const adapter = {
    startTurn: async (_id: string, _ref: any, item: any) => (
      taken.push(item.opts.plan), up ? { started: true, turnId: item.id } : { error: 'down' }
    ),
  };
  const state = new SessionStore();
  const records = new Map([['chat', { segments: [{ kind: 'codex', nativeId: 'n' }], meta: {} }]]);
  const controller = new ChatController({ state, chats: { records, record: (id: string) => records.get(id) }, codex: adapter });
  state.patch('chat', { plan: true });
  await controller.send('chat', { id: 'm', text: 'go on', attachments: [], opts: { human: true } }, null, true);
  assert.deepEqual(state.get('chat').queue[0].opts, { human: true });
  up = true;
  state.patch('chat', { plan: false });
  await controller.sendNow('chat', 'm', null, true);
  assert.deepEqual(taken, [true, undefined]);
  // one that named Plan itself keeps it
  up = false;
  controller.end('chat');
  await controller.send('chat', { id: 'own', text: 'plan it', attachments: [], opts: { human: true, plan: true } }, null, true);
  assert.equal(state.get('chat').queue[0].opts.plan, true);
});
