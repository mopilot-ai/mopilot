// src/session/harness/switchDivider.ts: the divider a saved segment leaves, with the words of a lowered Full access.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { switchDividerNote } from '../src/session/harness/switchDivider.ts';

test('a saved switch that kept its access is the plain divider', () => {
  assert.deepEqual(switchDividerNote(2, 'Claude Code → Codex', { text: 'H' }), {
    type: 'statusNote',
    id: 'switch-2',
    kind: 'switch',
    text: 'Claude Code → Codex',
    handoff: 'H',
  });
});

test('a saved switch that lowered Full access says so after the divider and carries what was lowered', () => {
  const lowered = { from: 'full-access' as const, to: 'auto-review' };
  assert.deepEqual(switchDividerNote(1, 'Claude Code → Codex', { text: 'H', lowered }), {
    type: 'statusNote',
    id: 'switch-1',
    kind: 'switch',
    text: 'Claude Code → Codex · Full access lowered to Approve for me',
    head: 'Claude Code → Codex',
    handoff: 'H',
    lowered,
  });
  // a record naming a row the words do not know says nothing and offers nothing
  assert.equal(switchDividerNote(1, 'A → B', { text: 'H', lowered: { from: 'full-access', to: 'bogus' } }).lowered, undefined);
});
