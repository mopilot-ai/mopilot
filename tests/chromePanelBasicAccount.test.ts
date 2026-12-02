import assert from 'node:assert/strict';
import test from 'node:test';
import { basicAccountOf } from '../electron/app/chromePanelBasicAccount.cjs';

test('a basic harness names its account by email and plan without the harness name; one with neither names none', () => {
  assert.deepEqual(basicAccountOf({ id: 'g', label: 'Gemini', email: 'a@b.com', plan: 'Gemini Starter Quota' }), {
    basicAccount: { email: 'a@b.com', plan: 'Starter' },
  });
  // a plan alone, and a harness with no label names itself by its id
  assert.deepEqual(basicAccountOf({ id: 'bare', plan: 'Bare Pro Plan' }), { basicAccount: { email: null, plan: 'Pro' } });
  assert.deepEqual(basicAccountOf({ id: 'bare' }), {});
  assert.deepEqual(basicAccountOf(undefined), {});
});
