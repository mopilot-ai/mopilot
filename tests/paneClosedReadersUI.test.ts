// The pane's other readers rest while it is closed (src/lib/paneClosed.ts): a running command's output, the finish button's standing and the plan limits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, act } from 'react';
import { autoMock, render, resetStore, mockStore, settle } from './support/thread-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { waitFor } from './support/waitFor.ts';

mockStore({});
const refreshed: string[] = [];
autoMock('src/session/harness/planUsage.ts', 'planUsage', { refreshPlanUsage: async () => void refreshed.push('plan') });
autoMock('src/session/harness/useAccountView.ts', 'accountView', { useAccountView: () => ({ harness: 'claude', accounts: [] }) });
autoMock('src/session/harness/chatAccountView.ts', 'chatAccountView', { useChatAccountView: () => ({ account: null }) });
autoMock('src/components/accounts/meters.tsx', 'meters', { LimitMeters: () => null });
autoMock('src/session/harness/basicUsage.ts', 'basicUsage', {
  refreshBasicUsage: async () => void refreshed.push('basic'),
  useBasicUsage: () => null,
});
installNativeStub({});
const { PaneClosed } = await import('../src/lib/paneClosed.ts');
const { useFinish } = await import('../src/components/panels/useFinish.ts');
const { PlanUsage } = await import('../src/components/panels/PlanUsage.tsx');

const within = (closed: boolean, child: ReturnType<typeof h>) => h(PaneClosed.Provider, { value: closed }, child);

test('the finish button asks where the branch stands only while the pane is open, and at once when it opens', async () => {
  const asked: number[] = [];
  const api = { finishState: async () => (asked.push(1), null) };
  function Probe() {
    useFinish({
      api: api as never,
      chatId: 'a',
      cwd: '/r',
      pr: null,
      message: '',
      setMessage: () => {},
      picked: [],
      conflicts: 0,
      version: 'v',
      commit: async () => null,
      done: () => {},
    });
    return null;
  }
  const view = await render(within(true, h(Probe)));
  const focus = () => act(async () => void window.dispatchEvent(new window.Event('focus')));
  await focus();
  await settle();
  assert.equal(asked.length, 0);
  await view.rerender(within(false, h(Probe)));
  await waitFor(() => asked.length === 1, 'the read on opening');
  await focus();
  await waitFor(() => asked.length === 2, 'the read on coming back to the window');
  await view.unmount();
});

test('the plan limits are asked for when the pane opens, not behind a closed one', async () => {
  resetStore({ threads: {}, runtime: {}, segments: {}, prefs: {}, harnesses: {}, basicUsage: null, accounts: {} });
  const view = await render(within(true, h(PlanUsage, { threadId: 'a' })));
  await settle();
  assert.equal(refreshed.length, 0);
  await view.rerender(within(false, h(PlanUsage, { threadId: 'a' })));
  await waitFor(() => refreshed.includes('basic') && refreshed.includes('plan'), 'the read on opening');
  await view.unmount();
});
