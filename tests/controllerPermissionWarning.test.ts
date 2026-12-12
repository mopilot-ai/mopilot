// A basic harness's permission request keeps the one-line warning it sent on its option, and carries none when it sent none; a machine chat's request names the agent its machine says asks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './support/controller-coverage/setup.ts';

test('an ACP permission event passes its warning on to the approval', () => {
  const { c, state, s } = setup({ ids: ['acp1'] });
  state.patch('acp1', { plan: false });
  c.onAcpEvent({ key: 'acp:kimi:acp1', kind: 'turnStart', turnId: 't1' });
  c.onAcpEvent({ key: 'acp:kimi:acp1', kind: 'permission', requestId: 'p' });
  c.onAcpEvent({ key: 'acp:kimi:acp1', kind: 'permission', requestId: 'pw', warning: 'Always allow runs unchecked' });
  assert.equal(s('acp1').approvals[0].params.warning, undefined);
  assert.equal(s('acp1').approvals[1].params.warning, 'Always allow runs unchecked');
});

test('a machine chat’s permission names the agent the machine says asks; one that names none keeps the key’s agent', () => {
  const { c, state, s } = setup({ ids: ['acp1'] });
  state.patch('acp1', { plan: false });
  c.onAcpEvent({ key: 'acp:kimi:acp1', kind: 'turnStart', turnId: 't1' });
  c.onAcpEvent({ key: 'acp:kimi:acp1', kind: 'permission', requestId: 'moved', agent: 'codex' });
  c.onAcpEvent({ key: 'acp:kimi:acp1', kind: 'permission', requestId: 'plain' });
  c.onAcpEvent({ key: 'acp:kimi:acp1', kind: 'permission', requestId: 'blank', agent: '' });
  assert.deepEqual(
    s('acp1').approvals.map((a: any) => [a.id, a.sourceHarness]),
    [
      ['moved', 'codex'],
      ['plain', 'acp:kimi'],
      ['blank', 'acp:kimi'],
    ],
  );
});
