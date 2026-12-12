// shared/vendor/orca-worktrees/orcaScripts.mjs: a YAML error with no line mark (not every error js-yaml can throw carries
// one) is still said, just without a line number.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

mock.module('js-yaml', {
  exports: {
    default: {
      load() {
        throw new Error('no mark on this one');
      },
    },
  },
});
const { parseOrcaScripts } = await import('../shared/vendor/orca-worktrees/orcaScripts.mjs');

test('a YAML error with no line mark is still said, without a line number', () => {
  assert.deepEqual(parseOrcaScripts('whatever: content\n'), { ok: false, reason: 'it is not valid YAML' });
});
