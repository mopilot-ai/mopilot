// The A1 invariant (#6336): for every pair of harnesses and every access level the chat can be at, a switch ends with at least the restriction the chat had,
// or it stays on the current agent until the user taps a choice that names the looser level. Targets are read through the real `targetModes`
// (electron/session/switchPermission.cjs), not a second hand-rolled copy of its anchor/agentModes filter — the A1 review (#6336) found the renderer's
// own copy had quietly drifted onto a narrower, separately-authored field (permissionModes) that most ACP harnesses never declare.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { MAY, accessRank, switchAccess, resolveAccess } from '../shared/switchAccess.mjs';
import { ACP_IDS } from '../shared/harnessCatalog.mjs';

export const GUARDS = ['shared/switchAccess.mjs', 'electron/session/switchPermission.cjs', 'shared/acpMode.mjs'];

const require = createRequire(import.meta.url);
const quirks = require('../electron/harness/quirks/index.cjs');
const { targetModes } = require('../electron/session/switchPermission.cjs');
const LEVELS = ['plan', 'read-only', 'default', 'auto-review', 'full-access'];
const TIER = ['read-only', 'default', 'auto-review', 'full-access'].map((id) => ({ id, permission: id }));
const runner = { acpQuirks: { describe: (id: string) => quirks.describe(id) } };

/**
 * A harness as a switch target sees it, through the real `targetModes`: the modes that stand on a row, its own plan
 * mode, and what it truly lands on (`current`: a mode the invariant treats as its default, to exercise `landing`).
 */
function target(id: string, current: string | null = null) {
  if (id === 'codex' || id === 'claude') return { id, label: id, rows: TIER, planId: 'plan' as string | null, landing: null };
  const q = quirks.describe(id);
  // every mode the invariant can know about with no live session: its quirks' anchored modes, plus its own agent modes
  const options = [...new Set([...Object.keys(q?.anchors ?? {}), ...(q?.agentModes ?? [])])].map((m) => ({ id: m, name: m }));
  const control = { via: 'mode' as const, configId: null as string | null, current: current ?? options[0]?.id ?? null, options };
  const { rows, planId, landing } = targetModes(runner, id, control);
  return { id, label: id, rows, planId, landing };
}

const HARNESSES = ['codex', 'claude', ...ACP_IDS];

test('no switch between any two harnesses widens access without a named choice', () => {
  let checked = 0;
  for (const from of HARNESSES) {
    for (const to of HARNESSES) {
      if (from === to) continue;
      const tgt = target(to);
      for (const level of LEVELS) {
        const d = switchAccess({ from: level, rows: tgt.rows, planId: tgt.planId, landing: tgt.landing, label: to, fromLabel: from });
        const untapped = resolveAccess(d, undefined);
        if (untapped.go) {
          // what lands must be at least as restrictive as the chat's level
          assert.ok(untapped.permission !== null, `${from} → ${to} at ${level}: lands on a row`);
          assert.ok(
            (accessRank(untapped.permission) as number) <= (accessRank(level) as number),
            `${from} → ${to} at ${level} landed on ${untapped.permission}`,
          );
        } else {
          assert.ok(d.kind === 'ask' || d.kind === 'blocked', `${from} → ${to} at ${level}: only a decision with choices stays`);
          assert.equal((d as any).choices[0].id, 'stay', 'the default is to stay');
          for (const c of (d as any).choices.slice(1)) {
            assert.match(c.label, /^Switch/, 'a looser level is named in its choice');
            // every id names the permission it would apply (or the 'stay' sentinel): never a bare position, so a
            // decision recomputed after the tap still finds the same choice, or none at all, never a different one
            assert.match(c.id, /^allow-(?:[a-z-]+|own-(?:rules|[a-z-]+))$/, `${c.id} names what it applies`);
            // a choice is never the vague "its own rules" when the target's own mode's real risk is known
            if (tgt.landing?.permission) assert.doesNotMatch(c.label, /uses its own access rules/);
          }
          assert.equal(resolveAccess(d, 'stay').go, false);
        }
        checked++;
      }
    }
  }
  assert.ok(checked > 4000);
});

test('Full access never carries untapped, and an ACP target with no row at or below the level is a blocked decision, not a silent carry', () => {
  for (const to of HARNESSES.filter((h) => h !== 'claude')) {
    const tgt = target(to);
    const d = switchAccess({
      from: 'full-access',
      rows: tgt.rows,
      planId: tgt.planId,
      landing: tgt.landing,
      label: to,
      fromLabel: 'claude',
    });
    if (tgt.rows.some((r) => r.permission === 'full-access')) assert.equal(d.kind, 'ask');
    else assert.ok(d.kind === 'carry' || d.kind === 'blocked');
  }
  const none = target('dsh');
  assert.deepEqual(none.rows, []);
  const d = switchAccess({ from: 'read-only', rows: none.rows, label: 'dsh', fromLabel: 'claude' });
  assert.equal(d.kind, 'blocked');
  assert.match((d as any).choices[1].label, /uses its own access rules/);
});

test("an unknown current row (an agent's own unanchored mode) is never a free pass to the target's own default", () => {
  for (const to of HARNESSES.filter((h) => h !== 'claude')) {
    const tgt = target(to);
    const unknown = switchAccess({
      from: 'not-a-row',
      rows: tgt.rows,
      planId: tgt.planId,
      landing: tgt.landing,
      label: to,
      fromLabel: 'claude',
    });
    const asDefault = switchAccess({
      from: 'default',
      rows: tgt.rows,
      planId: tgt.planId,
      landing: tgt.landing,
      label: to,
      fromLabel: 'claude',
    });
    assert.deepEqual(unknown, asDefault, `${to}: an unknown source must read exactly as Ask`);
  }
});

test('a target whose own mode the switch would land on (an agent mode, never set explicitly) names the real level that mode anchors to, not a generic fallback', () => {
  let named = 0;
  for (const to of ACP_IDS) {
    const q = quirks.describe(to);
    const agentModes: string[] = q?.agentModes ?? [];
    const anchors: Record<string, string> = q?.anchors ?? {};
    for (const mode of agentModes) {
      const tgt = target(to, mode);
      if (tgt.rows.length) continue; // only the no-row ("own rules") choice is in question here
      const d = switchAccess({
        from: 'read-only',
        rows: tgt.rows,
        planId: tgt.planId,
        landing: tgt.landing,
        label: to,
        fromLabel: 'claude',
      });
      if (d.kind !== 'blocked') continue;
      const anchor: string = Object.hasOwn(anchors, mode) ? (anchors[mode] as string) : 'ask';
      const permission = ({ readOnly: 'read-only', ask: 'default', auto: 'auto-review', full: 'full-access' } as Record<string, string>)[
        anchor
      ];
      const choice = (d as any).choices[1];
      assert.equal(choice.label, `Switch; ${to} will ${MAY[permission]}`, `${to}'s ${mode} anchors to ${anchor}`);
      assert.equal(choice.id, `allow-own-${permission}`);
      named++;
    }
  }
  assert.ok(named > 0, 'at least one real ACP harness has an agent mode with no row, to exercise the naming');
});
