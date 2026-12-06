// Claude reset-card redemption: the claim request, its idempotency and the outcomes Anthropic returns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accounts, harness, iso, NOW, offersBody, response } from './support/claudeResets.ts';

test('a banked reset sends its grant and a reusable request id, then refreshes the cards', async () => {
  const h = harness({
    fetch: async (url: string, init: any) => (init?.method === 'POST' ? response(200, { result: 'reset' }) : response(200, offersBody())),
  });
  await h.resets.read('a');
  const first = await h.resets.consume('a', { program: 'cedar_ember', grantId: 'g1' });
  assert.equal(first.outcome, 'reset');
  const post = h.calls.find((c) => c.init?.method === 'POST');
  assert.equal(post.url, 'https://api.anthropic.com/api/organizations/org/reset_rate_limits');
  assert.deepEqual(post.body, { program: 'cedar_ember', grant_id: 'g1', request_id: post.body.request_id });
  assert.match(post.body.request_id, /^[0-9a-f-]{36}$/);
  assert.equal(post.init.headers['Content-Type'], 'application/json');
  await h.resets.read('a');
  assert.equal(h.calls.filter((c) => !c.init?.method).length, 2);
  const second = await h.resets.consume('a', { program: 'cedar_ember', grantId: 'g1' });
  assert.equal(second.outcome, 'reset');
  const posts = h.calls.filter((c) => c.init?.method === 'POST');
  assert.notEqual(posts[0].body.request_id, posts[1].body.request_id);
});

test('an uncertain banked claim reuses its request id until a definitive answer', async () => {
  for (const failure of ['throw', 500, 429, 'bad-json'] as const) {
    let posts = 0;
    const h = harness({
      fetch: async (_url: string, init: any) => {
        if (init?.method !== 'POST') return response(200, offersBody());
        posts++;
        if (posts === 1) {
          if (failure === 'throw') throw new Error('timeout');
          if (failure === 'bad-json') return response(200);
          return response(failure);
        }
        return response(200, { result: 'reset' });
      },
    });
    await assert.rejects(h.resets.consume('a', { program: 'cedar_ember', grantId: 'g1' }));
    await h.resets.consume('a', { program: 'cedar_ember', grantId: 'g1' });
    const ids = h.calls.filter((c) => c.init?.method === 'POST').map((c) => c.body.request_id);
    assert.equal(ids.length, 2);
    assert.equal(ids[0], ids[1], String(failure));
  }
});

test('an auth failure releases the request id, and a second card is new', async () => {
  const h = harness({
    fetch: async (_url: string, init: any) => (init?.method === 'POST' ? response(401) : response(200, offersBody())),
  });
  await assert.rejects(h.resets.consume('a', { program: 'cedar_ember', grantId: 'g1' }), /Sign in/);
  await assert.rejects(h.resets.consume('a', { program: 'cedar_ember', grantId: 'g1' }), /Sign in/);
  const ids = h.calls.filter((c) => c.init?.method === 'POST').map((c) => c.body.request_id);
  assert.notEqual(ids[0], ids[1]);
});

test('the 5-hour reset sends its program alone and all known outcomes are returned', async () => {
  for (const result of ['reset', 'already_used', 'not_limited', 'cooldown', 'ineligible', 'unavailable']) {
    const h = harness({
      fetch: async () =>
        response(200, {
          result,
          next_available_at: iso(NOW + 1000),
          resets_left: 2,
          cleared: ['five_hour', 3],
          weekly_resets_at: iso(NOW + 2000),
        }),
    });
    const answer = await h.resets.consume('a', { program: 'juniper_tide' });
    assert.equal(answer.outcome, result);
    assert.equal(answer.nextAvailableAt, iso(NOW + 1000));
    assert.equal(answer.resetsLeft, 2);
    assert.deepEqual(answer.cleared, ['five_hour']);
    assert.equal(answer.weeklyResetsAt, iso(NOW + 2000));
    assert.deepEqual(h.calls[0].body, { program: 'juniper_tide' });
  }
});

test('a failed 5-hour claim says to check usage before trying again', async () => {
  const thrown = harness({
    fetch: async (_url: string, init: any) => {
      if (init?.method === 'POST') throw new Error('offline');
      return response(200, offersBody());
    },
  });
  await assert.rejects(thrown.resets.consume('a', { program: 'juniper_tide' }), /Check Claude Usage/);
  const badJson = harness({ fetch: async () => response(200) });
  await assert.rejects(badJson.resets.consume('a', { program: 'juniper_tide' }), /Check Claude Usage/);
});

test('a login with no auth method is still a subscription, while a refused claim names sign-in', async () => {
  const allowed = harness({
    accounts: accounts({ get: () => ({ id: 'a', loggedIn: true }) }),
  });
  assert.equal((await allowed.resets.read('a')).state, 'ok');

  for (const [status, message] of [
    [401, /Sign in/],
    [403, /Sign in/],
  ] as const) {
    const h = harness({ fetch: async () => response(status) });
    await assert.rejects(h.resets.consume('a', { program: 'juniper_tide' }), message);
  }
});

test('a malformed claim answer is refused', async () => {
  const malformed = harness({
    fetch: async () => response(200, { result: 'not-a-result' }),
  });
  await assert.rejects(malformed.resets.consume('a', { program: 'juniper_tide' }), /could not be read/);

  const noBody = harness({
    fetch: async () => response(200, null),
  });
  await assert.rejects(noBody.resets.consume('a', { program: 'juniper_tide' }), /could not be read/);
});

test('a claim takes its organization from the cached profile when the credential has none', async () => {
  const h = harness({
    credential: async () => ({ credential: { accessToken: 't' } }),
    accounts: accounts({ cachedPlan: () => ({ organizationUuid: 'org2' }) }),
    fetch: async (_url: string, init: any) => (init?.method === 'POST' ? response(200, { result: 'reset' }) : response(200, offersBody())),
  });
  await h.resets.consume('a', { program: 'cedar_ember', grantId: 'g1' });
  assert.match(h.calls[0].url, /organizations\/org2/);
});

test('a missing organization, a bad offer and a missing credential are refused before a request', async () => {
  const noOrg = harness({
    credential: async () => ({ credential: { accessToken: 't' } }),
  });
  await assert.rejects(noOrg.resets.consume('a', { program: 'juniper_tide' }), /organization/);
  assert.equal(noOrg.calls.length, 0);

  const missing = harness({ credential: async () => ({ error: 'no sign-in' }) });
  await assert.rejects(missing.resets.consume('a', { program: 'juniper_tide' }), /no sign-in/);

  const h = harness();
  for (const [offer, message] of [
    [null, /reset offer/],
    [{ program: 'other' }, /reset offer/],
    [{ program: 'cedar_ember' }, /no card/],
    [{ program: 'cedar_ember', grantId: '' }, /no card/],
  ] as const) {
    await assert.rejects(h.resets.consume('a', offer), message);
  }
});

test('overlapping claims are serialized per login, not across logins', async () => {
  let release: (value: any) => void = () => {};
  const pending = new Promise((resolve) => (release = resolve));
  const h = harness({
    accounts: accounts({
      get: (id: string) => (id === 'a' || id === 'b' ? { id, loggedIn: true, authMethod: 'oauth' } : null),
      dir: (id: string) => `/tmp/${id}`,
    }),
    credential: async (id: string) => ({ credential: { accessToken: 't', organizationUuid: `org-${id}` } }),
    fetch: async (url: string, init: any) => {
      if (init?.method !== 'POST') return response(200, offersBody());
      return url.includes('/org-a/') ? (pending as any) : response(200, { result: 'reset' });
    },
  });
  const first = h.resets.consume('a', { program: 'cedar_ember', grantId: 'g1' });
  await assert.rejects(h.resets.consume('a', { program: 'cedar_ember', grantId: 'g1' }), /already being used/);
  await h.resets.consume('b', { program: 'cedar_ember', grantId: 'g1' });
  release(response(200, { result: 'reset' }));
  assert.equal((await first).outcome, 'reset');
});
