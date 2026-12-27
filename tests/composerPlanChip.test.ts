// The Plan chip (src/components/composer/ComposerModeChips.tsx) for a basic harness whose plan mode its picker words as a
// permission: opencode and Antigravity map it to Read-only, so the chip is what says Plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, mockTsx, mount } from './support/composer-kit.ts';
import { fakeNative } from './support/ports/native.ts';
import { installNative } from '../src/lib/native.ts';

const { act, createElement } = await import('react');
mockTsx(new URL('../src/components/composer/ComposerMenus.tsx', import.meta.url), {
  ModePicker: () => createElement('i', { className: 'mode-picker' }),
  PermissionPicker: () => createElement('i', { className: 'permission-picker' }),
});
installNative(fakeNative({}));
const { ComposerModeChips } = await import('../src/components/composer/ComposerModeChips.tsx');
const { useStore } = await import('../src/store/core.ts');
const { useSessions } = await import('../src/store/session/useSession.ts');
const { EMPTY_SESSION } = await import('../src/store/session/sessionState.ts');

test('the Plan chip stays when the picker words the plan mode as a permission', async () => {
  const acp = { modes: { currentModeId: 'plan', availableModes: [] }, anchors: { plan: 'readOnly' } };
  await act(async () => useSessions.setState({ sessions: { t1: { ...EMPTY_SESSION, acp } as any }, loaded: { t1: true } }));
  const props = { threadId: 't1', basic: 'antigravity', harness: null, goalMode: false, planMode: true };
  const chip = async (permissionModes?: Record<string, string>) => {
    await act(async () => useStore.setState({ basicHarnesses: [{ id: 'antigravity', permissionModes } as any] }));
    const m = await mount(createElement(ComposerModeChips, { ...props, onClearGoal: () => {}, onClearPlan: () => {} }));
    try {
      return !!$('.plan-chip', m.host);
    } finally {
      await m.unmount();
    }
  };
  assert.equal(await chip(), false, 'the picker says Plan');
  assert.equal(await chip({ plan: 'read-only' }), true, 'the picker says Read-only');
});
