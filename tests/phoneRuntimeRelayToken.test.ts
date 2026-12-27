// The runtime shows the relay the relay's token, never the access token, and renews it by that token's own expiry.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;

/** The account's two tokens: a relay token of 300 s, kept until a new one is asked for, beside an access token of 900 s. */
function accountWithRelayToken() {
  const renewed: string[] = [];
  let minted = 0;
  let held = '';
  S.authOver = {
    // the access token must never reach the relay: its life is long, so a timer taken from it would be wrong too
    token: async () => 'ACCESS-TOKEN',
    expiresAt: () => Date.now() + 900_000,
    relayToken: async (force?: boolean) => {
      if (force || !held) held = `relay-${force ? 'forced' : 'first'}-${++minted}`;
      return held;
    },
    relayExpiresAt: () => Date.now() + 300_000,
  };
  S.relayOver = {
    authenticate: async (token: string) => {
      S.authenticated++;
      renewed.push(token);
    },
  };
  return renewed;
}

test('the relay is shown the relay token and renewed a minute before that token ends, not by the access token’s life', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const renewed = accountWithRelayToken();
  const runtime = await rig.online();
  assert.deepEqual(S.dialTokens, ['relay-first-1']);
  // 300 s of life, renewed 60 s before the end: 240 s from now (the access token's 900 s would say 600 s)
  await time.advance(239_000, 1000);
  assert.equal(S.authenticated, 0, 'not renewed early');
  await time.advance(2_000, 1000);
  assert.deepEqual(renewed, ['relay-forced-2']);
  assert.equal(S.sockets, 1, 'renewed on the open socket');
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(
    [...S.dialTokens, ...renewed].some((token) => token.includes('ACCESS-TOKEN')),
    false,
  );
  runtime.disconnect();
});
