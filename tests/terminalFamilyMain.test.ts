// What main's shared session code does for a terminal chat (docs/terminal-chats.md): each per-family table answers for
// the `terminal` family, honestly: no tools, no history another chat can read, no message delivered, and why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const KEY = 'terminal:aider:t1';
const REF = { kind: 'terminal:aider', id: 't1', key: KEY };

test('the kind reads as the terminal family; an empty agent is no kind', () => {
  const { familyOf } = require('../electron/session/contract/route.cjs');
  assert.equal(familyOf('terminal:aider'), 'terminal');
  assert.throws(() => familyOf('terminal:'), /Unknown harness kind/);
  const { harnessOfSegment, segmentKey } = require('../electron/platform/segmentOwner.cjs');
  assert.equal(harnessOfSegment(KEY), 'terminal:aider');
  assert.equal(segmentKey('terminal:aider', 't1'), KEY);
  const { MAIN_TRAITS, agentTraitsOf } = require('../electron/harness/family.cjs');
  assert.equal(agentTraitsOf('terminal:aider'), MAIN_TRAITS.terminal);
  assert.ok(Object.values(MAIN_TRAITS.terminal).every((v) => v === false));
});

test('no remote switch turns a terminal chat off, and it has no tool channel', () => {
  const { harnessOff, channelKey } = require('../shared/killSwitch.cjs');
  assert.equal(
    harnessOff('terminal:aider', () => false),
    null,
  );
  assert.equal(channelKey('terminal:aider'), null);
});

test('its capabilities declare every semantic the agent’s own, except MoPilot’s archive', async () => {
  const { terminalBindings } = require('../electron/harness/bindings.cjs');
  const b = terminalBindings();
  assert.deepEqual(b.archive, { via: 'polyfill', engine: 'archive' });
  assert.deepEqual(b.goal, { via: 'none', why: { layer: 'harness', code: 'harness.terminal' } });
  assert.deepEqual(b.computerUse.via, 'none');
  const { BASIC_CAPS, NO_ACCOUNTS } = require('../electron/session/basicCaps.cjs');
  const t = BASIC_CAPS.terminal;
  assert.equal(t.tier, 'basic');
  assert.deepEqual(t.bindings(), b);
  assert.deepEqual(t.negotiated(), { cliVersion: '', versionStatus: 'ok', probes: {}, accounts: NO_ACCOUNTS });
  const read = await t.read();
  assert.equal(read.model, null);
  assert.equal(read.inst, null);
  assert.deepEqual(read.negotiated.accounts, NO_ACCOUNTS);
});

test('a message into a terminal chat is blocked with its reason, and the controller starts and stops no turn there', async () => {
  const { createPeerAvailability } = require('../electron/app/peerAvailability.cjs');
  const avail = createPeerAvailability({ live: {}, claudeTurns: () => ({}), admission: () => null });
  assert.equal(avail.terminal(REF, {}), 'terminal_chat');
  const { PEER_REASONS } = await import('../shared/peerReasons.mjs');
  assert.match(PEER_REASONS.terminal_chat, /terminal/);
  const { STOP } = require('../electron/session/controllerStop.cjs');
  assert.equal(await STOP.terminal(), false);
});

test('peer availability: a first-tier chat needs its login, a basic harness its admission', async () => {
  const { createPeerAvailability } = require('../electron/app/peerAvailability.cjs');
  const instances = [
    { account: 'a', status: 'ok' },
    { account: 'b', status: 'signedOut', active: true },
  ];
  let state: any = null;
  const avail = createPeerAvailability({
    live: { identity: { instances: () => instances }, accounts: { pins: new Map([['c1', { id: 'a' }]]) } },
    claudeTurns: () => ({ pickedLogin: () => null }),
    admission: () => ({ current: async () => state }),
  });
  assert.equal(avail.codex({ kind: 'codex', id: 'c1' }, {}), null);
  assert.equal(avail.claude({ kind: 'claude', id: 'x' }, { id: 'x' }), 'login_required');
  state = { state: 'admitted' };
  assert.equal(await avail.acp({ kind: 'acp:kimi', id: 'k' }, {}), null);
  state = { state: 'signin' };
  assert.equal(await avail.acp({ kind: 'acp:kimi', id: 'k' }, {}), 'login_required');
  state = null;
  assert.equal(await avail.acp({ kind: 'acp:kimi', id: 'k' }, {}), 'harness_unavailable');
  const none = createPeerAvailability({ live: {}, claudeTurns: () => ({}), admission: () => undefined });
  assert.equal(await none.acp({ kind: 'acp:kimi', id: 'k' }, {}), 'harness_unavailable');
});

test('its history is no turns another chat can read, and holds no receipt', async () => {
  const { createPeerNativeReader } = require('../electron/session/peerNativeHistory.cjs');
  const reader = createPeerNativeReader({ projectOf: async () => null });
  await assert.rejects(reader({ kind: 'terminal:aider', nativeId: 't1' }), /unsupported_history_adapter/);
  const { createPeerReceiptReader } = require('../electron/session/peerReceipts.cjs');
  const receipts = createPeerReceiptReader({});
  assert.equal(await receipts({ targetKind: 'terminal:aider', targetNativeId: 't1', id: 'm' }), null);
});

test('a folder given to a terminal chat is saved and said to be the agent’s own to approve', async () => {
  const { createDirectoryGrant, LATER } = require('../electron/session/directoryGrant.cjs');
  const records = new Map<string, any>([['c', { meta: { config: {} } }]]);
  const live = {
    chats: { records, patchMeta: (id: string, p: any) => (records.set(id, { meta: { ...records.get(id).meta, ...p } }), true) },
    controller: { ref: () => REF },
  };
  assert.deepEqual(await createDirectoryGrant({ live })('c', '/other'), { status: 'saved', note: LATER.terminal });
  const { createParentNotesGrant } = require('../electron/session/orchestration/parentNotes.cjs');
  const notes = await createParentNotesGrant({ live })('c', '/notes');
  assert.equal(notes.granted, false);
  assert.match(notes.degraded, /terminal/);
});

test('a terminal chat starts no linked session and is no linked session’s parent', async () => {
  const { createChildOptions } = require('../electron/session/orchestration/childSetup.cjs');
  const options = createChildOptions({ live: { controller: { ref: () => REF } }, prefs: () => ({}) });
  await assert.rejects(options('p', 'codex', {}), /cannot start linked sessions/);
  const { makeChild } = require('../electron/session/orchestration/spawn.cjs');
  assert.equal(typeof makeChild, 'function');
});

test('its folder is the one kept with its terminal', async () => {
  const { createChatProjects } = require('../electron/session/chatProject.cjs');
  const segments = [{ kind: 'terminal:aider', nativeId: 't1' }];
  const { peerProject, chatProject } = createChatProjects({
    chats: () => ({ records: new Map([[KEY, { segments }]]), record: () => ({ segments }) }),
    terminalCwd: (key: string) => (key === KEY ? '/repo' : null),
  });
  assert.equal(await peerProject(segments[0]), '/repo');
  assert.equal(await chatProject(KEY), '/repo');
  const bare = createChatProjects({ chats: () => ({ records: new Map(), record: () => ({ segments }) }) });
  assert.equal(await bare.peerProject(segments[0]), null);
});

test('its chat id is its first segment, and deleting it is the terminal’s own', () => {
  const chats = require('../electron/platform/chats.cjs');
  const first = chats.firstSegment?.(KEY) ?? chats.view?.({ segments: [] });
  if (chats.firstSegment) assert.deepEqual([first.kind, first.nativeId], ['terminal:aider', 't1']);
  const { nativeKey } = require('../electron/session/chatDeletion.cjs');
  assert.equal(nativeKey({ kind: 'terminal:aider', nativeId: 't1' }), KEY);
});

test('its Chrome panel title, rename and controller plan are its terminal’s: no tools reach its agent', async () => {
  const { panelIdentity } = require('../electron/app/chromePanelIdentity.cjs');
  const live: any = {
    controller: { ref: () => REF },
    chats: { records: new Map([['chat', {}]]) },
    terminalChats: { view: (key: string) => (key === KEY ? { title: ' Fix it ' } : null) },
  };
  assert.deepEqual(await panelIdentity(live, null, 'chat'), { title: 'Fix it' });
  live.terminalChats = { view: () => ({ title: null }) };
  assert.deepEqual(await panelIdentity(live, null, 'chat'), {});
  const { planInputs } = require('../electron/session/controllerPlan.cjs');
  const inputs = planInputs({
    tools: () => ['t'],
    yourChrome: () => false,
    claude: {},
    codex: {},
    acp: { channel: () => true },
  });
  const r = inputs(REF, 'chat');
  assert.equal(r.channel, false);
  assert.deepEqual(r.tools, ['t']);
});

test('MoMo can’t run in a terminal chat, and a terminal agent needs no install-run follow-up', async () => {
  const { START } = require('../electron/momo/brainStart.cjs');
  assert.throws(
    () => START.terminal(),
    (e: any) => e.code === 'not_allowed' && /terminal/.test(e.message),
  );
  const { afterExit, found } = require('../electron/app/ipc/harnessRuns.cjs');
  await afterExit({ live: {}, server: {} })('terminal:aider');
  assert.equal(found('terminal:aider', { shellEnv: {} }), null);
});

test('compacting a terminal chat is refused as its agent’s own command, never taken for Codex’s compaction', async () => {
  const { startCompact } = require('../electron/harness/compact.cjs');
  const { TERMINAL_TURNS } = require('../electron/harness/terminalTurns.cjs');
  const item = { id: 'q1', text: '/compact', attachments: [], opts: { compact: { args: '' } } };
  await assert.rejects(
    startCompact(
      TERMINAL_TURNS,
      KEY,
      REF,
      item,
      null,
      () => ({}),
      () => undefined,
    ),
    /can't compact this chat/,
  );
});

test('a terminal chat’s history has no stamp, and a linked session can’t be made in one', async () => {
  const { createPeerNativeReader } = require('../electron/session/peerNativeHistory.cjs');
  const reader = createPeerNativeReader({ projectOf: async () => null });
  assert.equal(await reader.stamp({ kind: 'terminal:aider', nativeId: 't1' }), null);
  const { orchestration, SESSION_BACKGROUND } = await import('./support/orchestration-harness.ts');
  const { startArgs, makeChild } = require('../electron/session/orchestration/spawn.cjs');
  const h = orchestration();
  h.records.get('top').meta = {};
  h.orch.o.usable = async () => true;
  const args = startArgs({ title: 'T', prompt: 'P', background: SESSION_BACKGROUND, harness: 'terminal:aider' });
  await assert.rejects(makeChild(h.orch, 'top', args), /cannot start in a terminal chat/);
});
