// The plan a basic harness names in its authenticate answer (electron/harness/acp/signin.cjs planOf): only the
// agent's own `_meta.<vendor>.tier.name`, trimmed and capped; anything else is no plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { planOf } = createRequire(import.meta.url)('../electron/harness/acp/signin.cjs');

test('planOf: the tier name of any vendor key in _meta, trimmed', () => {
  const agy = {
    _meta: {
      antigravity: {
        tier: {
          name: ' Antigravity Starter Quota ',
          id: 'free-tier',
          upgradeUri: 'https://x',
        },
      },
    },
  };
  assert.equal(planOf(agy), 'Antigravity Starter Quota');
  assert.equal(planOf({ _meta: { other: {}, vendor: { tier: { name: 'Pro' } } } }), 'Pro');
  assert.equal(planOf({ _meta: { vendor: { tier: { name: 'x'.repeat(200) } } } }).length, 80);
});

test('planOf: no plan from an empty answer, no _meta, or a tier with no name', () => {
  const none = [undefined, null, {}, { _meta: null }, { _meta: 'x' }, { _meta: { a: null } }, { _meta: { a: { tier: {} } } }];
  for (const r of [...none, { _meta: { a: { tier: { name: '  ' } } } }, { _meta: { a: { tier: { name: 3 } } } }])
    assert.equal(planOf(r), null, JSON.stringify(r));
});
