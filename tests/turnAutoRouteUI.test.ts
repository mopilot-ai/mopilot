// Per-turn Auto routing transparency: each Auto-routed message displays its selected harness, model and effort after the turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { h, render, setStore, turn } from './support/thread-view/fixture.ts';

const require = createRequire(import.meta.url);
const { windowPatch } = require('../electron/platform/windowMetaPatch.cjs');

const { TurnView } = await import('../src/components/thread/view/TurnView.tsx');
const { TurnAutoRoute } = await import('../src/components/thread/view/TurnAutoRoute.tsx');
const { HarnessMark } = await import('../src/components/harness/marks.tsx');
const { autoRouteHarnessName, autoRouteModelName, autoRouteSummary } = await import('../src/session/harness/autoRoute.ts');

const replyTurn = (id: string, text = 'Done', extra: Record<string, unknown> = {}) =>
  turn(id, [{ type: 'agentMessage', id: `a-${id}`, text }], { status: 'completed', ...extra });

const viewOf = (t: ReturnType<typeof turn>, extra: Record<string, unknown> = {}) =>
  h(TurnView, {
    turn: t,
    cwd: '/w',
    threadId: 'chat',
    ux: 'dots',
    isLast: true,
    live: false,
    readOnly: false,
    questionAnswers: new Map<string, Record<number, string>>(),
    runningCalls: new Set<string>(),
    ...extra,
  });

test('non-Auto turns keep the exact MessageActions layout without an Auto route badge', async () => {
  setStore({ chatAutoRoutes: {} });
  const v = await render(viewOf(replyTurn('t1')));
  assert.ok(v.$('.message-actions'));
  assert.equal(v.$('[data-auto-route-mode]'), null);
  assert.equal(v.$('.footer'), null);
  await v.unmount();
});

test('Auto-routed turns show harness icon, harness name, model and effort across Codex, Claude (live and history) and ACP', async () => {
  setStore({
    claude: { models: [{ id: 'sonnet', label: 'Sonnet 4.6' }] },
    chatAutoRoutes: {
      chat: {
        'turn-cx': {
          mode: 'global',
          harness: 'codex',
          model: 'gpt-5.5',
          modelLabel: 'GPT-5.5',
          effort: 'high',
          reason: 'complex refactor',
          at: 1,
        },
        'claude-uuid': {
          mode: 'harness',
          harness: 'claude',
          model: 'sonnet',
          modelLabel: 'Sonnet 4.6',
          effort: 'medium',
          at: 2,
        },
        'at-antigravity': {
          mode: 'harness',
          harness: 'acp:antigravity',
          model: 'g4-neon',
          modelLabel: 'Gemini 4 Neon',
          effort: 'high',
          at: 3,
        },
        'at-mini': {
          mode: 'harness',
          harness: 'codex',
          model: 'gpt-5.5-mini',
          effort: null,
          at: 4,
        },
      },
    },
  });

  // Codex global turn (non-last turn still keeps its badge visible outside .message-actions)
  const cx = await render(viewOf(replyTurn('turn-cx'), { isLast: false }));
  const cxBadge = cx.$('[data-auto-route-mode="global"]')!;
  assert.ok(cxBadge);
  assert.equal(cxBadge.textContent, 'Codex · GPT-5.5 · High');
  assert.equal(cxBadge.parentElement!.dataset.tooltip, 'Auto (all harnesses): Codex · GPT-5.5 · High — complex refactor');
  assert.ok(cxBadge.querySelector('.harness-icon.codex'));
  assert.equal(cxBadge.closest('.message-actions'), null, 'badge stays visible even when earlier turn actions fade');
  await cx.unmount();

  // Claude live (ct-) and reloaded history (h-) match the same saved route
  for (const id of ['ct-claude-uuid', 'h-claude-uuid']) {
    const cl = await render(viewOf(replyTurn(id)));
    const badge = cl.$('[data-auto-route-mode="harness"]')!;
    assert.equal(badge.textContent, 'Claude Code · Sonnet 4.6 · Medium');
    assert.equal(badge.parentElement!.dataset.tooltip, 'Auto: Claude Code · Sonnet 4.6 · Medium');
    assert.ok(badge.querySelector('.harness-icon.claude'));
    await cl.unmount();
  }

  // ACP harness (Antigravity logo SVG)
  const ag = await render(viewOf(replyTurn('at-antigravity')));
  const agBadge = ag.$('[data-auto-route-mode="harness"]')!;
  assert.equal(agBadge.textContent, 'Antigravity · Gemini 4 Neon · High');
  assert.ok(agBadge.querySelector('.harness-icon.logo'));
  await ag.unmount();

  // Model without effort omits effort cleanly
  const mini = await render(viewOf(replyTurn('at-mini')));
  assert.equal(mini.$('[data-auto-route-mode]')!.textContent, 'Codex · GPT-5.5 Mini');
  await mini.unmount();
});

test('fallback turns, edited-card spacing, non-reply turns, and running/foreign guards behave accurately', async () => {
  setStore({
    chatAutoRoutes: {
      chat: {
        fb1: {
          mode: 'harness',
          harness: 'acp:antigravity',
          fallback: true,
          reason: 'This harness lists no models Auto can choose between.',
          at: 1,
        },
        fb2: {
          mode: 'global',
          harness: 'acp:custom-agent',
          model: 'm1',
          fallback: true,
          at: 2,
        },
      },
    },
    basicHarnesses: [{ id: 'custom-agent', label: 'Custom Agent', state: 'admitted' }],
  });

  // Fallback with no known model shows Default and reason in tooltip, even when a turn has no final text (e.g. error-only)
  const fb = await render(viewOf(turn('fb1', [], { status: 'completed', error: { message: 'boom' } })));
  const badge = fb.$('[data-auto-route-fallback="true"]')!;
  assert.equal(badge.textContent, 'Antigravity · Default');
  assert.equal(
    badge.parentElement!.dataset.tooltip,
    'Auto used the chat’s own selection: This harness lists no models Auto can choose between.',
  );
  assert.equal(fb.$('.message-actions'), null);
  await fb.unmount();

  // Fallback without reason and with custom basic harness (initial tile) + edited files spacing
  const fb2 = await render(
    viewOf(
      turn(
        'fb2',
        [
          { type: 'fileChange', id: 'fc1', status: 'completed', changes: [{ path: '/w/a.ts', kind: { type: 'update' } }] },
          { type: 'agentMessage', id: 'a-fb2', text: 'Updated' },
        ],
        { status: 'completed' },
      ),
    ),
  );
  const badge2 = fb2.$('[data-auto-route-fallback="true"]')!;
  assert.equal(badge2.querySelector('.text')!.textContent, 'Custom Agent · M1');
  assert.equal(badge2.parentElement!.dataset.tooltip, 'Auto (all harnesses) used the chat’s own selection');
  assert.equal(badge2.querySelector('.harness-icon.basic')?.textContent, 'C');
  assert.ok(fb2.$('.afterEdited'));
  await fb2.unmount();

  // Running turn and foreign turn show no Auto route badge
  const running = await render(
    viewOf(turn('fb1', [{ type: 'agentMessage', id: 'a', text: 'Working' }], { status: 'inProgress' }), { live: true }),
  );
  assert.equal(running.$('[data-auto-route-mode]'), null);
  await running.unmount();

  const foreign = await render(viewOf(replyTurn('fb1'), { foreign: true }));
  assert.equal(foreign.$('[data-auto-route-mode]'), null);
  await foreign.unmount();
});

test('label resolution, marks and windowMetaPatch cover every harness family and edge case', async () => {
  const catalogs = {
    codex: [{ model: 'gpt-5.5', displayName: 'GPT-5.5 Pro' }],
    claude: [{ id: 'opus', label: 'Opus 4.7' }],
    basic: [
      {
        id: 'kimi',
        label: 'Kimi Code',
        catalog: {
          modes: null,
          configOptions: [
            {
              id: 'model',
              name: 'Model',
              category: 'model',
              type: 'select' as const,
              currentValue: 'k2',
              options: [{ value: 'k2', name: 'Kimi K2' }],
            },
          ],
        },
      },
    ],
  };

  assert.equal(autoRouteHarnessName('codex'), 'Codex');
  assert.equal(autoRouteHarnessName('claude'), 'Claude Code');
  assert.equal(autoRouteHarnessName('acp:antigravity'), 'Antigravity');
  assert.equal(autoRouteHarnessName('acp:host-codex'), 'Codex');
  assert.equal(autoRouteHarnessName('acp:unlisted', [{ id: 'unlisted', label: 'Unlisted' }]), 'Unlisted');
  assert.equal(autoRouteHarnessName('acp:raw-id', []), 'raw-id');
  assert.equal(autoRouteHarnessName('unknown-kind'), 'unknown-kind');

  assert.equal(autoRouteModelName({ mode: 'harness', harness: 'codex', model: 'gpt-5.5', at: 1 }, catalogs), 'GPT-5.5 Pro');
  assert.equal(autoRouteModelName({ mode: 'harness', harness: 'claude', model: 'opus', at: 1 }, catalogs), 'Opus 4.7');
  assert.equal(autoRouteModelName({ mode: 'harness', harness: 'acp:kimi', model: 'k2', at: 1 }, catalogs), 'Kimi K2');
  assert.equal(autoRouteModelName({ mode: 'harness', harness: 'acp:kimi', model: 'k3', at: 1 }, catalogs), 'K3');
  assert.equal(autoRouteModelName({ mode: 'harness', harness: 'acp:missing', model: 'x-1', at: 1 }, catalogs), 'X-1');
  assert.equal(autoRouteModelName({ mode: 'harness', harness: 'codex', at: 1 }, catalogs), null);
  assert.equal(autoRouteModelName({ mode: 'harness', harness: 'codex', fallback: true, at: 1 }, catalogs), 'Default');

  assert.deepEqual(autoRouteSummary({ mode: 'harness', harness: 'claude', model: 'opus', effort: 'high', at: 1 }, catalogs), {
    text: 'Claude Code · Opus 4.7 · High',
    tip: 'Auto: Claude Code · Opus 4.7 · High',
  });

  // Host-family ACP mark renders its first-tier mark; unknown harness renders no icon
  const hostMark = await render(h(HarnessMark, { harness: 'acp:host-claude', label: 'Claude Code' }));
  assert.ok(hostMark.$('.harness-icon.claude'));
  await hostMark.unmount();

  const unknownMark = await render(h(HarnessMark, { harness: 'unknown', label: 'Unknown' }));
  assert.equal(unknownMark.$('.harness-icon'), null);
  await unknownMark.unmount();

  const unknownBadge = await render(h(TurnAutoRoute, { route: { mode: 'harness', harness: 'unknown', model: 'm-1', at: 1 } }));
  assert.equal(unknownBadge.$('.icon'), null);
  assert.equal(unknownBadge.$('[data-auto-route-mode]')!.textContent, 'unknown · M-1');
  await unknownBadge.unmount();

  // autoRoutes is main-only and stripped from window patches
  const patched = windowPatch({ pinned: true, autoRoutes: { t1: { mode: 'harness', harness: 'codex', at: 1 } } }, {});
  assert.deepEqual(patched, { pinned: true });
});
