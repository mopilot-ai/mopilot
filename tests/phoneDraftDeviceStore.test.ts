// The phone's own storage for unsent words (#6451): a table of ciphertext beside the chats', a key of its own in the device-only keychain, old rows dropped at start, one more write as the app is left, and a read that waits while the phone is locked; and what leaving an account or removing a computer takes along.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createRequire } from 'node:module';
import { checkSecureKey, checkSecureValue } from './support/phone/secure-store-rules.ts';
const require = createRequire(new URL('../mobile/package.json', import.meta.url));
const table = new Map<string, { value: string; at: number }>();
const statements: string[] = [];
const secrets = new Map<string, string>();
let locked = false;
const appListeners = new Set<(state: string) => void>();
const appIs = (state: string) => [...appListeners].forEach((l) => l(state));
mock.module(require.resolve('react-native'), {
  namedExports: {
    AppState: {
      currentState: 'active',
      addEventListener: (_event: string, listener: (state: string) => void) => {
        appListeners.add(listener);
        return { remove: () => void appListeners.delete(listener) };
      },
    },
  },
});
mock.module(require.resolve('@react-native-community/netinfo'), { defaultExport: { configure() {}, addEventListener: () => () => {} } });
mock.module(require.resolve('expo-secure-store'), {
  namedExports: {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 3,
    getItemAsync: async (name: string) => {
      checkSecureKey(name);
      if (locked) throw new Error('interaction is not allowed');
      return secrets.get(name) ?? null;
    },
    deleteItemAsync: async (name: string) => void secrets.delete(name),
    setItemAsync: async (name: string, value: string, options: any) => {
      checkSecureKey(name);
      checkSecureValue(value);
      assert.equal(options.keychainAccessible, 3);
      secrets.set(name, value);
    },
  },
});
mock.module(require.resolve('expo-sqlite'), {
  namedExports: {
    openDatabaseAsync: async (name: string) => ({
      execAsync: async (sql: string) => void statements.push(`${name}: ${sql}`),
      getAllAsync: async () => [...table.entries()].sort((a, b) => a[1].at - b[1].at).map(([key, row]) => ({ key, value: row.value })),
      runAsync: async (sql: string, first: string | number, value?: string, at?: number) => {
        if (sql.startsWith('INSERT')) table.set(first as string, { value: value!, at: at! });
        else if (sql.includes('at < ?')) for (const [k, row] of table) row.at < (first as number) && table.delete(k);
        else table.delete(first as string);
      },
    }),
  },
});
const cryptoModulePath = '../mobile/src/platform/crypto.ts';
mock.module(new URL(cryptoModulePath, import.meta.url).href, {
  namedExports: {
    phonePrimitives: () => ({
      randomBytes: (n: number) => new Uint8Array(n).fill(9),
      aeadSeal: (_k: Uint8Array, _n: Uint8Array, plain: Uint8Array) => plain.slice().reverse(),
      aeadOpen: (_k: Uint8Array, _n: Uint8Array, box: Uint8Array) => box.slice().reverse(),
    }),
  },
});
// through variables, so the desktop typecheck does not follow into React Native's global types
const storePath = '../mobile/src/platform/draftStore.ts';
const draftsPath = '../mobile/src/presentation/drafts.ts';
const keptPath = '../mobile/src/presentation/keptDrafts.ts';
const leavePath = '../mobile/src/accountLeave.ts';
const { openKeptDrafts } = await import(storePath);
const { createDraftStore, draftKey } = await import(draftsPath);
const { DRAFT_MAX_AGE_MS } = await import(keptPath);
const { forgetComputer, leaveAccount } = await import(leavePath);

const KEY = 'mobile-remote-drafts-key';
const A = draftKey('u', 'p1', 'c1');
const B = draftKey('u', 'p2', 'c1');
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test('words typed as the app is left are on the phone, sealed under a key of their own, and there again after a new start', async () => {
  const drafts = createDraftStore(openKeptDrafts());
  await settle();
  assert.match(statements[0], /^mobile-remote-chats\.db: .*chat_drafts/);
  assert.equal(secrets.size, 0, 'no key for a phone with no drafts');
  drafts.of(A).typed('please also run the tests');
  assert.equal(table.size, 0);
  appIs('inactive');
  await settle();
  assert.equal(secrets.get(KEY), '09'.repeat(32));
  assert.ok(table.has(A) && !table.get(A)!.value.includes(Buffer.from('please').toString('hex')), 'sealed');
  const next = createDraftStore(openKeptDrafts());
  await settle();
  assert.equal(next.of(A).get(), 'please also run the tests');
});

test('a draft nobody touched for two months is dropped at the next start', async () => {
  table.get(A)!.at = Date.now() - DRAFT_MAX_AGE_MS - 1000;
  const next = createDraftStore(openKeptDrafts());
  await settle();
  assert.equal(next.of(A).get(), '');
  assert.equal(table.size, 0);
});

test('an app started behind the lock screen reads its drafts when it comes to the front, and loses none of them', async () => {
  const first = createDraftStore(openKeptDrafts());
  await settle();
  first.of(A).typed('half a thought');
  appIs('background');
  await settle();
  locked = true;
  const next = createDraftStore(openKeptDrafts());
  // the reply typed under a notification, while the phone is locked
  next.add(A, 'yes, go ahead');
  await settle();
  appIs('inactive');
  await settle();
  assert.deepEqual([next.of(A).get(), table.size], ['yes, go ahead', 1]);
  locked = false;
  appIs('active');
  await settle();
  assert.equal(next.of(A).get(), 'half a thought\nyes, go ahead');
  assert.equal(appListeners.size > 0, true);
});

test('a removed computer takes the drafts and saved chats of its own chats, and one store that fails does not keep the others', async () => {
  table.clear();
  const drafts = createDraftStore(openKeptDrafts());
  await settle();
  drafts.of(A).typed('one');
  drafts.of(B).typed('two');
  appIs('background');
  await settle();
  const kept: string[][] = [];
  const keys = [JSON.stringify(['u', 'p1', 'x']), JSON.stringify(['u', 'p2', 'x'])];
  const cache = { prune: async (keep: (key: string) => boolean) => void kept.push(keys.filter(keep)) };
  const broken = { prune: async () => Promise.reject(new Error('disk')) };
  await forgetComputer('p1', { drafts, caches: [cache, null, broken, undefined, cache] });
  assert.deepEqual([...table.keys()], [B]);
  assert.deepEqual([drafts.of(A).get(), drafts.of(B).get()], ['', 'two']);
  assert.deepEqual(kept, [[keys[1]], [keys[1]]]);
  await forgetComputer('p2', { drafts: { forget: async () => Promise.reject(new Error('disk')) }, caches: [cache] });
  assert.deepEqual(kept.at(-1), [keys[0]]);
});

test('leaving the account takes every draft and their key', async () => {
  const drafts = createDraftStore(openKeptDrafts());
  await settle();
  drafts.of(A).typed('private');
  appIs('background');
  await settle();
  assert.ok(table.size > 0 && secrets.has(KEY));
  await leaveAccount({ runtime: { signOut: async () => undefined }, drafts });
  assert.deepEqual([table.size, secrets.has(KEY), drafts.of(A).get()], [0, false, '']);
  await leaveAccount({ runtime: { signOut: async () => undefined }, drafts: { forget: async () => Promise.reject(new Error('disk')) } });
});
