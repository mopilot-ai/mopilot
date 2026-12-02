// A basic harness's permission request keeps the one-line warning it sent on its option, and carries none when it sent none.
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
