// The sharing choice a saved state starts with (electron/support/usageConsent.cjs initialShareChoice): off for a new install.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { initialShareChoice, mergeConsent } = createRequire(import.meta.url)('../electron/support/usageConsent.cjs');

test('a new install, with nothing saved, starts with sharing off', () => {
  assert.equal(initialShareChoice(undefined), false);
  assert.equal(initialShareChoice({}), false);
  assert.equal(initialShareChoice({ stateVersion: 3 }), false);
});

test('an install that already ran and never chose keeps sharing on', () => {
  assert.equal(initialShareChoice({ prefs: { welcomeDone: true } }), true);
  assert.equal(initialShareChoice({ stateVersion: 3, projects: [] }), true);
  assert.equal(initialShareChoice({ prefs: { shareUsageData: null } }), true);
});

test('an install with only a state version but an id file or saved chats already ran', () => {
  assert.equal(initialShareChoice({ stateVersion: 3 }, { installId: true }), true);
  assert.equal(initialShareChoice({ stateVersion: 3 }, { threads: true }), true);
  assert.equal(initialShareChoice({ stateVersion: 3 }, {}), false);
});

test('a choice the user made is left alone', () => {
  assert.equal(initialShareChoice({ prefs: { shareUsageData: false } }), null);
  assert.equal(initialShareChoice({ prefs: { shareUsageData: true } }), null);
});

test('a new install that chose off wins over an account that never answered, and is sent to the account', () => {
  assert.deepEqual(mergeConsent(false, null), { value: false, put: true, write: false });
  assert.deepEqual(
    mergeConsent(true, null),
    { value: true, put: true, write: false },
    'an account that never answered does not hold a Mac back',
  );
  assert.deepEqual(mergeConsent(true, false), { value: false, put: false, write: true }, 'an account that said off does');
  assert.deepEqual(mergeConsent(null, true), { value: false, put: true, write: true }, 'a Mac that never answered does not share');
});
