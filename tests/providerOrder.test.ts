// Accounts & billing's provider order (src/components/pages/settings/providerOrder.ts): which blocks count as signed in,
// not yet known or empty, and the order that gives. The page that renders it: tests/page-settings-accounts.test.ts.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// the hook's sources are the page test's; here only the pure rules, so their modules stay out
mock.module('../src/lib/mopilot.ts', { namedExports: { useMoPilot: () => ({}), isMoPilotKnown: () => false } });
mock.module('../src/session/harness/useAccountView.ts', { namedExports: { useAccountView: () => ({}) } });

const { harnessPresence, mopilotPresence, orderProviders, basicsPresence, orderBasics, groupBasics, billedByOf, providerUseOf } =
  await import('../src/components/pages/settings/providerOrder.ts');
const { harnessAccountView } = await import('../src/harness/accountView.ts');

test('a provider is signed in with an account listed or in use, unknown while its sign-in is read, otherwise empty', () => {
  const v = (over: any) => ({ active: null, accounts: [], phase: 'ready', ...over });
  // MoPilot credits are in use without being listed as an account
  assert.equal(harnessPresence(v({ active: { key: 'c' } })), 'signed-in');
  assert.equal(harnessPresence(v({ accounts: [{ key: 'a' }], phase: 'signed-out' })), 'signed-in');
  // detecting, idle, running before its account is read or on its own provider, or a refused key: it may have one
  for (const phase of ['checking', 'not-started', 'ready', 'error']) assert.equal(harnessPresence(v({ phase })), 'unknown', phase);
  for (const phase of ['signed-out', 'missing']) assert.equal(harnessPresence(v({ phase })), 'none', phase);
  assert.equal(mopilotPresence(true, false), 'signed-in');
  assert.equal(mopilotPresence(false, false), 'unknown');
  assert.equal(mopilotPresence(false, true), 'none');
  // signed in first, then not known yet, then empty; each group keeps the usual order
  assert.deepEqual(
    orderProviders(['mopilot', 'anthropic', 'openai', 'agents:Google'], {
      mopilot: 'none',
      anthropic: 'none',
      openai: 'unknown',
      'agents:Google': 'signed-in',
    }),
    ['agents:Google', 'openai', 'mopilot', 'anthropic'],
  );
});

test('among the providers you are signed in to: your MoPilot account, then the default agent, then the one used last', () => {
  const order = ['mopilot', 'anthropic', 'openai', 'agents:Google', 'agents:opencode'] as const;
  const all = Object.fromEntries(order.map((p) => [p, 'signed-in'])) as any;
  // nothing used yet: the usual order
  assert.deepEqual(orderProviders(order, all), [...order]);
  // the default agent's provider leads, then the newest use; one never used keeps its usual place after them
  assert.deepEqual(orderProviders(order, all, { favorite: 'agents:opencode', lastAt: { openai: 10, 'agents:Google': 20, mopilot: 5 } }), [
    'mopilot',
    'agents:opencode',
    'agents:Google',
    'openai',
    'anthropic',
  ]);
  // use never lifts a provider over one you are signed in to, and the not-known and empty ones keep their usual order
  assert.deepEqual(
    orderProviders(
      order,
      { ...all, mopilot: 'none', anthropic: 'unknown', openai: 'unknown' },
      {
        favorite: 'openai',
        lastAt: { openai: 99, anthropic: 1, 'agents:Google': 2 },
      },
    ),
    ['agents:Google', 'agents:opencode', 'anthropic', 'openai', 'mopilot'],
  );
});

test('the other agents are grouped by the brand that bills them, and each harness used counts for its block', () => {
  const list = [
    { id: 'opencode', label: 'opencode', state: 'admitted' },
    { id: 'antigravity', label: 'Antigravity', state: 'admitted' },
    { id: 'registry-only', label: 'Some Agent', state: 'signin' },
    { id: 'gemini', label: 'Gemini', state: 'signin' },
  ] as any[];
  // the catalog names Google for Antigravity and Gemini, GitHub for Copilot, AWS for Kiro, Anysphere for Cursor;
  // an agent it doesn't name bills on its own
  assert.equal(billedByOf(list[1]), 'Google');
  assert.equal(billedByOf({ id: 'copilot', label: 'Copilot' }), 'GitHub');
  assert.equal(billedByOf({ id: 'kiro', label: 'Kiro' }), 'AWS');
  assert.equal(billedByOf({ id: 'cursor', label: 'Cursor' }), 'Anysphere');
  assert.equal(billedByOf(list[2]), 'Some Agent');
  const groups = groupBasics(list);
  assert.deepEqual(
    groups.map((g) => [g.block, g.name, g.list.map((b) => b.id)]),
    [
      ['agents:opencode', 'opencode', ['opencode']],
      ['agents:Google', 'Google', ['antigravity', 'gemini']],
      ['agents:Some Agent', 'Some Agent', ['registry-only']],
    ],
  );
  assert.deepEqual(groupBasics([]), []);
  // by harness kind: Claude Code is Anthropic's, Codex OpenAI's, an agent its brand's (the newest of its agents); one not here none
  assert.deepEqual(
    providerUseOf(
      { favorite: 'acp:gemini', lastAt: { claude: 3, codex: 4, 'acp:gemini': 7, 'acp:antigravity': 9, 'acp:kimi': 50 } },
      groups,
    ),
    { favorite: 'agents:Google', lastAt: { anthropic: 3, openai: 4, 'agents:Google': 9 } },
  );
  assert.deepEqual(providerUseOf({ favorite: 'acp:kimi', lastAt: {} }, groups), { favorite: null, lastAt: {} });
  assert.equal(providerUseOf({ favorite: 'codex', lastAt: {} }, []).favorite, 'openai');
});

test("presence from a harness's real status and accounts: ready before its account is read is not known yet", () => {
  const key = {
    id: 'k',
    harness: 'claude',
    email: null,
    plan: null,
    kind: 'apiKey',
    status: 'ok',
    left: null,
    limited: null,
    usage: { windows: [], source: 'polled', at: null },
  };
  const of = (st: any, accounts: any[] = [], active: any = accounts[0] ?? null) =>
    harnessPresence(harnessAccountView(st, { harness: 'codex', accounts, active, multi: true } as any));
  // Codex connected, its account not read yet (or it runs on its own provider): no account listed, still not "none"
  assert.equal(of({ state: 'ready' }), 'unknown');
  // a refused key is an error with no login listed
  assert.equal(of({ state: 'error', error: 'invalid x-api-key', rejected: true }), 'unknown');
  assert.equal(of({ state: 'apikey' }, [key]), 'signed-in');
  assert.equal(of({ state: 'signin' }), 'none');
  assert.equal(of({ state: 'missing' }), 'none');
});

test('other agents: ready ones first, then those being checked, then the rest; a block is as present as its best', () => {
  const list = [
    { id: 'gemini', state: 'signin' },
    { id: 'kimi', state: 'checking' },
    { id: 'opencode', state: 'admitted' },
    { id: 'goose', state: 'off' },
    { id: 'antigravity', state: 'admitted' },
  ] as any[];
  assert.deepEqual(
    orderBasics(list).map((b) => b.id),
    ['opencode', 'antigravity', 'kimi', 'gemini', 'goose'],
  );
  assert.equal(basicsPresence(list), 'signed-in');
  assert.equal(basicsPresence([list[0], list[1]]), 'unknown');
  assert.equal(basicsPresence([list[0], list[3]]), 'none');
  assert.equal(basicsPresence([]), 'none');
});
