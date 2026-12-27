// The user's names and pauses on the account list: laid over what a harness reports, shown by every surface through accountName and the
// row, read from main once, changed through it, and told to the switching offers.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, act } from 'react';
import { createRoot } from 'react-dom/client';
import { window } from './support/dom.ts';
import { fakeNative, installNativeStub } from './support/ports/native.ts';

let list: () => Promise<any> = async () => ({});
const calls: any[] = [];
const told: ((list: any) => void)[] = [];
installNativeStub(
  fakeNative({
    accountMeta: {
      list: () => list(),
      set: async (...a: any[]) => {
        calls.push(['set', ...a]);
        return { [`["${a[0]}","${a[1]}"]`]: { ...(a[2].name ? { name: a[2].name } : {}), ...(a[2].paused ? { paused: true } : {}) } };
      },
      onChanged: (cb: (l: any) => void) => {
        told.push(cb);
        return () => void told.splice(told.indexOf(cb), 1);
      },
    },
  }),
);
const { withAccountMeta, isPaused } = await import('../src/harness/accountMeta.ts');
const { accountName } = await import('../src/harness/accounts.ts');
const { harnessAccountView } = await import('../src/harness/accountView.ts');
const store = await import('../src/session/harness/accountMeta.ts');

const acct = (id: string, over: any = {}) => ({
  id,
  harness: 'claude',
  email: `${id}@example.test`,
  plan: 'Max',
  kind: 'subscription',
  status: 'ok',
  usage: { windows: [], source: 'none', at: null },
  left: null,
  limited: null,
  ...over,
});
const view = (accounts: any[], active = accounts[0]) => ({ harness: 'claude', active, accounts, multi: true }) as any;
const key = (harness: string, id: string) => JSON.stringify([harness, id]);

afterEach(() => {
  store.resetAccountMeta();
  list = async () => ({});
  calls.length = 0;
});

test('a name and a pause are laid on the account, and an account with no note stays as it was', () => {
  const a = acct('a');
  const b = acct('b');
  const out = withAccountMeta(view([a, b], a), { [key('claude', 'a')]: { name: 'Work', paused: true } });
  assert.equal(out.accounts[0].name, 'Work');
  assert.equal(out.accounts[0].paused, true);
  assert.equal(out.accounts[1], b);
  assert.equal(out.active, out.accounts[0]);
  // an active account the list does not hold is noted too; none stays none
  const alone = withAccountMeta(view([b], a), { [key('claude', 'a')]: { name: 'Work' } });
  assert.equal(alone.active?.name, 'Work');
  assert.equal(withAccountMeta({ ...view([]), active: null }, {}).active, null);
  // a name alone does not pause, a pause alone does not name
  const only = withAccountMeta(view([a]), { [key('claude', 'a')]: { paused: true } }).accounts[0];
  assert.equal(only.name, undefined);
  assert.equal(withAccountMeta(view([a]), { [key('claude', 'a')]: { name: 'N' } }).accounts[0].paused, undefined);
  assert.equal(isPaused({ [key('claude', 'a')]: { paused: true } }, 'claude', 'a'), true);
  assert.equal(isPaused({}, 'claude', 'a'), false);
});

test('every surface names an account by the name the user gave, even one not yet verified', () => {
  assert.equal(accountName(acct('a')), 'a@example.test');
  assert.equal(accountName(acct('a', { name: 'Work' })), 'Work');
  assert.equal(accountName(acct('a', { name: 'Work', unverified: true })), 'Work');
});

test('the account view says whether a row is paused', () => {
  const rows = harnessAccountView({ state: 'ready' } as any, view([acct('a'), acct('b', { paused: true })]), {}).accounts;
  assert.deepEqual(
    rows.map((r) => [r.name, r.paused]),
    [
      ['a@example.test', false],
      ['b@example.test', true],
    ],
  );
});

test('the notes are read from main once, and read again after a read that failed', async () => {
  let reads = 0;
  list = async () => {
    reads++;
    if (reads === 1) throw new Error('not yet');
    return { [key('claude', 'a')]: { paused: true } };
  };
  await store.loadAccountMeta();
  assert.deepEqual(store.getAccountMeta(), {});
  await store.loadAccountMeta();
  await store.loadAccountMeta();
  assert.equal(reads, 2);
  assert.equal(store.getAccountMeta()[key('claude', 'a')]?.paused, true);
});

test("a change goes to main and every reader sees what main answers; another window's change reaches it too", async () => {
  let seen = 0;
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  function Probe() {
    const notes = store.useAccountMeta();
    seen = Object.keys(notes).length;
    return h('span', null, String(seen));
  }
  await act(async () => root.render(h(Probe)));
  await act(async () => store.setAccountMeta('claude', 'a', { name: 'Work' }));
  assert.equal(seen, 1);
  assert.deepEqual(calls[0], ['set', 'claude', 'a', { name: 'Work' }]);
  // another window's change, or a removed login's notes going, reach every reader without asking again
  await act(async () => told[0]({ [key('claude', 'z')]: { name: 'Other' }, [key('codex', 'q')]: { paused: true } }));
  assert.equal(seen, 2);
  await act(async () => told[0]({}));
  assert.equal(seen, 0);
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  assert.equal(window.document.body.innerHTML, '');
});

test('a change main refuses rejects and leaves the notes as they were', async () => {
  const native = (await import('../src/lib/native.ts')).native as any;
  const set = native.accountMeta.set;
  native.accountMeta.set = async () => {
    throw new Error('could not save');
  };
  try {
    await assert.rejects(store.setAccountMeta('claude', 'a', { name: 'X' }), /could not save/);
    assert.deepEqual(store.getAccountMeta(), {});
  } finally {
    native.accountMeta.set = set;
  }
});
