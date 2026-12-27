// mopilot://settings/connections… links (shared/connectionLink.mjs): what each link asks for, that a repeated, unknown or bad parameter makes the whole link invalid, that main brings the window forward on it without Quick Actions and never lets it open a chat, and what the window accepts from main.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { LINK_FOLDER_MAX, linkCode, parseConnectionLink, TYPED_DESTINATION } from '../shared/connectionLink.mjs';
import { APP_SCHEME } from '../shared/deepLink.mjs';
// @ts-ignore: plain ESM without declarations
import { ALPHABET } from '../shared/host/codePair.mjs';
import { asConnectionLink, offerConnectionLink, pendingConnectionLink, takeConnectionLink } from '../src/lib/connectionLink.ts';

const require = createRequire(import.meta.url);
const { createConnectionLinkOpener } = require('../electron/platform/connectionLinks.cjs');
const { register } = require('../electron/platform/quickActionsWiring.cjs');
const { inbox } = require('../electron/platform/openLinks.cjs');

const at = (path: string) => parseConnectionLink(`${APP_SCHEME}://settings/${path}`);
const bad = { kind: 'invalid' };

test('a link to a tab, by our names or the reference’s', () => {
  for (const [path, tab] of [
    ['connections', 'this-mac'],
    ['connections/', 'this-mac'],
    ['connections/this-mac', 'this-mac'],
    ['connections/computer', 'this-mac'],
    ['connections/other', 'other'],
    ['connections/devices', 'other'],
    ['connections/ssh', 'other'],
  ])
    assert.deepEqual(at(path), { kind: 'tab', tab }, path);
  for (const path of ['connections/nope', 'connections/constructor', 'connections/ssh?alias=x', 'connections/ssh/add/more'])
    assert.deepEqual(at(path), bad, path);
});

test('what is no connections link is left to the other openers', () => {
  for (const url of [
    'not a url',
    `${APP_SCHEME}://chat/new?q=hi`,
    `${APP_SCHEME}://settings`,
    `${APP_SCHEME}://settings/general`,
    'https://settings/connections',
  ])
    assert.equal(parseConnectionLink(url), null, url);
  for (const url of [
    `${APP_SCHEME}://u@settings/connections`,
    `${APP_SCHEME}://settings:1/connections`,
    `${APP_SCHEME}://settings/connections#x`,
  ])
    assert.deepEqual(parseConnectionLink(url), bad, url);
});

test('Add a machine by ssh alias or host, with a folder to open after', () => {
  assert.deepEqual(at('connections/ssh/add'), { kind: 'ssh', destination: '', folder: '', activate: true });
  assert.deepEqual(at('connections/ssh/add?alias=lab-1.x'), { kind: 'ssh', destination: 'lab-1.x', folder: '', activate: true });
  assert.deepEqual(at('connections/ssh/add?host=me%40box.test%3A2222&projectPath=%2Fsrv%2Fapp&activate=false'), {
    kind: 'ssh',
    destination: 'me@box.test:2222',
    folder: '/srv/app',
    activate: false,
  });
  assert.deepEqual(at('connections/ssh/add?host=ssh%3A%2F%2Fme%40box.test%3A22'), {
    kind: 'ssh',
    destination: 'me@box.test',
    folder: '',
    activate: true,
  });
});

test('a repeated, unknown or bad parameter makes the whole link invalid', () => {
  for (const query of [
    'alias=a&alias=b',
    'alias=a&host=b',
    'alias=a&identity=%2Ftmp%2Fk',
    'alias=',
    'alias=-oProxyCommand%3Dx',
    'alias=me%40box',
    'alias=a%20b',
    'host=',
    'host=-p',
    'host=a%20b',
    'host=local%3A2222',
    'host=%5Bfe80%3A%3A1%5D%3A2222',
    'host=box%3A99999',
    'projectPath=%2Fsrv',
    'alias=a&projectPath=relative',
    'alias=a&projectPath=%2Fa%0Ab',
    'alias=a&projectPath=%2Fa%E2%80%AEb',
    'alias=a&projectPath=%2Fa%E2%80%8Bb',
    `alias=a&projectPath=%2F${'x'.repeat(LINK_FOLDER_MAX)}`,
    'alias=a&activate=yes',
  ])
    assert.deepEqual(at(`connections/ssh/add?${query}`), bad, query);
});

test('a pairing code is read however it is written, and only a whole code', () => {
  assert.deepEqual(at('connections/remoteControl/add?pairingCode=abcd-efgh&projectPath=%2Fw'), {
    kind: 'code',
    code: 'ABCDEFGH',
    folder: '/w',
    activate: true,
  });
  for (const query of [
    '',
    'pairingCode=ABCD',
    'pairingCode=ABCDEFG0',
    'pairingCode=ABCDEFGH&pairingCode=ABCDEFGH',
    'pairingCode=ABCDEFGH&x=1',
    'pairingCode=ABCDEFGH&activate=1',
  ])
    assert.deepEqual(at(`connections/remoteControl/add?${query}`), bad, query);
  assert.equal(linkCode(7), '');
  assert.equal(linkCode(ALPHABET.slice(0, 8)), ALPHABET.slice(0, 8));
  // the window's copy of the alphabet is the pairing protocol's
  for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') assert.equal(linkCode(c.repeat(8)) !== '', ALPHABET.includes(c), c);
  assert.ok(TYPED_DESTINATION.test('me@box:22'));
});

const fakeWindow = (log: unknown[][]) => ({
  webContents: { send: (...a: unknown[]) => log.push(a) },
  isMinimized: () => false,
  restore: () => log.push(['restore']),
  show: () => log.push(['show']),
  focus: () => log.push(['focus']),
});

test('main brings the window forward on a connections link and leaves any other', async () => {
  const log: unknown[][] = [];
  const open = createConnectionLinkOpener({ readyMainWindow: async () => fakeWindow(log) });
  assert.equal(await open(`${APP_SCHEME}://chat/new?q=hi`), false);
  assert.deepEqual(log, []);
  assert.equal(await open(`${APP_SCHEME}://settings/connections/ssh`), true);
  assert.deepEqual(log, [['app:command', 'connections-link', { kind: 'tab', tab: 'other' }], ['show'], ['focus']]);
});

test('with the Quick Actions off, a connections link that came before the app was ready still arrives, and a chat link does not', async () => {
  const log: unknown[][] = [];
  inbox.push(`${APP_SCHEME}://settings/connections/ssh/add?alias=lab`);
  inbox.push(`${APP_SCHEME}://chat/new?q=hi`);
  register(
    {},
    { app: { isPackaged: false, getPath: () => '/' }, readyMainWindow: async () => fakeWindow(log), handle: () => undefined },
    { actions: { status: () => ({ state: 'off' }), install: () => undefined, uninstall: () => undefined } },
  );
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(
    log.filter((e) => e[0] === 'app:command'),
    [['app:command', 'connections-link', { kind: 'ssh', destination: 'lab', folder: '', activate: true }]],
  );
});

test('the window takes only well-formed links, the latest one', () => {
  const ssh = { kind: 'ssh', destination: 'lab', folder: '', activate: true };
  const code = { kind: 'code', code: 'ABCDEFGH', folder: '/w', activate: false };
  assert.deepEqual(asConnectionLink(ssh), ssh);
  assert.deepEqual(asConnectionLink(code), code);
  assert.deepEqual(asConnectionLink({ kind: 'invalid', x: 1 }), bad);
  for (const arg of [
    null,
    'x',
    { kind: 'tab', tab: 'x' },
    { kind: 'ssh', destination: 'lab', folder: 1, activate: true },
    { kind: 'ssh', destination: 'lab', folder: '', activate: 'true' },
    { kind: 'ssh', destination: 7, folder: '', activate: true },
    { kind: 'code', code: 'x', folder: '', activate: true },
    { kind: 'other', folder: '', activate: true },
  ])
    assert.equal(asConnectionLink(arg), null, JSON.stringify(arg));
  assert.equal(asConnectionLink({ kind: 'tab', tab: 'ssh' }), null, 'main names no such tab');
  for (const tab of ['this-mac', 'other']) assert.deepEqual(asConnectionLink({ kind: 'tab', tab }), { kind: 'tab', tab });
  offerConnectionLink(ssh);
  offerConnectionLink(code);
  offerConnectionLink('junk');
  assert.deepEqual(pendingConnectionLink(), code);
  takeConnectionLink();
});
