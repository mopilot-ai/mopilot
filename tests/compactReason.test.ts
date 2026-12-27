// Why the open chat can't compact, read once for the palette's Compact row (src/session/compactReason.ts): the chat's capability and its harness's own block, as the context panel's button decides.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { mockSource } from './support/stubs.ts';

let caps: unknown = { caps: { compact: { state: 'native' } } };
let blocked: string | null = null;
const asked: string[] = [];
mockSource('src/store/session/useCaps.ts', { capsOf: async (id: string) => (asked.push(id), caps) });
mockSource('src/store/chats.ts', { blockedReason: (_id: string, semantic: string) => (semantic === 'compact' ? blocked : null) });
const { compactReason } = await import('../src/session/compactReason.ts');

test('a chat that can compact has no reason; the harness block or an absent capability is the reason', async () => {
  assert.equal(await compactReason('c1'), null);
  blocked = 'Sign in first';
  assert.equal(await compactReason('c1'), 'Sign in first');
  blocked = null;
  caps = { caps: { compact: { state: 'absent' } } };
  assert.equal(await compactReason('c1'), "This agent can't compact chats.");
  // capabilities main could not read, or without a compact entry, block nothing
  caps = null;
  assert.equal(await compactReason('c1'), null);
  caps = { caps: {} };
  assert.equal(await compactReason('c1'), null);
  assert.deepEqual([...new Set(asked)], ['c1']);
});
