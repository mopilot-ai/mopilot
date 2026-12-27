// /plan in a basic harness's chat (src/session/harness/acp.ts acpRegistry): the app's entry only for an agent with a plan
// mode it can be put in and no plan command of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';
import { acpPlanOffered } from '../shared/acpMode.mjs';

installNativeStub({});
const acp = await import('../src/session/harness/acp.ts');
const { BASIC_CAPS } = createRequire(import.meta.url)('../electron/session/basicCaps.cjs');

const has = { state: 'native' };
const none = { state: 'absent' };
const typed = (id: string, commands: any, plan?: { state: string }) => acp.acpTyped('/plan fix the test', id, commands, plan);

test('an agent with a plan mode gets the app’s /plan, typed and in the menu', () => {
  for (const commands of [[{ name: 'review' }], [], null]) {
    const r = typed('opencode', commands, has) as any;
    assert.deepEqual([r.kind, r.command.name, r.args], ['ui', 'plan', 'fix the test']);
  }
  assert.ok(acp.acpRegistry('opencode', [], has).menu.some((c) => c.name === 'plan' && c.dispatch === 'ui'));
});

test('an agent with a goal command of its own gets no app goal beside the app’s /plan', () => {
  const names = acp.acpRegistry('opencode', [{ name: 'goal', description: 'Goal' }], has).menu.map((c) => c.name);
  assert.deepEqual(names.filter((n) => n === 'goal' || n === 'plan').sort(), ['goal', 'plan']);
});

test('its own plan command stays its own; without a plan mode nothing is added', () => {
  for (const name of ['plan', '/plan']) assert.equal(typed('qwen', [{ name }], has).kind, 'passthrough');
  assert.equal(typed('kimi', [], none).kind, 'unknown');
  assert.equal(typed('kimi', []).kind, 'unknown');
});

test('Claude Code and Codex on a machine always have it', () => {
  for (const id of ['host-claude', 'host-codex']) assert.equal(typed(id, []).kind, 'ui');
});

test('the plan capability is there only for a mode or option the session offers', () => {
  const marker = { mode: 'plan' };
  assert.equal(acpPlanOffered(null, marker), true);
  assert.equal(acpPlanOffered({ modes: { availableModes: [] } }, marker), true);
  assert.equal(acpPlanOffered({ modes: { availableModes: [{ id: 'plan' }] } }, marker), true);
  assert.equal(acpPlanOffered({ modes: { availableModes: [{ id: 'build' }] } }, marker), false);
  const option = { configOption: 'mode', value: 'plan' };
  const select = (values: string[]) => ({
    configOptions: [{ id: 'mode', type: 'select', options: values.map((value) => ({ value, name: value })) }],
  });
  assert.equal(acpPlanOffered(select(['plan', 'default']), option), true);
  assert.equal(acpPlanOffered(select(['default']), option), false);
  assert.equal(acpPlanOffered({ configOptions: [{ id: 'mode', type: 'boolean' }] }, option), true);
  assert.equal(acpPlanOffered({ configOptions: [] }, option), false);
  assert.equal(acpPlanOffered({}, option), true);
  assert.equal(acpPlanOffered({}, null), false);
  assert.equal(acpPlanOffered({}, {}), false);
});

test('the chat’s capabilities carry the plan marker only where its session can use it, a new chat’s from the catalog', async () => {
  const marker = { mode: 'plan' };
  const read = async (session: any, opened: any, q: any = { plan: marker }) =>
    (await BASIC_CAPS.acp.read({}, { kind: 'acp:kimi', session, opened }, q)).acp.plan;
  const offers = { modes: { availableModes: [{ id: 'plan' }] } };
  const lacks = { modes: { availableModes: [{ id: 'build' }] } };
  assert.deepEqual(await read({ acp: offers }, null), marker);
  assert.equal(await read({ acp: lacks }, null), null);
  assert.equal(await read(null, { acp: lacks }), null);
  assert.deepEqual(await read(null, null), marker);
  assert.equal(await read(null, null, {}), null);
});
