// The Chrome panel shares native permission projection and saves explicit choices at the chat's scope before changing defaults.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createPanelOptions } = require('../electron/app/chromePanelOptions.cjs');

for (const family of ['codex', 'claude']) {
  test(`${family}: panel reports Plan mode and native recovery, then preserves independent chat settings on selection`, async () => {
    const record: any = { meta: { config: { model: 'own', effort: 'high', permission: 'full-access' } } };
    const state: any = { permission: 'plan' };
    let save = true;
    let prefs: any = { permission: 'default' };
    const menus = createPanelOptions({
      live: {
        chats: {
          records: new Map([['chat', record]]),
          patchMeta: (_id: string, patch: any) => {
            if (save) Object.assign(record.meta, patch);
            return save;
          },
        },
        controller: { state: { get: () => state }, ref: () => ({ key: 'native' }) },
        codex: { modelList: async () => ({ data: [] }) },
        patchPrefs: (patch: any) => {
          prefs = { ...prefs, ...patch };
        },
      },
      claude: { probeInfo: () => ({ models: [] }) },
      prefs: () => prefs,
      kindOf: () => family,
      labelOf: (k: string) => k,
    });
    const now = () => menus.options({ chatId: 'chat' });
    assert.equal((await now()).permission.value, 'plan');
    assert.equal((await now()).permission.rows[0].label, 'Plan mode');
    assert.match((await now()).permission.rows[0].detail, /Pick another to leave it/);
    state.permission = 'dontAsk';
    state.acp = { modes: { currentModeId: 'own' }, anchors: { own: 'full' } };
    // Codex says nothing between turns: the saved choice is what comes next. Claude Code's own report stands until its next message.
    const { value, next } = (await now()).permission;
    assert.deepEqual([value, next], family === 'codex' ? ['full-access', undefined] : ['read-only', 'full-access']);
    state.permission = 'bypassPermissions';
    assert.equal((await now()).permission.value, 'full-access');
    state.permission = null;
    await menus.permit({ chatId: 'chat', value: 'auto-review' });
    assert.deepEqual(record.meta.config, { model: 'own', effort: 'high', permission: 'auto-review' });
    assert.equal((await now()).permission.value, 'auto-review');
    save = false;
    await assert.rejects(menus.permit({ chatId: 'chat', value: 'read-only' }), /could not be saved/);
    assert.equal(prefs.permission, 'auto-review');
    assert.equal(record.meta.config.permission, 'auto-review');
    state.pendingSwitch = { harness: family === 'codex' ? 'claude' : 'codex' };
    state.permission = 'plan';
    prefs.permission = 'full-access';
    assert.equal((await now()).permission.value, 'auto-review', 'pending destinations retain the chat permission before global defaults');
    save = true;
    await menus.permit({ chatId: 'chat', value: 'read-only' });
    assert.equal(record.meta.config.permission, 'read-only');
  });
}

test('a permission picked in Plan leaves it: the side panel and the phone have no other way out', async () => {
  const record: any = { meta: { config: { permission: 'default' } } };
  // switched on and not sent yet: the agent still reports its last turn's mode
  let state: any = { permission: 'default', plan: true };
  let save = false;
  const menus = createPanelOptions({
    live: {
      chats: { records: new Map([['chat', record]]), patchMeta: (_id: string, patch: any) => save && !!Object.assign(record.meta, patch) },
      controller: { state: { get: () => state, patch: (_id: string, patch: any) => (state = { ...state, ...patch }) }, ref: () => null },
      codex: { modelList: async () => ({ data: [] }) },
      patchPrefs: () => undefined,
    },
    claude: { probeInfo: () => ({ models: [] }) },
    prefs: () => ({ permission: 'default' }),
    kindOf: () => 'codex',
    labelOf: (k: string) => k,
  });
  const shown = async () => (await menus.options({ chatId: 'chat' })).permission.value;
  assert.equal(await shown(), 'plan');
  await assert.rejects(menus.permit({ chatId: 'chat', value: 'auto-review' }), /could not be saved/);
  assert.equal(await shown(), 'plan', 'a pick that was not saved changes nothing');
  save = true;
  // after a plan turn the agent goes on reporting Plan until the next message
  state.permission = 'plan';
  await menus.permit({ chatId: 'chat', value: 'auto-review' });
  assert.equal(state.plan, false);
  assert.equal(await shown(), 'auto-review');
});

test('picking the permission the chat already has is saved, not reported as a failed save', async () => {
  const record: any = { meta: { config: { permission: 'read-only' } } };
  let prefs: any = { permission: 'default' };
  const menus = createPanelOptions({
    live: {
      chats: { records: new Map([['chat', record]]), patchMeta: () => false },
      controller: { state: { get: () => ({}) } },
      codex: { modelList: async () => ({ data: [] }) },
      patchPrefs: (patch: any) => {
        prefs = { ...prefs, ...patch };
      },
    },
    claude: { probeInfo: () => ({ models: [] }) },
    prefs: () => prefs,
    kindOf: () => 'codex',
    labelOf: (k: string) => k,
  });
  await menus.permit({ chatId: 'chat', value: 'read-only' });
  assert.equal(prefs.permission, 'read-only');
});
