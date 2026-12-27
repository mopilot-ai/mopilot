// src/session/raiseAccess.ts: the divider's "Allow Full access" puts this chat on Full access now, on every harness, and never changes what new chats start with.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, stubStore } from './support/stubs.ts';

const store = fakeStore<any>({ basicHarnesses: [], prefs: {}, chatConfig: {} });
const calls: any[] = [];
let basic: string | null = null;
let acp: any = null;
let refuse = false;
let written = true;
let throws = false;
stubStore({
  getState: store.get,
  setChatConfig: (...a: any[]) => (calls.push(['config', ...a]), written && store.set({ chatConfig: { [a[0]]: a[1] } })),
  chatBasicHarness: () => basic,
  toast: (...a: any[]) => calls.push(['toast', ...a]),
});
mock.module('../src/store/session/useSession.ts', { namedExports: { sessionOf: () => ({ acp }) } });
mock.module('../src/session/harness/acp.ts', {
  namedExports: {
    setAcpConfig: async (...a: any[]) => (calls.push(['setConfig', ...a]), throws ? Promise.reject(new Error('x')) : !refuse),
    setAcpMode: async (...a: any[]) => (calls.push(['setMode', ...a]), throws ? Promise.reject(new Error('x')) : !refuse),
  },
});
const { allowFullAccess, canRaiseAccess, offersFullAccess } = await import('../src/session/raiseAccess.ts');

const entry = { id: 'oc', permissionModes: { ask: 'default', full: 'full-access', yolo: 'full-access' }, agentModes: ['yolo'] };
const withModes = (via: 'mode' | 'config') =>
  via === 'mode'
    ? { modes: { currentModeId: 'ask', availableModes: [{ id: 'ask' }, { id: 'full' }, { id: 'yolo' }] } }
    : {
        configOptions: [
          { id: 'mode', category: 'mode', type: 'select', currentValue: 'ask', options: [{ value: 'ask' }, { value: 'full' }] },
        ],
      };

test('only a chat below Full access is offered the way back', () => {
  for (const row of ['read-only', 'default', 'auto-review']) assert.equal(canRaiseAccess(row), true, row);
  for (const row of ['full-access', 'plan', null]) assert.equal(canRaiseAccess(row), false, String(row));
});

test('Codex and Claude Code: the chat’s own setting, not the default for new chats; a write that did not take is said and refused', async () => {
  basic = null;
  calls.length = 0;
  assert.equal(await allowFullAccess('c1'), true);
  assert.deepEqual(calls, [['config', 'c1', { permission: 'full-access' }]]);
  written = false;
  store.set({ chatConfig: {} });
  calls.length = 0;
  assert.equal(await allowFullAccess('c1'), false);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['config', 'toast'],
  );
  written = true;
});

test('the action stands on the latest divider only, while the chat is where the switch left it', () => {
  const lowered = { from: 'full-access', to: 'auto-review' };
  const seg = (l?: any) => ({ handoff: l ? { lowered: l } : {} });
  const two = [seg(), seg(lowered)];
  const item = { id: 'switch-1', lowered };
  assert.equal(offersFullAccess(item, two, 'auto-review'), true);
  // an earlier divider, once the chat moved again
  assert.equal(offersFullAccess(item, [...two, seg()], 'auto-review'), false);
  assert.equal(offersFullAccess({ id: 'switch-0', lowered }, two, 'auto-review'), false);
  // a live divider (not yet a saved one) is the newest
  assert.equal(offersFullAccess({ id: 'note-abc', lowered }, two, 'auto-review'), true);
  // the person changed the access by hand after the move: down or up, it is gone
  for (const row of ['default', 'read-only', 'full-access', 'plan', null])
    assert.equal(offersFullAccess(item, two, row), false, String(row));
  // the chat's last segment lowered something else, or nothing, or the divider has no record
  assert.equal(offersFullAccess(item, [seg(), seg({ from: 'full-access', to: 'default' })], 'auto-review'), false);
  assert.equal(offersFullAccess(item, [seg(), seg()], 'auto-review'), false);
  assert.equal(offersFullAccess({ id: 'switch-1' }, two, 'auto-review'), false);
  assert.equal(offersFullAccess(item, undefined, 'auto-review'), false);
  assert.equal(offersFullAccess(item, [{ handoff: null }], 'auto-review'), false);
});

test('a basic agent takes the mode its quirks anchor to Full access, through its mode or its config option', async () => {
  basic = 'oc';
  store.set({ basicHarnesses: [entry] });
  for (const via of ['mode', 'config'] as const) {
    calls.length = 0;
    acp = withModes(via);
    assert.equal(await allowFullAccess('c1'), true);
    assert.equal(calls.length, 1, 'one call, and no default saved for new chats');
    assert.deepEqual(calls[0], via === 'mode' ? ['setMode', 'c1', 'full'] : ['setConfig', 'c1', 'mode', 'full']);
  }
  // the agent refused: said by the call, and the chat keeps its mode
  refuse = true;
  assert.equal(await allowFullAccess('c1'), false);
  refuse = false;
  // the call failed outright: said, and refused
  throws = true;
  acp = withModes('mode');
  calls.length = 0;
  assert.equal(await allowFullAccess('c1'), false);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['setMode', 'toast'],
  );
  throws = false;
});

test('an agent with no Full access mode, or no session to set it on, says so', async () => {
  basic = 'oc';
  calls.length = 0;
  store.set({ basicHarnesses: [{ id: 'oc', permissionModes: { ask: 'default' } }] });
  acp = withModes('mode');
  assert.equal(await allowFullAccess('c1'), false);
  store.set({ basicHarnesses: [entry] });
  acp = null;
  assert.equal(await allowFullAccess('c1'), false);
  store.set({ basicHarnesses: [] });
  acp = withModes('mode');
  assert.equal(await allowFullAccess('c1'), false);
  assert.equal(calls.filter(([k]) => k === 'toast').length, 3);
});
