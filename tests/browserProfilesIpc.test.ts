// Named browser profiles' IPC (electron/app/ipc/browserProfiles.cjs), and what reads them: saved logins, the agent's
// tab list and imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { partitionOf } from '../shared/browserProfiles.mjs';
import { tmp, wiring } from './support/browser-profiles-kit.ts';

const require = createRequire(import.meta.url);
const { UNREADABLE } = require('../electron/capabilities/browser/profiles.cjs');
const { createBrowserProfileWiring } = require('../electron/app/browserProfilesWiring.cjs');
const ipc = require('../electron/app/ipc/browserProfiles.cjs');
const logins = require('../electron/app/ipc/browserLogins.cjs');
const { LocalTabContents } = require('../electron/capabilities/browser/localBackend.cjs');
const { CredentialHandoff } = require('../electron/capabilities/browser/credentials.cjs');
const { createBrowserTools } = require('../electron/capabilities/browser/hostTools.cjs');
const { tabTools } = require('../electron/capabilities/browser/hostTabTools.cjs');
const { BrowserImporter } = require('../electron/capabilities/browser/import/importer.cjs');
const { createImporter } = require('../electron/capabilities/browser/import/service.cjs');

test('IPC: state and writes; deleting is refused while in use, else closes its pages and removes everything', async () => {
  const w = wiring();
  const handlers = new Map<string, any>();
  const sessions = new Map<string, any>();
  const cleared: string[] = [];
  const session = (name: string) =>
    sessions.get(name) ??
    (sessions.set(name, {
      name,
      clearStorageData: async () => cleared.push('data'),
      clearCache: async () => cleared.push('cache'),
      clearAuthCache: async () => Promise.reject(new Error('gone')),
      cookies: { flushStore: async () => {} },
      flushStorageData: () => {},
    }),
    sessions.get(name));
  const dropped: string[] = [];
  let contents: any[] = [];
  const closed: any[] = [];
  let acting = false;
  let importing = false;
  const imports: string[] = [];
  ipc.register(
    { handle: (c: string, fn: any) => handlers.set(c, fn) },
    {
      wiring: () => w.made,
      live: {
        browserTabs: { acting: () => acting },
        browserImporter: () => ({ importingInto: () => importing, cleared: async (profile: string) => imports.push(profile) }),
        paneViews: { close: (wc: any) => wc.view && !!closed.push(wc) },
      },
      webContents: { getAllWebContents: () => contents },
      BrowserWindow: { fromWebContents: (wc: any) => (wc.window ? { close: () => closed.push(wc) } : null) },
      storage: () => ({ session, drop: (p: string) => dropped.push(p) }),
    },
  );
  const call = (c: string, ...a: any[]) => handlers.get(c)({}, ...a);
  assert.deepEqual(call('browser:profiles'), { supported: true, profiles: [], uses: null });
  const { id } = call('browser:createProfile', 'Work');
  assert.deepEqual(call('browser:renameProfile', id, 'Job'), { ok: true });
  assert.deepEqual(call('browser:pickProfile', 'c', id), { ok: true });
  assert.deepEqual(call('browser:profiles', 'c'), { supported: true, profiles: [{ id, name: 'Job' }], uses: id });
  assert.deepEqual(call('browser:pickProfile', 'c'), { ok: true });
  const ses = session(partitionOf(id));
  const wc = (extra: object) => ({ session: ses, isDestroyed: () => false, ...extra });
  contents = [
    wc({ view: true, navigationHistory: { clear: () => {} } }),
    wc({ window: true, navigationHistory: { clear: () => {} } }),
    wc({ navigationHistory: { clear: () => {} } }),
    { session: {}, isDestroyed: () => false },
  ];
  assert.deepEqual(await call('browser:clearProfile', id), { ok: true });
  // the sign-ins an import brought there went with the rest
  assert.deepEqual(imports, [id]);
  acting = true;
  assert.deepEqual(await call('browser:removeProfile', id), { ok: false, message: 'An agent is using this profile. Stop it first.' });
  acting = false;
  importing = true;
  assert.deepEqual(await call('browser:removeProfile', id), {
    ok: false,
    message: 'An import into this profile is running. Cancel it first.',
  });
  importing = false;
  cleared.length = 0;
  assert.deepEqual(await call('browser:removeProfile', id), { ok: true });
  assert.equal(closed.length, 2);
  assert.deepEqual(cleared, ['data', 'cache']);
  assert.deepEqual(dropped, [partitionOf(id)]);
  const gone = { ok: false, message: 'That profile was deleted' };
  assert.deepEqual(await call('browser:removeProfile', id), gone);
  assert.deepEqual(await call('browser:clearProfile', id), gone);
  // a failure is said, not thrown
  const other = call('browser:createProfile', 'Two').id;
  session(partitionOf(other)).clearStorageData = undefined;
  session(partitionOf(other)).clearCache = async () => Promise.reject(new Error('disk'));
  contents = [];
  assert.equal((await call('browser:clearProfile', other)).ok, false);
  session(partitionOf(other)).clearStorageData = undefined;
  assert.equal((await call('browser:removeProfile', other)).ok, false);
  // unreadable: said, and Start over replaces it
  fs.writeFileSync(path.join(w.userData, 'capabilities', 'browser-profiles.json'), 'nope');
  w.made.profiles().data = null;
  assert.deepEqual(call('browser:profiles', 'c'), { supported: true, profiles: [], uses: null, error: UNREADABLE });
  assert.deepEqual(call('browser:createProfile', 'x'), { ok: false, message: UNREADABLE });
  assert.equal((await call('browser:clearProfile', other)).ok, false);
  assert.equal((await call('browser:removeProfile', other)).ok, false);
  assert.deepEqual(call('browser:resetProfiles'), { ok: true });
});

test('saved logins are the page’s profile’s: the key button, filling, the agent’s sheet and forgetting one', async () => {
  const handlers = new Map<string, any>();
  const shared = { list: () => ['shared'], remove: () => false };
  const own = { list: () => ['own'], remove: (id: string) => id === 'mine', available: () => true };
  const pages: Record<number, any> = { 1: { isDestroyed: () => false }, 2: { isDestroyed: () => true } };
  logins.register(
    { handle: (c: string, fn: any) => handlers.set(c, fn) },
    {
      store: () => shared,
      storeFor: () => own,
      assist: () => ({}),
      webContents: { fromId: (id: number) => pages[id] },
      panelSessions: () => [],
      confirm: async () => true,
    },
  );
  const list = (page?: number) => handlers.get('browser:logins')({}, 'https://a.test/x', page);
  assert.deepEqual(list(1), ['own']);
  assert.deepEqual(list(2), ['shared']);
  assert.deepEqual(list(), ['shared']);
  const handoff = new CredentialHandoff({ store: shared, storeFor: () => own });
  assert.equal(handoff.storeFor({}), own);
  assert.equal(new CredentialHandoff({ store: shared }).storeFor({}), shared);
  handoff.ask({ origin: 'https://a.test' }, null, own);
  assert.deepEqual(handoff.list()[0].saved, ['own']);
  assert.equal(handoff.forget('mine'), true);
  assert.equal(handoff.forget('other'), false);
});

test('the agent’s sheet is handed the tab’s backend, and gets its page’s profile, not Default', () => {
  const w = wiring();
  const id = (w.made.profiles().create('Work') as any).id;
  const [shared, work] = [{}, {}];
  w.sessions.set(shared, 'persist:browser');
  w.sessions.set(work, `persist:browser-p-${id}`);
  for (const [session, store] of [
    [work, w.made.loginStore(id)],
    [shared, w.made.loginStore()],
  ] as const) {
    assert.equal(w.made.loginsFor({ session }), store);
    assert.equal(w.made.loginsFor(new LocalTabContents({ session })), store);
  }
  assert.notEqual(w.made.loginStore(id), w.made.loginStore());
});

test('the agent’s tab list: unchanged without profiles, and never claimed for a machine chat', async () => {
  const tab = { id: 'tab_1', title: 't', url: 'https://a.test/', backend: 'wc' };
  const tabs: any = { current: () => tab, list: () => [tab] };
  const list = (profiles: any) =>
    tabTools({ tabs, folders: null, profiles, today: () => 'today' } as any).browser_tabs_context({}, { chatId: 'c' });
  const plain = await list(null);
  assert.equal(plain, 'Tabs in this chat:\n- tab_1 (current): "t" https://a.test/\ntoday');
  const profiles = { tag: () => ' [profile: Work]', footer: () => '\nNew tabs open in Work.' };
  assert.equal(await list({ tag: () => '', footer: () => '' }), plain);
  assert.match(await list(profiles), /a\.test\/ \[profile: Work\]\nNew tabs open in Work\./);
  tabs.localDataAllowed = () => true;
  assert.match(await list(profiles), /profile: Work/);
  tabs.localDataAllowed = () => false;
  assert.equal(await list(profiles), plain);
});

test('an import into a profile counts as running only while it writes', () => {
  const importer = new BrowserImporter({} as any);
  assert.equal(importer.importingInto('a'), false);
  (importer as any).job = { running: true, into: 'a' };
  assert.equal(importer.importingInto('a'), true);
  assert.equal(importer.importingInto('b'), false);
});

test('import: cookies and passwords go into the chosen profile and its own record; a deleted one takes nothing', async () => {
  const w = wiring();
  const written: string[] = [];
  const profileSession = { cookies: { set: async (c: any) => written.push(c.name), flushStore: async () => {} } };
  const made = createBrowserProfileWiring({
    app: { getPath: () => w.userData },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(s),
      decryptString: (b: Buffer) => b.toString(),
    },
    live: w.live,
    storage: () => 'shared',
    supported: () => true,
    broadcast: () => {},
    panels: () => ({ partitionOf: () => null, session: () => profileSession }),
    pages: {} as any,
  });
  const work = made.profiles().create('Work').id;
  assert.equal(made.importTarget('0badc0de'), null);
  const target = made.importTarget(work);
  assert.equal(target.session(), profileSession);
  assert.equal(target.logins(), made.loginStore(work));
  const none = { assertWritable: () => assert.fail('the shared record'), recordLast: () => {} };
  const importer = new BrowserImporter({ ledger: none, target: made.importTarget, broadcast: () => {}, readers: {} } as any);
  const job = () => ({
    id: 'j',
    src: { id: 'chrome', name: 'Chrome' },
    prof: { id: 'Default' },
    wanted: { passwords: true, cookies: true },
    failed: {},
    cookies: [{ host: 'a.test', name: 'sid', value: '1', path: '/', secure: true, httpOnly: false, sameSite: 'lax', expires: 0 }],
    passwords: [{ origin: 'https://a.test', username: 'u', password: 'p' }],
  });
  (importer as any).job = job();
  await assert.rejects(importer.run({ jobId: 'j', sites: [], profile: '0badc0de' }), { code: 'profile_deleted' });
  const bare = new BrowserImporter({ ledger: none, broadcast: () => {}, readers: {} } as any);
  (bare as any).job = job();
  await assert.rejects(bare.run({ jobId: 'j', sites: [], profile: work }), { code: 'profile_deleted' });
  (importer as any).o.ledger = { ...none, recordLast: () => {} };
  const results = await importer.run({ jobId: 'j', sites: ['a.test'], profile: work });
  assert.equal(results.passwords.status, 'ok');
  // the cookies go to the profile's session, and its own record remembers them
  assert.equal(results.cookies.status, 'ok');
  assert.deepEqual(written, ['sid']);
  assert.equal(made.loginStore(work).list('https://a.test').length, 1);
  assert.equal(made.loginStore().list('https://a.test').length, 0);
  // with no profile named it writes where it always did
  const plain = new BrowserImporter({
    ledger: { ...none, assertWritable: () => {} },
    broadcast: () => {},
    readers: {},
    logins: () => made.loginStore(),
  } as any);
  (plain as any).o.session = () => assert.fail('no cookies asked for');
  (plain as any).job = { ...job(), wanted: { passwords: true } };
  await plain.run({ jobId: 'j', sites: ['a.test'] });
  assert.equal(made.loginStore().list('https://a.test').length, 1);
});

test('the importer is made with where a profile’s import writes', () => {
  const target = () => null;
  const made = createImporter({
    userData: tmp,
    data: {} as any,
    logins: () => null as any,
    session: () => null,
    target,
    broadcast: () => {},
  });
  assert.equal(made.o.target, target);
});

test('the import call passes the chosen profile on', async () => {
  const handlers = new Map<string, any>();
  const asked: any[] = [];
  require('../electron/app/ipc/browserImport.cjs').register(
    { handle: (c: string, fn: any) => handlers.set(c, fn) },
    { importer: () => ({ run: async (req: any) => (asked.push(req), {}) }), enabled: () => true },
  );
  await handlers.get('browser:import:run')({}, { jobId: 'j', sites: [], profile: 'abc' });
  assert.deepEqual(asked, [{ jobId: 'j', sites: [], profile: 'abc' }]);
});

test('the agent’s tab list marks popups, marks and blank pages, and the registered tool names the profile', async () => {
  const tab = { id: 'tab_2', kind: 'popup', mark: 'handoff', title: 'p', url: '', backend: 'wc' };
  let shown: any[] = [tab];
  const tabs: any = { current: () => null, list: () => shown, create: async () => (shown = [tab]), state: () => [] };
  const tools = createBrowserTools({
    tabs,
    grants: {},
    profiles: { tag: () => '', footer: () => '\nNew tabs open in Work.' },
  } as any);
  const context = tools.find((t: any) => t.name === 'browser_tabs_context');
  const out = await context.handler({}, { chatId: 'c', segmentId: 's' });
  assert.match(JSON.stringify(out), /tab_2 \(popup window\) \[handoff\]: \\"p\\" about:blank\\nNew tabs open in Work\./);
  tabs.create = async () => undefined;
  shown = [];
  assert.match(JSON.stringify(await context.handler({}, { chatId: 'c', segmentId: 's' })), /No tabs in this chat\.\\nNew tabs/);
});
