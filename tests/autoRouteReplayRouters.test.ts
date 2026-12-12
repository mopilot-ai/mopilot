// Auto-route replay's candidate routers: what ran, today's SquillaRouter Auto, the floor, scenario rules and outside picks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CLAUDE, turn } from './support/autoRouteReplay.ts';

const require = createRequire(import.meta.url);
const routers = await import('../scripts/auto-route/replay/routers.mjs');

test('nearestEffort, stepOf, own and fixed routers', async () => {
  assert.equal(routers.nearestEffort('medium', []), null);
  assert.equal(routers.nearestEffort('medium', ['bogus', 'low', 'high']), 'high', 'a tie goes to the higher level');
  assert.equal(routers.nearestEffort('xhigh', ['low', 'high']), 'high');
  assert.equal(routers.nearestEffort('low', ['high', 'medium']), 'medium');
  assert.equal(routers.stepOf(['claude-haiku-5-5', 'claude-opus-5-5'], 2), 'claude-opus-5-5', 'the nearest step above');
  assert.equal(routers.stepOf(['claude-haiku-5-5'], 3), 'claude-haiku-5-5', 'else the top step');
  assert.equal(routers.stepOf([], 2), null);
  const t = [turn({ model: 'm', effort: 'e' })];
  assert.deepEqual(await routers.ownRouter().route(t, CLAUDE), [{ model: 'm', effort: 'e' }]);
  assert.deepEqual(await routers.fixedRouter('f', 2, 'medium').route(t, CLAUDE), [{ model: 'claude-sonnet-5-5', effort: 'medium' }]);
});

test("squillaRouter replays today's Auto: tiers on the ladder, sticky downgrades, thinking as effort", async () => {
  const inputs: any[] = [];
  const probs: Record<string, number[]> = { big: [0, 0, 0, 1], mid: [0, 0, 1, 0], low: [0, 1, 0, 0], small: [1, 0, 0, 0] };
  const runtime = {
    predict: async (input: any, withIntent: boolean) => {
      inputs.push(input);
      return {
        tierProbs: probs[input.current_request],
        intentProbs: withIntent ? { new_task: 0.9, continue: 0.05, redo: 0.05 } : null,
      };
    },
  };
  let now = 0;
  const router = routers.squillaRouter(routers.untimedSquilla(runtime), () => (now += 5));
  const picks = await router.route(
    [
      turn({ text: 'big', answer: 'a1', durationMs: null }),
      turn({ text: 'mid', answer: 'a2' }),
      turn({ text: 'mid', answer: 'a3', interrupted: true }),
      turn({ text: 'low' }),
      turn({ text: 'small' }),
    ],
    CLAUDE,
  );
  assert.deepEqual(
    picks.map((p: any) => [p.tier, p.model, p.effort]),
    [
      ['C3', 'claude-opus-5-5', 'high'],
      ['C3', 'claude-opus-5-5', 'medium'], // one tier cheaper waits for a second ask
      ['C2', 'claude-opus-5-5', 'medium'],
      ['C2', 'claude-opus-5-5', 'low'], // a stopped turn never earns a cheaper model
      ['C0', 'claude-haiku-5-5', 'low'], // two tiers cheaper applies at once
    ],
  );
  assert.ok(picks.every((p: any) => p.ms === 5));
  assert.deepEqual(inputs[1].history_user, ['big']);
  assert.equal(inputs[1].previous_answer, 'a1');
  assert.deepEqual(inputs[1].previous_usage, { duration_ms: 0 }, 'a turn whose run time is unknown ran for none');
  assert.deepEqual(inputs[2].previous_usage, { duration_ms: 1000 });
  const untimed = routers.untimedSquilla(runtime);
  assert.deepEqual(await routers.squillaRouter(untimed).route([turn()], { models: [], efforts: [] }), [{ model: null, effort: null }]);
  const timed = await routers.squillaRouter(untimed).route([turn({ text: 'mid' })], CLAUDE);
  assert.equal(typeof timed[0].ms, 'number');
  const explicit = await untimed.route({ currentRequest: 'big', contextTokensEst: 5000, explicitControl: 'new_task', activeTier: 'C1' });
  assert.equal(explicit.intent, 'new_task');
  assert.equal(explicit.flags.long_context, true, 'the context size reaches the policy');
});

test('squillaRouter makes the picks the app makes: the same router input and model per turn as electron/autoRoute/service.cjs', async () => {
  const { createAutoRoute } = require('../electron/autoRoute/service.cjs');
  const decision = (tier: string, thinking: string) => ({ tier, thinking, intent: 'new_task', difficulty: 1, margin: 0.5, reason: tier });
  const decisions: Record<string, any> = {
    big: decision('C3', 'T3'),
    mid: decision('C2', 'T2'),
    low: decision('C1', 'T1'),
    small: decision('C0', 'T0'),
  };
  const fake = (seen: any[]) => ({
    route: async (input: any) => (seen.push(structuredClone(input)), decisions[input.currentRequest.slice(0, 5)]),
  });
  const turns = [
    turn({ text: 'big', answer: 'a1', durationMs: 4000 }),
    turn({ text: 'mid', answer: 'a2' }),
    turn({ text: 'mid', answer: 'a3', interrupted: true }),
    turn({ text: 'low', answer: 'x'.repeat(9000), durationMs: null }),
    turn({ text: `small${'y'.repeat(9000)}`, error: true }),
    turn({ text: 'small' }),
  ];
  const appInputs: any[] = [];
  let clock = 1000;
  const record: any = { meta: { config: { autoRoute: 'harness' } } };
  const service = createAutoRoute({
    controller: { state: { get: () => ({ pendingSwitch: null }), patch: () => {} }, ref: () => ({ kind: 'claude' }) },
    chats: {
      records: new Map([['chat', record]]),
      patchMeta: (_id: string, p: any) => ((record.meta = { ...record.meta, ...p }), true),
    },
    settings: {
      catalogOf: async () => CLAUDE.models.map((id) => ({ id, efforts: CLAUDE.efforts })),
      settingsOf: () => ({ model: null, effort: null }),
      switchHarness: async () => {},
    },
    router: async () => fake(appInputs),
    prefs: () => ({}),
    changed: () => {},
    now: () => clock,
  });
  const app: { model: string | undefined; effort: string | null }[] = [];
  for (const [i, t] of turns.entries()) {
    const item: any = { id: `i${i}`, text: t.text, opts: {} };
    await service.beforeDispatch({ chatId: 'chat', kind: 'turn', item });
    app.push({ model: item.opts.model, effort: item.opts.effort ?? null });
    clock += t.durationMs ?? 0;
    service.finished({ chatId: 'chat', turnId: `t${i}`, text: t.answer, completed: !(t.interrupted || t.error) });
  }
  const replayInputs: any[] = [];
  const picks = await routers.squillaRouter(fake(replayInputs)).route(turns, CLAUDE);
  assert.deepEqual(
    picks.map((p: any) => ({ model: p.model, effort: p.effort })),
    app,
  );
  assert.deepEqual(replayInputs, appInputs, 'the router reads the same history, answer, run time and routes');
});

test('floorPicks lifts small models to the floor and leaves the rest', () => {
  const picks = [
    { model: 'claude-haiku-5-5', effort: 'low', tier: 'C0' },
    { model: 'claude-opus-5-5', effort: 'high' },
    { model: null, effort: null },
  ];
  assert.deepEqual(routers.floorPicks(picks, CLAUDE, 2), [{ model: 'claude-sonnet-5-5', effort: 'low', tier: 'C0' }, picks[1], picks[2]]);
  assert.deepEqual(routers.floorPicks(picks, { models: [], efforts: [] }, 2), picks);
});

test('rulesRouter: standard by default, large for deep work, follow-ups stick, corrections escalate', async () => {
  const r = routers.rulesRouter();
  const picks = await r.route(
    [
      turn({ text: 'add a button to the settings page please, with a label' + 'x'.repeat(120) }),
      turn({ text: 'ok' }),
      turn({ text: 'Plan the migration of the auth module' }),
      turn({ text: 'no, that is wrong' }),
      turn({ text: 'thanks', interrupted: true }),
      turn({ text: 'again please' }),
      turn({ text: 'y'.repeat(900) }),
    ],
    CLAUDE,
  );
  assert.deepEqual(
    picks.map((p: any) => [p.model, p.effort]),
    [
      ['claude-sonnet-5-5', 'medium'],
      ['claude-sonnet-5-5', 'medium'],
      ['claude-opus-5-5', 'high'],
      ['claude-opus-5-5', 'xhigh'],
      ['claude-opus-5-5', 'xhigh'],
      ['claude-opus-5-5', 'xhigh'],
      ['claude-opus-5-5', 'high'],
    ],
  );
  const small = await r.route([turn({ text: 'hello there' }), turn({ text: 'still broken' })], {
    models: ['claude-haiku-5-5'],
    efforts: [],
  });
  assert.deepEqual(small[1], { model: 'claude-haiku-5-5', effort: null }, 'the top step and no efforts stay as they are');
  const none = await r.route([turn({ text: 'hi' }), turn({ text: 'no' })], { models: [], efforts: ['low'] });
  assert.deepEqual(none[1], { model: null, effort: 'low' });
  const climb = await r.route(
    [turn({ text: 'debug this Traceback (most recent call last)' }), turn({ text: 'nope, ' + 'z'.repeat(200) })],
    CLAUDE,
  );
  assert.deepEqual(
    climb[1],
    { model: 'claude-opus-5-5', effort: 'xhigh' },
    'a correction climbs from the stronger of the last pick and its own',
  );
});

test('externalRouter returns the picks an outside router wrote, by turn id', async () => {
  const r = routers.externalRouter('x', new Map([['a', { model: 'm' }]]));
  assert.deepEqual(await r.route([turn({ id: 'a' }), turn({ id: 'b' })], CLAUDE), [
    { model: 'm', effort: null },
    { model: null, effort: null },
  ]);
});
