// src/store/accounts.ts: an expired account's toast offers "Sign in again", which reads the pool at the click: an
// account removed since is said, never signed in as a new one (#1988); main refuses it too (electron/identity/codexAccounts.cjs).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, callsOf, impl, flush } from './support/store-harness.ts';

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store: S } = await loadStore();
const st = () => S.useStore.getState();
const set = S.useStore.setState;
const { onAccountsEvent } = await import('../src/store/accounts.ts');
const { ACCOUNT_REMOVED } = await import('../src/store/liveAction.ts');
const { useSessions } = await import('../src/store/session/useSession.ts');
const accounts = (o: any = {}) => ({ active: null, autoSwitch: true, pool: 'spread', relay: false, login: null, accounts: [], ...o });

test('an expired account offers Sign in again, which re-verifies that account while it is in the pool', async () => {
  set({ toasts: [], accounts: accounts({ accounts: [{ id: 'acc', kind: 'chatgpt', status: 'expired' }] }) as any });
  impl['accounts.login'] = async () => accounts();
  onAccountsEvent({ type: 'event', kind: 'expired', email: null, id: 'acc' } as any);
  const [t] = st().toasts;
  assert.deepEqual([t.text, t.kind, t.action!.label], ['Sign-in expired for another account', 'error', 'Sign in again']);
  t.action!.run();
  await flush();
  assert.deepEqual(callsOf('accounts.login'), [['acc']]);
});

test('Sign in again on an account removed since the toast showed says so and signs nothing in', async () => {
  set({ toasts: [], accounts: accounts({ accounts: [{ id: 'acc', kind: 'chatgpt', status: 'expired' }] }) as any });
  onAccountsEvent({ type: 'event', kind: 'expired', email: 'a@x', id: 'acc' } as any);
  const run = st().toasts[0].action!.run;
  set({ accounts: accounts() as any });
  const logins = callsOf('accounts.login').length;
  run();
  await flush();
  assert.equal(callsOf('accounts.login').length, logins);
  assert.deepEqual(
    st()
      .toasts.slice(1)
      .map((t) => [t.text, t.kind]),
    [[ACCOUNT_REMOVED, 'error']],
  );
});

test('Codex expired and exhausted toasts stay quiet under Global Auto or another harness and show only where Codex is in play', () => {
  const seg = (harness: string, nativeId: string) => ({ harness, nativeId, start: 0, count: null, model: null, handoff: null });
  const base = {
    toasts: [],
    accounts: accounts({ accounts: [{ id: 'acc', kind: 'chatgpt', status: 'expired' }] }),
    segments: { c1: [seg('claude', 'claude:1')], x1: [seg('codex', 'x1')], a1: [seg('acp', 'acp:kimi:1')] },
  };
  const fireBoth = () => {
    onAccountsEvent({ type: 'event', kind: 'expired', email: 'a@x', id: 'acc' } as any);
    onAccountsEvent({ type: 'event', kind: 'exhausted' } as any);
  };

  // Global Auto on Home and in a Codex chat suppresses both Codex pool toasts
  set({ ...base, route: { name: 'home' }, prefs: { ...st().prefs, autoRouteNewChats: 'global' }, chatConfig: {} } as any);
  fireBoth();
  set({
    ...base,
    route: { name: 'thread', id: 'x1' },
    prefs: { ...st().prefs, autoRouteNewChats: null },
    chatConfig: { x1: { autoRoute: 'global' } },
  } as any);
  fireBoth();
  // Claude Code chat, ACP chat, and a Codex chat switching toward Claude/ACP stay quiet
  set({ ...base, route: { name: 'thread', id: 'c1' }, chatConfig: {} } as any);
  fireBoth();
  set({ ...base, route: { name: 'thread', id: 'a1' }, chatConfig: {} } as any);
  fireBoth();
  useSessions.setState({ sessions: { x1: { pendingSwitch: { harness: 'acp:kimi', model: null } } as any } });
  set({ ...base, route: { name: 'thread', id: 'x1' }, chatConfig: {} } as any);
  fireBoth();
  assert.equal(st().toasts.length, 0);

  // Harness Auto on a Codex chat and a Claude chat switching toward Codex (pendingSwitch / switching) show both toasts
  useSessions.setState({ sessions: {} });
  set({ ...base, route: { name: 'thread', id: 'x1' }, chatConfig: { x1: { autoRoute: 'harness' } } } as any);
  fireBoth();
  assert.deepEqual(
    st().toasts.map((t) => t.text),
    ['Sign-in expired for a@x', 'All your accounts have reached their usage limits'],
  );
  st().toasts[1].action!.run();
  assert.deepEqual(st().route, { name: 'settings', section: 'account' });
  useSessions.setState({ sessions: { c1: { switching: { harness: 'codex', model: null } } as any } });
  set({ ...base, route: { name: 'thread', id: 'c1' }, chatConfig: {} } as any);
  fireBoth();
  assert.equal(st().toasts.length, 2);
  useSessions.setState({ sessions: {} });
  // a paused login with usage left: not every account is out
  set({ ...base, route: { name: 'thread', id: 'x1' }, chatConfig: {} } as any);
  onAccountsEvent({ type: 'event', kind: 'exhausted', paused: true } as any);
  assert.equal(st().toasts.at(-1)!.text, 'Usage limit reached. A paused account still has usage left.');
});
