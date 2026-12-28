// What imports brought into named browser profiles: listed with the profile's name, removed from it, and gone once its data is cleared (importer.cjs, browserProfilesWiring.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createBrowserProfileWiring } = require('../electron/app/browserProfilesWiring.cjs');
const { createImporter } = require('../electron/capabilities/browser/import/service.cjs');
const { createBrowserData } = require('../electron/capabilities/browser/data.cjs');
const { UNREADABLE } = require('../electron/capabilities/browser/profiles.cjs');
const { profileOf } = require('../shared/browserProfiles.mjs');

const LOGIN = { origin: 'https://a.test', username: 'me', password: 'p' };
const COOKIE = { host: 'a.test', name: 'sid', value: '1', path: '/', secure: true, httpOnly: true, sameSite: 'lax', expires: 9e9 };

/** The real profile registry, stores and importer in a temporary folder; only Electron's sessions are stand-ins. */
function world(t: any) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-profiles-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jars = new Map<string, Set<string>>();
  const stuck = new Set<string>();
  const session = (id: string) => {
    if (!jars.has(id)) jars.set(id, new Set());
    const jar = jars.get(id)!;
    return {
      cookies: {
        set: async (c: any) => void jar.add(c.name),
        remove: async (_url: string, name: string) => {
          if (stuck.has(id)) throw new Error('busy');
          jar.delete(name);
        },
        flushStore: async () => undefined,
      },
    };
  };
  const wiring = createBrowserProfileWiring({
    app: { getPath: () => dir },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(s),
      decryptString: (b: Buffer) => b.toString(),
    },
    live: {},
    storage: () => 'shared',
    supported: () => true,
    broadcast: () => undefined,
    panels: () => ({ partitionOf: () => null, session: (partition: string) => session(profileOf(partition) ?? 'default') }),
    pages: {} as any,
  });
  const importer = createImporter({
    userData: () => dir,
    data: createBrowserData({ userData: () => dir }),
    logins: () => wiring.loginStore(),
    session: () => session('default'),
    target: wiring.importTarget,
    profiles: () => wiring.profiles().list(),
    broadcast: () => undefined,
  });
  /** Runs an import of one sign-in and one password into a profile, past the reads of the other browser. */
  const bring = async (profile?: string) => {
    importer.job = {
      id: 'j',
      src: { id: 'chrome', name: 'Chrome', kind: 'chromium' },
      prof: { id: 'Default' },
      wanted: { cookies: true, passwords: true },
      failed: {},
      cookies: [COOKIE],
      passwords: [LOGIN],
    };
    const results = await importer.run({ jobId: 'j', sites: ['a.test'], profile });
    assert.deepEqual([results.cookies.status, results.passwords.status], ['ok', 'ok']);
  };
  /** [what, the profile's name] of every line. */
  const lines = () => {
    const { cookies, passwords } = importer.imported();
    return [...cookies.map((c: any) => [c.site, c.profile?.name]), ...passwords.map((p: any) => [`${p.count} password`, p.profile?.name])];
  };
  return { dir, wiring, importer, bring, lines, jars, stuck };
}

test('what went into a named profile is listed with its name, and taken out of that profile alone', async (t) => {
  const w = world(t);
  const work = w.wiring.profiles().create('Work');
  await w.bring();
  await w.bring(work.id);
  assert.deepEqual(w.lines(), [
    ['a.test', undefined],
    ['a.test', 'Work'],
    ['1 password', undefined],
    ['1 password', 'Work'],
  ]);
  assert.equal(await w.importer.removeCookies('a.test', work.id), 1);
  assert.deepEqual([...w.jars.get(work.id)!], []);
  assert.deepEqual([...w.jars.get('default')!], ['sid']);
  assert.equal(w.importer.deletePasswords('chrome', work.id), 1);
  assert.deepEqual(w.lines(), [
    ['a.test', undefined],
    ['1 password', undefined],
  ]);
  // with no profile named it is the shared one, as before
  assert.equal(await w.importer.removeCookies('a.test'), 1);
  assert.equal(w.importer.deletePasswords('chrome'), 1);
  assert.deepEqual(w.lines(), []);
  await assert.rejects(w.importer.removeCookies('a.test', 'gone0000'), { code: 'profile_deleted' });
});

test('Remove all takes the sign-ins out of every profile; one that refuses is said once the others are done', async (t) => {
  const w = world(t);
  const work = w.wiring.profiles().create('Work');
  const home = w.wiring.profiles().create('Home');
  for (const id of [undefined, work.id, home.id]) await w.bring(id);
  w.stuck.add(work.id);
  await assert.rejects(w.importer.removeCookies(), /1 imported cookie could not be removed/);
  assert.deepEqual(
    w.lines().filter(([what]: any) => what === 'a.test'),
    [['a.test', 'Work']],
  );
  w.stuck.clear();
  assert.equal(await w.importer.removeCookies(), 1);
  assert.deepEqual(
    [...w.jars.values()].flatMap((jar) => [...jar]),
    [],
  );
});

test('with the list of profiles unreadable, the shared profile is still listed and Remove all says why it takes out nothing', async (t) => {
  const w = world(t);
  await w.bring();
  fs.writeFileSync(path.join(w.dir, 'capabilities', 'browser-profiles.json'), 'nope');
  w.wiring.profiles().data = null;
  assert.deepEqual(w.lines(), [
    ['a.test', undefined],
    ['1 password', undefined],
  ]);
  await assert.rejects(w.importer.removeCookies(), { message: UNREADABLE });
  assert.deepEqual([...w.jars.get('default')!], ['sid']);
});

test('clearing one profile, or everything, takes the imported sign-ins off the list; the passwords stay, and a clear never fails for the list', async (t) => {
  const w = world(t);
  const work = w.wiring.profiles().create('Work');
  await w.bring();
  await w.bring(work.id);
  await w.importer.cleared(work.id);
  assert.deepEqual(w.lines(), [
    ['a.test', undefined],
    ['1 password', undefined],
    ['1 password', 'Work'],
  ]);
  await w.importer.cleared();
  assert.deepEqual(w.lines(), [
    ['1 password', undefined],
    ['1 password', 'Work'],
  ]);
  await w.importer.cleared('gone0000');
});

test("a profile has one record of its imports, which orders an import and a removal; a deleted profile's is forgotten", (t) => {
  const w = world(t);
  const { id } = w.wiring.profiles().create('Work');
  const { ledger } = w.wiring.importTarget(id);
  assert.equal(w.wiring.importTarget(id).ledger, ledger);
  w.wiring.forget(id);
  assert.notEqual(w.wiring.importTarget(id).ledger, ledger);
});

test('an importer without named profiles lists and removes the shared one', async (t) => {
  const w = world(t);
  await w.bring();
  w.importer.o.profiles = undefined;
  assert.equal(w.importer.imported().cookies.length, 1);
  assert.equal(await w.importer.removeCookies(), 1);
});
