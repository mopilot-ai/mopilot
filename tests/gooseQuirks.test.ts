// Goose without a provider reads Signed out with how to set one, not as a bare "Internal error".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { INIT, dir, fakeSpawn } from './support/acp-host/fixture.ts';

const require = createRequire(import.meta.url);
const Q = require('../electron/harness/quirks/index.cjs');
const { setupFailure } = require('../electron/harness/acp/signin.cjs');
const { probe } = require('../electron/harness/admission.cjs');

/** Goose 1.61's session/new answer with no provider set. */
const NO_PROVIDER = 'Failed to resolve provider and model: Configuration value not found: GOOSE_PROVIDER';

test('Goose quirks validate and recognize only its typed missing-provider failure', () => {
  const q = Q.quirks('goose');
  assert.deepEqual(Q.validate(q), []);
  assert.match(q.setup.reason, /goose configure/);
  const error = { code: -32603, said: 'Internal error', data: NO_PROVIDER };
  assert.equal(setupFailure(q, error).setup, q.setup.reason);
  for (const other of [
    null,
    {},
    { code: -32603 },
    { code: -32603, data: { details: NO_PROVIDER } },
    { code: -32000, data: NO_PROVIDER },
    { code: -32603, data: 'Configuration value not found: GOOSE_MODEL' },
    { code: -32603, data: 'Configuration value not found: GOOSE_PROVIDERS' },
  ])
    assert.equal(setupFailure(q, other), other);
});

test('Goose whose session/new has no provider reads Signed out with how to set one', async () => {
  const result = await probe('goose', {
    quirks: Q.quirks,
    resolveBin: () => '/tools/goose',
    env: () => ({}),
    dataDir: dir,
    spawnFn: fakeSpawn({
      initialize: () => INIT({ loadSession: true }, { authMethods: [{ id: 'goose-provider', name: 'Configure Provider' }] }),
      'session/new': () => {
        throw Object.assign(new Error('Internal error'), { code: -32603, data: NO_PROVIDER });
      },
    }).spawnFn,
    tools: { prepare: async () => ({ mcpServers: [] }), admission: async () => true, end: () => {} },
  });
  assert.equal(result.state, 'signin');
  assert.equal(result.reason, Q.quirks('goose').setup.reason);
});
