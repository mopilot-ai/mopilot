// A basic chat's adapter decides whether a follow-up steers into its running turn: opencode's own extension does,
// another ACP harness keeps the message queued.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './support/controller-coverage/setup.ts';
import { tick } from './support/async-scenarios.ts';

test('a basic chat that declares steering takes a follow-up into its running turn; one that does not keeps it queued', async () => {
  const open = setup({ acpKind: 'acp:opencode', acpPeerCaps: () => ({ messaging: true, read: true, steer: true }) });
  open.state.patch('acp1', { turn: 'running' });
  assert.deepEqual(open.c.send('acp1', { id: 's1', text: 'also', followUp: 'steer' }, 2), { action: 'steered', id: 's1' });
  await tick();
  assert.deepEqual(open.log.at(-1), ['acp-steer', 'acp1', 'also', 2]);
  // Send now routes the queued message the same way
  open.c.send('acp1', { id: 'q1', text: 'queued', followUp: 'queue' });
  assert.equal(open.c.sendNow('acp1', 'q1'), true);
  await tick();
  assert.deepEqual(open.log.at(-1)?.slice(0, 3), ['acp-steer', 'acp1', 'queued']);
  // another basic harness has no way into the running prompt
  const other = setup();
  other.state.patch('acp1', { turn: 'running' });
  assert.equal(other.c.send('acp1', { id: 's2', text: 'also', followUp: 'steer' }, 2).action, 'queued');
  assert.equal(other.c.familyWait('acp1'), 'no_steer');
});
