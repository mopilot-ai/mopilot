// A usage-limit note offers switching harness only when another harness is available (#1523).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitNoteText } from '../src/harness/limitNote.ts';

test('the limit note promises a harness switch only when another harness can run, else points to Settings', () => {
  assert.equal(limitNoteText('Codex', true), 'Codex limit reached. Switch harness to continue in this chat.');
  assert.equal(
    limitNoteText('Codex', false),
    'Codex limit reached. Set up another harness in Settings to continue in this chat, or try again when the limit resets.',
  );
});
