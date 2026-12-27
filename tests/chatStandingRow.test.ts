// The row a chat stands on for the switch divider's "Allow Full access" (src/session/switchAccess.ts useChatStandingRow): a chat on Codex or Claude Code is on the choice the composer's permission slot shows (a raise reaches the session at its next message), a basic agent on its current mode.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { mockStore, autoMock, render, resetStore, impl } from './support/thread-kit.ts';

mockStore();
let session: any = { permission: 'auto-review', acp: undefined };
autoMock('src/store/session/useSession.ts', 'session', { useSessionField: (_id: string, pick: (s: any) => any) => pick(session) });
autoMock('src/lib/flags.ts', 'flags', { useFlag: () => true });
const { useChatAccessRow, useChatStandingRow, useSwitchAccess } = await import('../src/session/switchAccess.ts');
const { usePendingPermission } = await import('../src/session/pendingPermission.ts');

const Probe = () => h('span', { id: 'row' }, String(useChatStandingRow('c1')));

beforeEach(() => {
  resetStore({ chatConfig: {}, basicHarnesses: [] });
  for (const k of Object.keys(impl)) delete impl[k];
  session = { permission: 'auto-review', acp: undefined };
});

test('a Codex or Claude Code chat stands on its saved choice, which a raise made now has changed before the session reports it', async () => {
  resetStore({ chatConfig: { c1: { permission: 'full-access' } }, prefs: { permission: 'default' }, basicHarnesses: [] });
  const v = await render(h(Probe));
  assert.equal(v.$('#row')!.textContent, 'full-access');
  await v.unmount();
  // no choice of its own: the default for new chats
  resetStore({ chatConfig: {}, prefs: { permission: 'default' }, basicHarnesses: [] });
  const w = await render(h(Probe));
  assert.equal(w.$('#row')!.textContent, 'default');
  await w.unmount();
});

test('a basic agent stands on what its current mode says, none while it has not reported one', async () => {
  impl['store:chatBasicHarness'] = () => 'opencode';
  resetStore({ chatConfig: { c1: { permission: 'full-access' } }, prefs: { permission: 'default' }, basicHarnesses: [] });
  const v = await render(h(Probe));
  assert.equal(v.$('#row')!.textContent, 'null');
  await v.unmount();
});

test('the row a switch starts from is Plan while the chat plans, and its own row once Plan was switched off', async () => {
  const opencode = { id: 'opencode', permissionModes: { plan: 'read-only', ask: 'default' } };
  const From = () => h('span', { id: 'row' }, `${useChatAccessRow('c1')} ${usePendingPermission('c1', 'opencode')?.row}`);
  const shown = async (now: any) => {
    session = { acp: undefined, ...now };
    resetStore({ chatConfig: { c1: { permission: 'default' } }, prefs: { permission: 'default' }, basicHarnesses: [opencode] });
    const v = await render(h(From));
    const said = v.$('#row')!.textContent;
    await v.unmount();
    return said;
  };
  assert.equal(await shown({ permission: 'plan', plan: true }), 'plan undefined');
  assert.equal(await shown({ permission: 'plan', plan: false }), 'default default');
  // switched on, and its agent hears of it with the next message
  assert.equal(await shown({ permission: 'default', plan: true }), 'plan undefined');
});

test("a basic agent in its plan mode starts a switch from Plan, though that mode is also the agent's Read-only one", async () => {
  impl['store:chatBasicHarness'] = () => 'opencode';
  const From = () => h('span', { id: 'row' }, String(useChatAccessRow('c1')));
  const shown = async (plan: boolean | undefined, currentModeId: string) => {
    const modes = { currentModeId, availableModes: ['plan', 'mopilot-ask'].map((id) => ({ id, name: id })) };
    session = { plan, acp: { modes, plan: { mode: 'plan' }, anchors: { plan: 'readOnly', 'mopilot-ask': 'ask' } } };
    const v = await render(h(From));
    const said = v.$('#row')!.textContent;
    await v.unmount();
    return said;
  };
  assert.equal(await shown(true, 'plan'), 'plan');
  assert.equal(await shown(false, 'plan'), 'read-only');
  assert.equal(await shown(false, 'mopilot-ask'), 'default');
  assert.equal(await shown(true, 'mopilot-ask'), 'plan');
  // nobody has said whether Plan is on: the agent's own mode does
  assert.equal(await shown(undefined, 'plan'), 'plan');
  assert.equal(await shown(undefined, 'mopilot-ask'), 'default');
});

test('the sheet says Plan stays on where the target has a plan mode, by whatever id it names it', async () => {
  const modes = { currentModeId: 'x#agent', availableModes: ['x#agent', 'x#plan'].map((id) => ({ id, name: id })) };
  const target = { id: 'copilot', catalog: { modes }, anchors: { 'x#agent': 'ask', 'x#plan': 'readOnly' } };
  const Line = () => h('span', { id: 'row' }, useSwitchAccess('c1', 'acp:copilot')!.line);
  const said = async (entry: any) => {
    session = { permission: 'plan', plan: true, acp: undefined };
    resetStore({ chatConfig: {}, prefs: { permission: 'default' }, basicHarnesses: [entry] });
    const v = await render(h(Line));
    const text = v.$('#row')!.textContent;
    await v.unmount();
    return text;
  };
  assert.equal(await said({ ...target, planMode: 'x#plan' }), 'Plan stays on');
  assert.equal(await said(target), 'Access Read-only');
});
