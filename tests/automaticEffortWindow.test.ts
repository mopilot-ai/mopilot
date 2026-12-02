// A Claude chat's Automatic effort in the window: the effort its transcript reports never turns into a pick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNativeStub } from './support/ports/native.ts';

let reported: { model: string; effort: string | null } | null = null;
installNativeStub({ claude: { sessionSettings: async () => reported } });
const { loadSessionSettings } = await import('../src/harness/claude/chatSettings.ts');

function storeWith(config: Record<string, unknown> | undefined) {
  let settings: any = null;
  const store: any = {
    getState: () => ({ chatConfig: { chat: config }, claude: { models: [{ id: 'opus' }] }, prefs: { claudeSelection: {} } }),
    patchRuntime: (_id: string, update: (r: any) => any) => (settings = update({ settings }).settings ?? settings),
    setChatConfig() {},
  };
  return { store, settings: () => settings };
}

for (const [name, config, effort] of [
  ['saved Automatic stays Automatic', { model: 'opus', effort: null }, null],
  ['a saved pick wins', { model: 'opus', effort: 'low' }, 'low'],
  ['a chat with no saved effort shows what its session ran', { model: 'opus' }, 'high'],
  ['a chat with nothing saved shows what its session ran', undefined, 'high'],
] as const)
  test(`opening a Claude chat: ${name}`, async () => {
    reported = { model: 'opus', effort: 'high' };
    const w = storeWith(config as any);
    await loadSessionSettings(w.store, 'chat', 'native', () => false);
    assert.deepEqual(w.settings(), { model: 'opus', effort });
  });
