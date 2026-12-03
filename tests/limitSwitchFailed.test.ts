// An automatic usage-limit switch that does not settle is not left chosen (session/limitContinue.cjs), on the real controller and its session store, and a switch chosen meanwhile stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig, clock, CHAT } from './support/limit-continuation-harness.ts';
import { tick, selectSegment } from './support/controller/fixture.ts';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { LimitContinuation, SETTLE_MS } = require('../electron/session/limitContinue.cjs');

test('a usage-limit switch the harness cannot settle does not stay chosen for the user’s next message', async () => {
  for (const chosen of [null, { harness: 'acp:goose', mode: 'auto' }]) {
    const t = await rig();
    t.abort.abort();
    const limit = new LimitContinuation({
      controller: t.c,
      resumeEnabled: () => false,
      switchEnabled: () => true,
      exhausted: () => true,
      choose: async () => 'claude',
      resetAt: () => null,
      send: (chatId: string, item: any) => t.c.send(chatId, item, null, true),
    });
    t.c.switcher = {
      perform: async () => {
        if (chosen) t.state.patch(CHAT, { pendingSwitch: chosen });
        return { ready: false, error: "Couldn't start Claude Code" };
      },
    };
    limit.hit(CHAT);
    limit.finished({ chatId: CHAT, turnId: 'limited' });
    clock.advance(SETTLE_MS);
    for (let i = 0; i < 20; i++) await tick();
    assert.equal(t.s(CHAT).pendingSwitch?.harness ?? null, chosen?.harness ?? null);
  }
});

test('without the order, a switch that settled before its message failed is where the limit’s turn ends', async () => {
  const t = await rig();
  t.abort.abort();
  const sent: string[] = [];
  const limit = new LimitContinuation({
    controller: t.c,
    resumeEnabled: () => true,
    switchEnabled: () => true,
    exhausted: () => true,
    choose: async () => 'claude',
    resetAt: () => clock.now() + 60_000,
    send: async (chatId: string) => {
      sent.push(chatId);
      selectSegment(t.c, t.chats, chatId, [['claude', 'native-claude']]);
      return { action: 'failed', error: 'spawn claude ENOENT' };
    },
  });
  limit.hit(CHAT);
  limit.finished({ chatId: CHAT, turnId: 'limited' });
  clock.advance(SETTLE_MS);
  for (let i = 0; i < 20; i++) await tick();
  assert.equal(limit.owners.get(CHAT).kind, 'codex', 'the owner stays the turn’s: nothing more is sent for it');
  clock.advance(3_600_000);
  for (let i = 0; i < 20; i++) await tick();
  assert.equal(sent.length, 1);
});
