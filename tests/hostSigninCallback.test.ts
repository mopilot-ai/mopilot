// A browser sign-in whose agent listens for the way back on the Host's own loopback (electron/host/signin.cjs): the view says so (`callback`), and the address the browser ended on is handed to the Host with its reason in words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';
const { createSignin } = createRequire(import.meta.url)('../electron/host/signin.cjs');

const until = <T>(fn: () => T) => waitFor(fn, 'the view to say so');

test('the view says the agent listens on the Host, and an address handed back is taken or refused with its reason', async () => {
  const sent: any[] = [];
  const views: any[] = [];
  const status = {
    state: 'waiting',
    links: ['https://accounts.google.com/o/oauth2/auth?redirect_uri=x'],
    codes: [],
    callback: { port: 63176, path: '/auth/callback' },
  };
  const signin = createSignin({
    call: async (_h: string, method: string, params: any) => {
      if (method === 'loginInput') {
        sent.push(params);
        return params.text === 'good' ? { accepted: true } : { accepted: false, reason: 'x'.repeat(400) };
      }
      return method === 'loginStatus' || method === 'login' ? status : { ok: true };
    },
    openExternal() {},
    verify: async () => ({ signedIn: false }),
    onChange: (v: any) => views.push(v),
    pollMs: 5,
  });
  assert.deepEqual(await signin.address('h', 'antigravity', 'good'), {
    accepted: false,
    reason: 'This sign-in is not waiting. Start it again.',
  });
  signin.start({ hostId: 'h', harness: 'antigravity', methodId: 'oauth-personal' });
  await until(() => signin.status('h', 'antigravity')?.callback === true);
  assert.ok(views.some((v) => v.callback === true));
  assert.deepEqual(await signin.address('h', 'antigravity', 'good'), { accepted: true });
  const refused = await signin.address('h', 'antigravity', 'bad');
  assert.equal(refused.accepted, false);
  assert.equal(refused.reason!.length, 300, 'a reason is a line, not a document');
  assert.deepEqual(sent[0], { harness: 'antigravity', text: 'good' });
  signin.dispose();
});

test('an older Host that answers a bare accepted flag is taken as before, and a view with no callback carries none', async () => {
  const signin = createSignin({
    call: async (_h: string, method: string) =>
      method === 'loginInput' ? { accepted: false } : { state: 'waiting', links: ['https://claude.ai/login'], codes: [] },
    openExternal() {},
    verify: async () => ({ signedIn: false }),
    pollMs: 5,
  });
  signin.start({ hostId: 'h', harness: 'claude' });
  await until(() => signin.status('h', 'claude')?.link === true);
  assert.equal('callback' in signin.status('h', 'claude'), false);
  assert.deepEqual(await signin.address('h', 'claude', 'x'), { accepted: false });
  signin.dispose();
});
