// Claude reset cards' Anthropic contract: the status offers, credential lookup and caching.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  accounts,
  clearsText,
  createClaudeResets,
  harness,
  iso,
  keychainService,
  keychainUser,
  NOW,
  normalizeStatus,
  offersBody,
  parseCredential,
  response,
} from './support/claudeResets.ts';

test('normalizeStatus reads banked cards and the weekly five-hour reset', () => {
  const body = {
    cedar_ember: {
      eligible: true,
      at_limit: true,
      grants: [
        {
          id: 'g1',
          label: 'Full reset',
          type: 'full',
          resets_left: 2,
          ends_at: iso(NOW + 86_400_000),
          usable_now: true,
          use_requires_limit: false,
          clears: ['five_hour', 'seven_day'],
        },
        { id: 'g2', resets_left: 0, paused: true, clears: [] },
        {
          id: 'g3',
          resets_left: 1,
          use_requires_limit: true,
          usable_now: false,
          unavailable_reason: 'At another limit',
          clears: ['seven_day_opus'],
        },
        { id: 'g4', resets_left: 1, use_requires_limit: true, usable_now: false },
        { id: '' },
        null,
      ],
      next_grant_id: 'g1',
      weekly_resets_at: iso(NOW + 172_800_000),
      cooldown_until: iso(NOW + 259_200_000),
    },
    juniper_tide: { eligible: false, available: true, next_available_at: iso(NOW + 345_600_000) },
  };
  const out = normalizeStatus(body, NOW);
  assert.equal(out.offers.length, 5);
  assert.equal(out.atLimit, true);
  assert.equal(out.eligible, true);
  assert.equal(out.nextAvailableAt, Math.floor((NOW + 259_200_000) / 1000));
  assert.equal(out.weeklyResetsAt, Math.floor((NOW + 172_800_000) / 1000));
  assert.deepEqual(
    out.offers.map((o: any) => [o.id, o.program, o.usableNow, o.reason]),
    [
      ['g1', 'cedar_ember', true, null],
      ['g2', 'cedar_ember', false, 'It is paused'],
      ['g3', 'cedar_ember', false, 'At another limit'],
      ['g4', 'cedar_ember', false, null],
      ['juniper_tide', 'juniper_tide', true, null],
    ],
  );
  assert.match(out.offers[0].description, /5-hour and weekly limits/);
  assert.equal(out.offers[2].description, 'Refills the model limit.');
  assert.equal(out.offers[3].reason, null);
  assert.match(out.offers[4].description, /still counts toward your weekly limit/);
  assert.equal(clearsText(undefined), 'the limits it covers');
  assert.equal(clearsText(['five_hour']), 'the 5-hour limit');
  assert.equal(clearsText(['five_hour', 'seven_day']), 'the 5-hour and weekly limits');
});

test('normalizeStatus covers a grant without counts, a numeric expiry and a juniper-only answer', () => {
  const out = normalizeStatus(
    {
      cedar_ember: {
        at_limit: false,
        grants: [
          { id: 'a', resets_left: '2', ends_at: NOW + 86_400_000, use_requires_limit: false, clears: ['seven_day_overage_included'] },
          { id: 'b', resets_left: 0, paused: false, clears: ['other'] },
          { id: 'c', resets_left: 1, use_requires_limit: true, usable_now: false },
          { id: 'd' },
        ],
      },
    },
    NOW,
  );
  assert.equal(out.offers[0].resetsLeft, 2);
  assert.equal(out.offers[0].expiresAt, Math.floor((NOW + 86_400_000) / 1000));
  assert.equal(out.offers[1].reason, 'No resets left');
  assert.equal(out.offers[2].reason, 'Use it when you reach a limit.');
  assert.equal(out.offers[3].resetsLeft, 0);
  assert.equal(out.offers[3].reason, 'No resets left');
  assert.equal(out.offers[1].description, 'Refills the limits it covers.');
  const juniper = normalizeStatus({ juniper_tide: { eligible: true, available: false, next_available_at: iso(NOW + 1000) } }, NOW);
  assert.equal(juniper.eligible, true);
  assert.equal(juniper.nextAvailableAt, Math.floor((NOW + 1000) / 1000));
});

test('normalizeStatus treats absent, empty and past reset data as no offers', () => {
  for (const body of [null, {}, { cedar_ember: { grants: null, at_limit: false, cooldown_until: iso(NOW - 1000) } }]) {
    const out = normalizeStatus(body, NOW);
    assert.deepEqual(out.offers, []);
    assert.equal(out.atLimit, false);
    assert.equal(out.nextAvailableAt, null);
    assert.equal(out.weeklyResetsAt, null);
  }
  const out = normalizeStatus({ cedar_ember: { eligible: false, ineligible_reason: 'surface' } }, NOW);
  assert.equal(out.eligible, false);
  assert.equal(out.ineligibleReason, 'surface');
});

test('parseCredential accepts only a usable OAuth token and keeps the organization', () => {
  assert.deepEqual(parseCredential({ claudeAiOauth: { accessToken: ' t ', expiresAt: 4, organizationUuid: 'inner' } }), {
    accessToken: 't',
    expiresAt: 4,
    organizationUuid: 'inner',
  });
  assert.equal(parseCredential({ claudeAiOauth: { accessToken: 't' }, organizationUuid: 'outer' }).organizationUuid, 'outer');
  for (const raw of [null, [], {}, { claudeAiOauth: {} }, { claudeAiOauth: { accessToken: '  ' } }])
    assert.equal(parseCredential(raw), null);
});

test('keychainService follows the CLI suffix scheme', () => {
  assert.equal(keychainService('/home/u/.claude', false), 'Claude Code-credentials');
  const suffix = crypto.createHash('sha256').update('/tmp/claude-a').digest('hex').slice(0, 8);
  assert.equal(keychainService('/tmp/claude-a', true), `Claude Code-credentials-${suffix}`);
});

test('keychainUser takes the environment name and falls back to the OS, then a fixed name', () => {
  assert.equal(keychainUser({ USER: 'me' }), 'me');
  assert.equal(
    keychainUser({}, () => ({ username: 'os-user' })),
    'os-user',
  );
  assert.equal(
    keychainUser({}, () => {
      throw new Error('no passwd');
    }),
    'claude-code-user',
  );
});

test('reads the login status with its own bearer and caches it briefly', async () => {
  const h = harness();
  const first = await h.resets.read('a');
  assert.equal(first.state, 'ok');
  assert.equal(first.offers.length, 1);
  assert.equal(h.calls.length, 1);
  assert.match(h.calls[0].url, /at_wall=1/);
  assert.equal(h.calls[0].init.headers.Authorization, 'Bearer token');
  assert.equal(h.calls[0].init.headers['anthropic-beta'], 'oauth-2025-04-20');
  assert.equal((await h.resets.read('a')).offers.length, 1);
  assert.equal(h.calls.length, 1);
  h.now += 31_000;
  await h.resets.read('a');
  assert.equal(h.calls.length, 2);
});

test('a 429 backs the login off without spending another request, and keeps the last good cards', async () => {
  const h = harness({
    fetch: async (_url: string, _init: any, call: number) => (call === 1 ? response(200, offersBody()) : response(429)),
  });
  await h.resets.read('a');
  h.now += 31_000;
  assert.match((await h.resets.read('a')).error, /busy/);
  const before = h.calls.length;
  assert.equal((await h.resets.read('a')).state, 'ok');
  assert.equal(h.calls.length, before);
  h.now += 61_000;
  await h.resets.read('a');
  assert.equal(h.calls.length, before + 1);

  const noCache = harness({ fetch: async () => response(429) });
  assert.match((await noCache.resets.read('a')).error, /busy/);
  assert.match((await noCache.resets.read('a')).error, /busy/);
});

test('auth, service and unreadable answers become fixed errors', async () => {
  for (const [status, message] of [
    [401, /Sign in to Claude Code again/],
    [500, /did not answer/],
  ] as const) {
    const h = harness({ fetch: async () => response(status) });
    assert.match((await h.resets.read('a')).error, message);
  }
  const malformed = harness({ fetch: async () => response(200) });
  assert.match((await malformed.resets.read('a')).error, /could not be read/);
  const offline = harness({
    fetch: async () => {
      throw new Error('offline');
    },
  });
  assert.match((await offline.resets.read('a')).error, /did not answer/);
});

test('defaults are used when a caller supplies only the accounts', async () => {
  const resets = createClaudeResets({ accounts: accounts({ get: () => null }) });
  assert.match((await resets.read('missing')).error, /subscription/);
});

test('only a signed-in subscription login can read reset cards', async () => {
  for (const h of [
    harness({ accounts: accounts({ get: () => null }) }),
    harness({ accounts: accounts({ get: () => ({ id: 'a', loggedIn: false }) }) }),
    harness({ accounts: accounts({ get: () => ({ id: 'a', loggedIn: true, authMethod: 'apiKey' }) }) }),
  ]) {
    assert.match((await h.resets.read('a')).error, /subscription/);
    assert.equal(h.calls.length, 0);
  }
});

test('a missing or expired credential never reaches Anthropic', async () => {
  const missing = harness({ credential: async () => ({ error: 'no sign-in' }) });
  assert.match((await missing.resets.read('a')).error, /no sign-in/);
  const empty = harness({ credential: async () => ({}) });
  assert.match((await empty.resets.read('a')).error, /sign-in could not be read/);
  await assert.rejects(empty.resets.consume('a', { program: 'juniper_tide' }), /sign-in could not be read/);
  const expired = harness({ credential: async () => ({ credential: { accessToken: 't', expiresAt: NOW + 1000 } }) });
  assert.match((await expired.resets.read('a')).error, /expired/);
  assert.equal(expired.calls.length, 0);
  const noExpiry = harness({ credential: async () => ({ credential: { accessToken: 't' } }) });
  assert.equal((await noExpiry.resets.read('a')).state, 'ok');
});

test('reads a credential from the macOS keychain, then its file, and never on other systems', async () => {
  const keychain = harness({
    platform: 'darwin',
    credential: null,
    execFile: (_cmd: string, _args: string[], _opts: any, cb: any) =>
      cb(null, JSON.stringify({ claudeAiOauth: { accessToken: 'keychain-token' } })),
  });
  await keychain.resets.read('a');
  assert.equal(keychain.calls[0].init.headers.Authorization, 'Bearer keychain-token');

  const warned = harness({
    platform: 'darwin',
    credential: null,
    execFile: (_cmd: string, _args: string[], _opts: any, cb: any) =>
      cb(null, `warning: keychain item is old\n${JSON.stringify({ claudeAiOauth: { accessToken: 'warned-token' } })}`),
  });
  await warned.resets.read('a');
  assert.equal(warned.calls[0].init.headers.Authorization, 'Bearer warned-token');

  const fallback = harness({
    platform: 'darwin',
    credential: null,
    execFile: (_cmd: string, _args: string[], _opts: any, cb: any) => cb(new Error('denied')),
    readFile: async () => JSON.stringify({ claudeAiOauth: { accessToken: 'file-token' } }),
  });
  await fallback.resets.read('a');
  assert.equal(fallback.calls[0].init.headers.Authorization, 'Bearer file-token');

  const badKeychain = harness({
    platform: 'darwin',
    credential: null,
    execFile: (_cmd: string, _args: string[], _opts: any, cb: any) => cb(null, 'not json'),
    readFile: async () => JSON.stringify({ claudeAiOauth: { accessToken: 'file-token' } }),
  });
  await badKeychain.resets.read('a');
  assert.equal(badKeychain.calls[0].init.headers.Authorization, 'Bearer file-token');

  const brokenKeychain = harness({
    platform: 'darwin',
    credential: null,
    execFile: (_cmd: string, _args: string[], _opts: any, cb: any) => cb(null, '{not json'),
    readFile: async () => JSON.stringify({ claudeAiOauth: { accessToken: 'file-token' } }),
  });
  await brokenKeychain.resets.read('a');
  assert.equal(brokenKeychain.calls[0].init.headers.Authorization, 'Bearer file-token');

  const noKeychain = harness({
    platform: 'darwin',
    credential: null,
    execFile: (_cmd: string, _args: string[], _opts: any, cb: any) => cb(new Error('denied')),
  });
  assert.match((await noKeychain.resets.read('a')).error, /could not be read/);

  const unreadableFile = harness({
    platform: 'darwin',
    credential: null,
    execFile: (_cmd: string, _args: string[], _opts: any, cb: any) => cb(new Error('denied')),
    readFile: async () => {
      throw new Error('EACCES');
    },
  });
  assert.match((await unreadableFile.resets.read('a')).error, /could not be read/);

  const linux = harness({
    platform: 'linux',
    credential: null,
    execFile: () => assert.fail('the keychain is not read on Linux'),
    readFile: async () => JSON.stringify({ claudeAiOauth: { accessToken: 'linux-token' } }),
  });
  await linux.resets.read('a');
  assert.equal(linux.calls[0].init.headers.Authorization, 'Bearer linux-token');
});

test('the default login uses the shared folder and its suffixed keychain item when one is configured', async () => {
  const h = harness({
    platform: 'darwin',
    credential: null,
    env: { CLAUDE_CONFIG_DIR: '/custom/claude' },
    accounts: accounts({ get: (id: string) => (id === 'default' ? { id: 'default' } : null) }),
    execFile: (_cmd: string, args: string[], _opts: any, cb: any) => {
      const service = args[args.indexOf('-s') + 1];
      assert.equal(service, `Claude Code-credentials-${crypto.createHash('sha256').update('/custom/claude').digest('hex').slice(0, 8)}`);
      cb(null, JSON.stringify({ claudeAiOauth: { accessToken: 'default-token' } }));
    },
  });
  await h.resets.read('default');
  assert.equal(h.calls[0].init.headers.Authorization, 'Bearer default-token');
});

test('a default login without a custom folder still uses its home, and a secure-storage folder names the item', async () => {
  const home = harness({
    accounts: accounts({ get: (id: string) => (id === 'default' ? { id: 'default' } : null) }),
  });
  assert.equal((await home.resets.read('default')).state, 'ok');

  const secure = harness({
    platform: 'darwin',
    credential: null,
    env: { CLAUDE_SECURESTORAGE_CONFIG_DIR: '/secure/store' },
    accounts: accounts({ get: (id: string) => (id === 'default' ? { id: 'default' } : null) }),
    execFile: (_cmd: string, args: string[], _opts: any, cb: any) => {
      const service = args[args.indexOf('-s') + 1];
      assert.equal(service, `Claude Code-credentials-${crypto.createHash('sha256').update('/secure/store').digest('hex').slice(0, 8)}`);
      cb(null, JSON.stringify({ claudeAiOauth: { accessToken: 'secure-token' } }));
    },
  });
  await secure.resets.read('default');
  assert.equal(secure.calls[0].init.headers.Authorization, 'Bearer secure-token');

  const plain = harness({
    platform: 'darwin',
    credential: null,
    env: {},
    accounts: accounts({ get: (id: string) => (id === 'default' ? { id: 'default' } : null) }),
    execFile: (_cmd: string, _args: string[], _opts: any, cb: any) =>
      cb(null, JSON.stringify({ claudeAiOauth: { accessToken: 'plain-token' } })),
  });
  await plain.resets.read('default');
  assert.equal(plain.calls[0].init.headers.Authorization, 'Bearer plain-token');
});
