// An automatic fallback move is a switch with nobody to tap, and it never leaves a chat with more access than it had (#6336 A1, #6151): every current row against every set of rows the target offers, and through the real switch runner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessRank, autoAccess, switchAccess } from '../shared/switchAccess.mjs';
import { setup } from './support/acp-switch-world.ts';

const LADDER = ['read-only', 'default', 'auto-review', 'full-access'];
const FROM = ['plan', ...LADDER, 'something-the-agent-calls-its-own', null];
const base = { label: 'Target', fromLabel: 'Source' };

/** Every subset of the ladder's rows, each row id named after its permission. */
function subsets() {
  const out: { id: string; permission: string }[][] = [];
  for (let mask = 0; mask < 1 << LADDER.length; mask++)
    out.push(LADDER.filter((_, i) => mask & (1 << i)).map((p) => ({ id: p, permission: p })));
  return out;
}

test('autoAccess never picks a row above the chat’s own, for any current row and any rows the target has', () => {
  let carried = 0;
  let held = 0;
  for (const from of FROM) {
    // an agent's own mode, or one not known yet, reads as Ask: the floor a fresh chat starts on
    const own = accessRank(from) === null ? accessRank('default') : accessRank(from);
    for (const rows of subsets()) {
      for (const planId of [null, 'plan']) {
        const decision = switchAccess({ ...base, from, rows, planId });
        const auto = autoAccess(decision);
        if (!auto.go) {
          held += 1;
          assert.equal(auto.permission, null);
          continue;
        }
        carried += 1;
        assert.ok(
          (accessRank(auto.permission) as number) <= (own as number),
          `${from} -> ${rows.map((r) => r.permission)} plan=${planId}: landed on ${auto.permission}`,
        );
      }
    }
  }
  assert.ok(carried > 0 && held > 0, 'both outcomes are reached');
});

const modes = (ids: string[]) => ({ currentModeId: ids[0], availableModes: ids.map((id) => ({ id, name: id })) });
const modeOf = (s: any) => s.host.chats.get(s.controller.ref('chat').key).state.modes.currentModeId;
const ANCHOR: Record<string, number> = { plan: 0, 'mopilot-ask': 1, 'mopilot-full': 3 };

test('a fallback move onto a basic agent through the switch runner lands no wider than the chat was, or holds', async (t) => {
  const cases: [string, number][] = [
    ['plan', 0],
    ['read-only', 0],
    ['default', 1],
    ['full-access', 3],
  ];
  // an agent with a plan mode takes every chat somewhere safe; one without it has nowhere as safe for Plan and Read-only
  const targets: [string[], string[]][] = [
    [['mopilot-ask', 'plan', 'mopilot-full'], []],
    [
      ['mopilot-ask', 'mopilot-full'],
      ['plan', 'read-only'],
    ],
  ];
  // with the flag on, and with the server's kill: a move with nobody to tap keeps the same rule
  for (const flags of [['chat.switchKeepsAccess'], []])
    for (const [ids, holds] of targets) {
      const held: string[] = [];
      for (const [live, rank] of cases) {
        const s = setup(t, { modes: modes(ids), livePermission: live, flags });
        const out = await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto', auto: 'step' });
        if (out.ready) {
          assert.ok(ANCHOR[modeOf(s)] <= rank, `${live} landed on ${modeOf(s)}`);
          continue;
        }
        held.push(live);
        assert.match(out.error, /^Couldn't move to /, `${live} held with the fallback's own wording`);
      }
      assert.deepEqual(held, holds, `${ids}, flags ${flags}`);
    }
});
