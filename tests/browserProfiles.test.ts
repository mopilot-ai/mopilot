// Named browser profiles in main (electron/capabilities/browser/profiles.cjs, app/browserProfilesWiring.cjs,
// app/ipc/browserProfiles.cjs): names, which profile a chat's new tab gets, deletion, and what each keeps apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { cleanName, isProfilePartition, partitionOf, profileOf } from '../shared/browserProfiles.mjs';
import { setup, FakeWC } from './support/browser-view-fixture.ts';
import { tmp, wiring } from './support/browser-profiles-kit.ts';

const require = createRequire(import.meta.url);
const { LocalTabContents } = require('../electron/capabilities/browser/localBackend.cjs');
const { BrowserProfiles, UNREADABLE } = require('../electron/capabilities/browser/profiles.cjs');
const { BrowserStorage } = require('../electron/capabilities/browser/storage.cjs');
const _logins = require('../electron/app/ipc/browserLogins.cjs');

const journal = (children: Record<string, any>) => () => ({ child: (id: string) => children[id] });

test('names: trimmed, without control characters, at most 32 code points, unique and never Default', () => {
  assert.deepEqual(cleanName('  Wo\u0007rk\n '), { name: 'Work' });
  assert.equal([...cleanName('\u{1F600}'.repeat(40)).name!].length, 32);
  for (const bad of ['', '  ', null, undefined]) assert.deepEqual(cleanName(bad), { error: 'Enter a name' });
  for (const taken of ['default', 'WORK'])
    assert.deepEqual(cleanName(taken, [{ id: '11111111', name: 'Work' }]), { error: 'A profile with that name already exists' });
  assert.equal(partitionOf('default'), 'persist:browser');
  assert.equal(partitionOf('0123abcd'), 'persist:browser-p-0123abcd');
  assert.throws(() => partitionOf('../x'));
  assert.equal(profileOf('persist:browser'), 'default');
  assert.equal(profileOf('persist:browser-p-0123abcd'), '0123abcd');
  assert.equal(profileOf('persist:browser-p-nope'), null);
  assert.equal(profileOf('mopilot-chat-a-12345678'), null);
  assert.equal(isProfilePartition(7), false);
});

test('registry: create, rename, the limit, two creates in a row, and a removed id is never used again', () => {
  const dir = tmp();
  let changes = 0;
  const p = new BrowserProfiles({ dir, onChange: () => changes++ });
  const a = p.create('Work');
  const b = p.create('Client');
  assert.ok(a.ok && b.ok && a.id !== b.id);
  assert.equal(changes, 2);
  assert.deepEqual(new BrowserProfiles({ dir }).list(), [
    { id: a.id, name: 'Work' },
    { id: b.id, name: 'Client' },
  ]);
  assert.deepEqual(p.create('work'), { ok: false, message: 'A profile with that name already exists' });
  assert.deepEqual(p.rename(a.id, 'client'), { ok: false, message: 'A profile with that name already exists' });
  assert.deepEqual(p.rename(a.id, 'WORK'), { ok: true });
  assert.deepEqual(p.rename('0badc0de', 'x'), { ok: false, message: 'That profile was deleted' });
  for (let i = 0; i < 8; i++) p.create(`p${i}`);
  assert.deepEqual(p.create('one more'), { ok: false, message: 'You can have up to 10 profiles' });
  p.pickChat('chat', a.id);
  p.forget(a.id);
  assert.equal(p.has(a.id), false);
  assert.equal(p.partitionFor('chat'), 'persist:browser');
  assert.deepEqual(p.read().removed, [a.id]);
});

test('which partition: the chat’s pick, else an attached parent’s, else the storage setting', () => {
  let storage = 'shared';
  const children: Record<string, any> = {
    child: { parentId: 'root' },
    grand: { parentId: 'child' },
    gone: { parentId: 'root', detached: true },
    loop: { parentId: 'loop2' },
    loop2: { parentId: 'loop' },
  };
  let supported = true;
  const p = new BrowserProfiles({ dir: tmp(), storage: () => storage, journal: journal(children), supported: () => supported });
  assert.equal(p.partitionFor('root'), 'persist:browser');
  assert.equal(p.uses('root'), 'default');
  const work = p.create('Work').id;
  assert.deepEqual(p.pickChat('root', work), { ok: true });
  for (const id of ['root', 'child', 'grand']) assert.equal(p.partitionFor(id), partitionOf(work), id);
  assert.equal(p.partitionFor('gone'), 'persist:browser');
  assert.equal(p.partitionFor('loop'), 'persist:browser');
  assert.equal(p.partitionFor(null), 'persist:browser');
  storage = 'session';
  assert.match(p.partitionFor('other'), /^mopilot-chat-other-/);
  assert.equal(p.uses('other'), null);
  // an explicit pick beats "This chat only", Default included
  p.pickChat('other', 'default');
  assert.equal(p.partitionFor('other'), 'persist:browser');
  p.pickChat('other', null);
  assert.match(p.partitionFor('other'), /^mopilot-chat-other-/);
  // views off: picks are ignored altogether
  supported = false;
  assert.match(p.partitionFor('root'), /^mopilot-chat-root-/);
  assert.equal(p.footer('root'), '');
  assert.deepEqual(p.pickChat('', work), { ok: false, message: 'Open a chat first' });
  assert.deepEqual(p.pickChat('x', '0badc0de'), { ok: false, message: 'That profile was deleted' });
  p.dropChat('root');
  p.dropChat('never');
  assert.equal(p.pickOf('root'), null);
  assert.equal(new BrowserProfiles({ dir: tmp() }).partitionFor('a'), 'persist:browser');
});

test('a pick that names a deleted profile never becomes Default', () => {
  const dir = tmp();
  fs.writeFileSync(
    path.join(dir, 'browser-profiles.json'),
    JSON.stringify({ version: 1, profiles: [], chats: { c: '0badc0de' }, removed: ['0badc0de'] }),
  );
  const p = new BrowserProfiles({ dir });
  assert.equal(p.partitionFor('c'), 'persist:browser-p-0badc0de');
  const storage = new BrowserStorage({ fromPartition: () => ({}), profileExists: (x: string) => p.has(profileOf(x)) });
  assert.equal(storage.partition(p.partitionFor('c')), null);
});

test('an unreadable list: nothing is created or written until Start over', () => {
  const bad = [
    'not json',
    { version: 2 },
    { version: 1, profiles: [{ id: 'x', name: 'n' }], chats: {}, removed: [] },
    { version: 1, profiles: [], chats: { c: 'x' }, removed: [] },
    { version: 1, profiles: [], chats: {}, removed: ['x'] },
  ];
  for (const content of bad) {
    const dir = tmp();
    const file = path.join(dir, 'browser-profiles.json');
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    fs.writeFileSync(file, text);
    const p = new BrowserProfiles({ dir });
    assert.throws(() => p.partitionFor('c'), { message: UNREADABLE });
    assert.throws(() => p.create('Work'), { message: UNREADABLE });
    assert.equal(fs.readFileSync(file, 'utf8'), text);
    p.reset();
    assert.equal(p.partitionFor('c'), 'persist:browser');
  }
});

test('partitions: a profile’s is set up once, a deleted one gives none, Clear browsing data covers them all', async () => {
  const sessions = new Map<string, any>();
  const cleared: string[] = [];
  const fromPartition = (name: string) =>
    sessions.get(name) ??
    (sessions.set(name, {
      name,
      clearStorageData: async () => cleared.push(name),
      clearCache: async () => {},
      clearAuthCache: async () => {},
    }),
    sessions.get(name));
  const configured: string[] = [];
  const one = partitionOf('11111111');
  const two = partitionOf('22222222');
  const storage = new BrowserStorage({
    fromPartition,
    configure: (_ses: any, partition: string) => configured.push(partition),
    profileExists: (x: string) => x !== partitionOf('0badc0de'),
    profilePartitions: () => [one, two],
  });
  assert.equal(storage.partition(one), one);
  assert.equal(storage.partition(one), one);
  assert.equal(storage.partition(partitionOf('0badc0de')), null);
  assert.equal(storage.session(one).name, one);
  assert.equal(storage.session('persist:browser').name, 'persist:browser');
  assert.equal(storage.partitionOf(sessions.get(one)), one);
  assert.equal(storage.partitionOf(storage.shared), 'persist:browser');
  assert.equal(storage.partitionOf({}), null);
  await storage.clearAll();
  assert.deepEqual(cleared.sort(), ['persist:browser', one, two]);
  assert.deepEqual(configured, [one, two]);
  storage.drop(one);
  assert.equal(storage.sessions().includes(sessions.get(one)), false);
});

test('pane views: the pane learns the page’s profile, a deleted one closes the tab, a tab of no chat takes the shown chat’s', () => {
  const { views, sender, sessions } = setup();
  const work = partitionOf('11111111');
  const asked: any[] = [];
  views.o.partition = (requested: string | undefined, chat?: string | null) => {
    asked.push([requested, chat]);
    if (requested === partitionOf('0badc0de')) return null;
    return requested ?? (chat === 'shown' ? work : 'persist:browser');
  };
  views.o.partitionOf = (ses: any) => ses.partition;
  assert.deepEqual(views.bind('gone', sender, { url: 'about:blank', partition: partitionOf('0badc0de') }), { closed: true });
  assert.throws(() => views.create({ partition: partitionOf('0badc0de') }), /deleted/);
  const bound = views.bind('a', sender, { url: 'about:blank', storageChat: 'shown' });
  assert.equal(bound.state.partition, work);
  assert.equal(views.entryOf(bound.id).chat, null);
  assert.deepEqual(asked.at(-1), [undefined, 'shown']);
  // a popup keeps its opener's session
  const popup = views.create({ session: sessions.get(work) });
  assert.equal(views.state(popup).partition, work);
  views.o.partitionOf = () => null;
  assert.equal('partition' in views.state(popup), false);
  views.adopt(new FakeWC({}));
});

test('wiring: each profile has its own logins and site permissions, and what the agent is told', async () => {
  const w = wiring();
  const { made } = w;
  // nothing made: nothing said
  assert.equal(made.agentText.footer('c'), '');
  assert.equal(made.agentText.tag(new LocalTabContents({ session: 'x' })), '');
  assert.equal(made.agentText.tag(null), '');
  assert.equal(made.pagePartition('x'), null);
  const work = made.profiles().create('Work').id;
  assert.deepEqual(w.broadcasts, ['browser:profilesChanged']);
  const inWork = { id: 'work' };
  const inChat = { id: 'chat' };
  w.sessions.set(inWork, partitionOf(work));
  w.sessions.set(inChat, 'mopilot-chat-a-12345678');
  assert.equal(made.loginsFor({ session: inWork }), made.loginStore(work));
  assert.equal(made.loginsFor({ session: inChat }), made.loginStore());
  assert.equal(made.loginsFor({ session: {} }), made.loginStore());
  made.loginStore(work).save('https://a.test', 'work@a.test', 'pw');
  assert.equal(made.loginStore().list('https://a.test').length, 0);
  assert.equal(made.loginStore(work).list('https://a.test').length, 1);
  assert.notEqual(made.permissionsFile(work), made.permissionsFile());
  assert.equal(made.pagePermissions(work), made.pagePermissions(work));
  assert.notEqual(made.pagePermissions(work), made.pagePermissions());
  const o = made.pagePermissions(work).o;
  assert.equal(o.driver({ driver: 'agent' }), 'agent');
  assert.deepEqual(o.driver({ chat: 'pane-chat' }), { chatId: 'pane-chat', tabId: '', agent: false });
  assert.equal(o.driver({ chat: 'closed' }), null);
  assert.deepEqual(o.ask({ chatId: null }), { native: { chatId: null } });
  o.ask({ chatId: 'c', origin: 'o', permissions: [] });
  assert.equal(w.asks[0][1], 'browserPermission');
  o.note('c', 'text');
  o.external('wc', 'url');
  assert.deepEqual(w.notes, [
    ['c', 'text'],
    ['wc', 'url'],
  ]);
  assert.equal(made.agentText.tag(new LocalTabContents({ session: inWork })), ' [profile: Work]');
  assert.equal(made.agentText.tag(new LocalTabContents({ session: inChat })), '');
  assert.match(made.agentText.footer('c'), /open in the profile \u201cDefault\u201d\. Only the user can change it\./);
  made.profiles().pickChat('c', work);
  assert.match(made.agentText.footer('c'), /\u201cWork\u201d/);
  assert.equal(made.partitionFor(undefined, 'c'), partitionOf(work));
  assert.equal(made.partitionFor('asked', 'c'), 'asked');
  assert.equal(made.exists(partitionOf(work)), true);
  assert.deepEqual(made.partitions(), [partitionOf(work)]);
  assert.equal(made.pagePartition(inWork), partitionOf(work));
  assert.equal(made.pagePartition({}), null);
  assert.equal(made.permissionsOf(partitionOf(work)), made.pagePermissions(work));
  assert.equal(made.permissionsOf('mopilot-chat-a-12345678'), made.pagePermissions());
  made.dropChat({ chatId: 'c' });
  assert.equal(made.profiles().pickOf('c'), null);
  // deletion: its folder goes, and at the next start Chromium's storage for it
  assert.ok(fs.existsSync(made.profiles().folder(work)));
  const kept = made.loginStore(work);
  made.profiles().forget(work);
  made.forget(work);
  assert.equal(fs.existsSync(made.profiles().folder(work)), false);
  assert.throws(() => made.profiles().folder('..'));
  assert.notEqual(kept, null);
  const left = path.join(w.sessionData, 'Partitions', `browser-p-${work}`);
  fs.mkdirSync(left, { recursive: true });
  made.sweep();
  assert.equal(fs.existsSync(left), false);
});

test('wiring: an unreadable list says nothing to the agent and never stops the app', () => {
  const w = wiring();
  fs.mkdirSync(path.join(w.userData, 'capabilities'), { recursive: true });
  fs.writeFileSync(path.join(w.userData, 'capabilities', 'browser-profiles.json'), 'nope');
  assert.equal(w.made.agentText.footer('c'), '');
  const ses = {};
  w.sessions.set(ses, partitionOf('11111111'));
  assert.equal(w.made.pagePartition(ses), null);
  w.made.sweep();
  w.made.dropChat({ chatId: 'c' });
});
