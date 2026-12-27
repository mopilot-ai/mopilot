// The approval stack routes request_secret to its card, and the window's bridge for secrets loads with its calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createElement as h } from 'react';
import { mockStore, autoMock, render, impl } from './support/thread-kit.ts';

mockStore();
autoMock('src/components/ui/Popover.tsx', 'popover', await import('./support/thread-approvals-popover.ts'));
const { Approvals } = await import('../src/components/thread/Approvals.tsx');
const { useSessions } = await import('../src/store/session/useSession.ts');
const { EMPTY_SESSION } = await import('../src/store/session/sessionState.ts');

test('a secretRequest card is the masked one, with the reason', async () => {
  impl['store:chatHarnessLabel'] = () => 'Claude';
  const params = { kind: 'secretRequest', harness: 'claude', name: 'T', reason: 'To deploy.' };
  useSessions.setState({
    sessions: { one: { ...EMPTY_SESSION, rev: 1, approvals: [{ id: 's-1', method: 'sage/secretRequest', params }] } },
  } as any);
  const v = await render(h(Approvals, { threadId: 'one', cwd: '/repo' }));
  assert.equal(v.$('.approval-card')?.getAttribute('data-kind'), 'secretRequest');
  assert.match(v.host.textContent ?? '', /To deploy\./);
  assert.equal(v.$('input')?.getAttribute('type'), 'password');
  await v.unmount();
});

test("the window's calls for secrets are declared, and their types load", async () => {
  const bridge = createRequire(import.meta.url)('../electron/bridge/secrets.cjs');
  assert.deepEqual(Object.keys(bridge), ['save', 'answer', 'list', 'remove']);
  assert.ok(await import('../src/lib/native/secrets.ts'));
  assert.ok(await import('../src/lib/native/git.ts'));
  assert.ok(await import('../src/lib/native/contracts/control.ts'));
});
