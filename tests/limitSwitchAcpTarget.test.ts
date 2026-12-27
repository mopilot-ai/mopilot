// A usage-limit switch onto an admitted ACP harness settles through the real switcher: the chat moves in place to a new
// ACP session with a transcript handoff (no summary), Continue runs there, and the divider names the target's billing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup, selectSegment } from './support/controller/fixture.ts';

const require = createRequire(import.meta.url);
const { LimitContinuation } = require('../electron/session/limitContinue.cjs');
const { SwitchRunner } = require('../electron/session/switch.cjs');
const { switchDivider } = require('../shared/handoff.mjs');

const CHAT = 'limit-acp';

function rig(from = 'claude', to: { harness: string; billing?: string } | string = { harness: 'acp:kimi', billing: 'subscription' }) {
  const h = setup();
  selectSegment(h.c, h.chats, CHAT, [[from, 'source-session']]);
  const opened: any[] = [];
  const events: any[] = [];
  const runner = new SwitchRunner({
    chats: h.chats,
    ref: (id: string) => h.c.ref(id),
    invalidate: () => h.c.invalidate(),
    claim: (k: string, id: string) => h.c.claim(k, id),
    unclaim: (k: string, id: string) => h.c.unclaim(k, id),
    changed() {},
    prefs: () => ({ model: 'gpt-6.1-sol', claudeSelection: { model: 'opus' } }),
    home: '/scratch',
    emit: (event: any) => events.push(event),
    git: { info: async () => null, status: async () => null },
    permissionParams: () => ({}),
    codex: {
      startThread: async () => {
        throw new Error('not this harness');
      },
      ensureResumed: async () => {},
      threadTurns: async () => ({ data: [], nextCursor: null }),
      cwdOf: () => '/scratch',
    },
    claude: { isFresh: () => true, cwdOf: () => '/scratch', registerSession() {} },
    acpHost: {
      chats: new Map(),
      history: async () => [],
      ensure: async (key: string, o: any) => {
        opened.push({ key, ...o });
        // its modes are Kimi Code's own (the quirks anchor Default to Ask): the chat's access stands on one of them
        return {
          key,
          sessionId: key.split(':').at(-1),
          agent: { caps: {} },
          state: { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] } },
        };
      },
      emitEvent: (e: any) => events.push({ acp: e }),
    },
  });
  h.c.switcher = runner;
  const limit = new LimitContinuation({
    controller: h.c,
    resumeEnabled: () => false,
    switchEnabled: () => true,
    exhausted: () => true,
    choose: async () => to,
    resetAt: () => null,
    send: (chatId: string, item: any) => h.c.send(chatId, item, null, true),
  });
  const owner = { chatId: CHAT, kind: from, turnId: 'limited-turn', timer: null, itemId: null, afterSwitch: false };
  limit.owners.set(CHAT, owner);
  return { ...h, limit, owner, opened, events };
}

for (const from of ['claude', 'codex']) {
  test(`a ${from} chat at its limit continues on an admitted ACP harness in place, with its billing in the divider`, async () => {
    const t = rig(from);
    await t.limit.settle(t.owner);
    assert.equal(t.opened.length, 1);
    assert.match(t.opened[0].key, /^acp:kimi:/);
    assert.equal(t.opened[0].chatId, CHAT);
    const seg = t.chats.record(CHAT).segments.at(-1);
    assert.equal(seg.kind, 'acp:kimi');
    assert.equal(seg.handoff.mode, 'auto', 'an ACP target takes the transcript handoff, never a summary');
    assert.equal(seg.model, null, 'the ACP agent keeps its own saved model');
    const run = t.execs.at(-1);
    assert.equal(run?.ref.kind, 'acp:kimi');
    assert.equal(run?.item.text, 'Continue');
    assert.equal(run?.item.opts.note.text, 'Usage limit reached. Continued on Kimi Code (subscription)');
    assert.match(run?.item.opts.prefix, /^<sage-handoff from="/);
    assert.equal(t.state.get(CHAT).pendingSwitch, null);
  });
}

test('a pick with no billing (an older caller) keeps the ordinary divider', async () => {
  const t = rig('claude', 'acp:kimi');
  await t.limit.settle(t.owner);
  assert.equal(t.execs.at(-1)?.item.opts.note.text, 'Claude Code → Kimi Code');
});

test('the limit divider names the model when the switch carries one, and wins over a return’s', () => {
  const div = (billing: unknown, back = false) => switchDivider('Codex', 'Claude Code', 'Opus', billing, back);
  assert.equal(div('API key, billed per use', true), 'Usage limit reached. Continued on Claude Code (API key, billed per use) · Opus');
  assert.equal(
    switchDivider('Codex', 'Kimi Code', '', 'billing not known', false),
    'Usage limit reached. Continued on Kimi Code (billing not known)',
  );
  assert.equal(div(null, true), 'Back on Claude Code');
  assert.equal(div('', false), 'Codex → Claude Code · Opus');
});
