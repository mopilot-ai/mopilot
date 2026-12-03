// An agent's Chrome download written into the chat's folder (capabilities/browser/chromeDownloadSave.cjs, agentDownloads.cjs reportChromeDownload): the file under a free private name, the agent told where it landed or that Chrome's Save dialog waits, and the extension told whether the whole file is here.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fakeChrome, playExtension, until } from './support/chrome-relay-kit.ts';
import { useFakeFs } from './support/ports/fs.ts';
import { b64, tmp } from './support/chrome-download-kit.ts';

const require = createRequire(import.meta.url);
const { reportChromeDownload } = require('../electron/capabilities/browser/agentDownloads.cjs');
const { saveStep, abandonSaves, isSaveStep, downloadsDirOf } = require('../electron/capabilities/browser/chromeDownloadSave.cjs');
const { ChromeRelay } = require('../electron/capabilities/browser/chromeRelay.cjs');
const { chromeBrowserTabs } = require('../electron/capabilities/browser/chromeHost.cjs');

const relays: any[] = [];
after(() => {
  for (const r of relays) r.stop();
});

/* ---------- main: writing the file ---------- */

function host() {
  const changes: string[] = [];
  const told: any[] = [];
  const h: any = {
    chats: new Map([['c', {}]]),
    change: (_c: string, line: string) => changes.push(line),
    downloadListeners: new Set([(s: any) => told.push(s)]),
  };
  return { h, changes, told };
}

test('reportChromeDownload: a saved Chrome download lands in the chat folder under a free name and is reported where it landed', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'f.mp4'), 'older');
  const { h, changes, told } = host();
  const tab: any = { chatId: 'c', id: 't1', downloads: [] };
  const url = 'https://a.example/f.mp4';
  reportChromeDownload(h, tab, { id: 1, url, filename: '', state: 'in_progress' }, dir);
  reportChromeDownload(h, tab, { id: 1, url, filename: 'f.mp4', state: 'saving' }, dir);
  reportChromeDownload(h, tab, { id: 1, url, state: 'data', data: b64('hello '), base64: true }, dir);
  reportChromeDownload(h, tab, { id: 1, url, state: 'data', data: 'world', base64: false }, dir);
  const file = path.join(dir, 'f (1).mp4');
  assert.deepEqual(tab.downloads, [{ name: 'f (1).mp4', path: file, state: 'progressing' }]);
  assert.equal(reportChromeDownload(h, tab, { id: 1, url, state: 'saved' }, dir), true, 'the whole file is here');
  assert.equal(fs.readFileSync(file, 'utf8'), 'hello world');
  // the user's file: only they can open it, or its folder
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(dir).mode & 0o077, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'f.mp4'), 'utf8'), 'older', 'an existing file is never overwritten');
  assert.deepEqual(changes, ['download_started f.mp4 in t1', `download_completed f (1).mp4 -> ${file}`]);
  assert.equal(tab.downloads[0].state, 'completed');
  assert.deepEqual(
    told.map((s) => [s.status, s.filename]),
    [
      ['started', ''],
      ['complete', file],
    ],
  );
  // after its end, nothing more about it
  reportChromeDownload(h, tab, { id: 1, url, state: 'saved' }, dir);
  assert.equal(changes.length, 2);
  // nor of a Chrome copy that went on anyway (the extension never got the word): no second download, no waiting
  reportChromeDownload(h, tab, { id: 1, url, filename: '', state: 'in_progress' }, dir);
  reportChromeDownload(h, tab, { id: 1, url, filename: '', state: 'waiting' }, dir);
  reportChromeDownload(h, tab, { id: 1, url, filename: '/D/f.mp4', state: 'complete' }, dir);
  assert.equal(changes.length, 2);
  assert.equal(tab.downloads.length, 1);
  // a save whose start was never reported (the chat connected later) is not the chat's
  reportChromeDownload(h, tab, { id: 99, url, filename: 'x', state: 'saving' }, dir);
  assert.equal(fs.existsSync(path.join(dir, 'x')), false);
  // a nameless save takes the address's last part; a data URL's is cleaned up
  reportChromeDownload(h, tab, { id: 2, url: 'https://a.example/files/report.csv?x=1', state: 'in_progress' }, dir);
  reportChromeDownload(h, tab, { id: 2, url: 'https://a.example/files/report.csv?x=1', filename: '', state: 'saving' }, dir);
  reportChromeDownload(h, tab, { id: 2, state: 'data' }, dir);
  reportChromeDownload(h, tab, { id: 2, state: 'saved' }, dir);
  assert.equal(fs.readFileSync(path.join(dir, 'report.csv'), 'utf8'), '');
  reportChromeDownload(h, tab, { id: 3, url: '', state: 'in_progress' }, dir);
  reportChromeDownload(h, tab, { id: 3, state: 'saving' }, dir);
  reportChromeDownload(h, tab, { id: 3, state: 'saved' }, dir);
  assert.equal(fs.existsSync(path.join(dir, 'download')), true);
  // a chat deleted meanwhile is not told the end (its start is said as before), but the file is still kept
  h.chats.clear();
  reportChromeDownload(h, tab, { id: 4, url: 'https://a/4.bin', state: 'in_progress' }, dir);
  reportChromeDownload(h, tab, { id: 4, filename: '4.bin', state: 'saving' }, dir);
  reportChromeDownload(h, tab, { id: 4, state: 'saved' }, dir);
  assert.equal(changes.at(-1), 'download_started 4.bin in t1');
  assert.equal(fs.existsSync(path.join(dir, '4.bin')), true);
});

test('reportChromeDownload: a save the extension gave up deletes what was written and leaves the download to Chrome', () => {
  const dir = tmp();
  const { h, changes } = host();
  const tab: any = { chatId: 'c', id: 't1', downloads: [] };
  reportChromeDownload(h, tab, { id: 1, url: 'https://a/f.zip', state: 'in_progress' }, dir);
  reportChromeDownload(h, tab, { id: 1, filename: 'f.zip', state: 'saving' }, dir);
  reportChromeDownload(h, tab, { id: 1, state: 'data', data: b64('part'), base64: true }, dir);
  reportChromeDownload(h, tab, { id: 1, state: 'save_failed' }, dir);
  assert.deepEqual(fs.readdirSync(dir), [], 'no half file');
  assert.equal(tab.downloads[0].path, '');
  assert.equal(tab.downloads[0].state, 'progressing');
  // Chrome's own download then ends where its settings said
  reportChromeDownload(h, tab, { id: 1, url: 'https://a/f.zip', filename: '/Users/u/Downloads/f.zip', state: 'complete' }, dir);
  assert.equal(changes.at(-1), 'download_completed f.zip -> /Users/u/Downloads/f.zip');
  // a second 'saving' for one id starts over (the first file goes)
  reportChromeDownload(h, tab, { id: 2, url: 'https://a/g', state: 'in_progress' }, dir);
  reportChromeDownload(h, tab, { id: 2, filename: 'g', state: 'saving' }, dir);
  reportChromeDownload(h, tab, { id: 2, filename: 'g', state: 'saving' }, dir);
  reportChromeDownload(h, tab, { id: 2, state: 'saved' }, dir);
  assert.deepEqual(fs.readdirSync(dir), ['g']);
});

test('reportChromeDownload: a file MoPilot cannot write answers false, so Chrome download goes on and still reports its end', (t) => {
  const { h, changes } = host();
  const tab: any = { chatId: 'c', id: 't1', downloads: [] };
  const started = changes.length;
  // no downloads folder for the chat
  reportChromeDownload(h, tab, { id: 1, url: 'https://a/f.bin', state: 'in_progress' });
  reportChromeDownload(h, tab, { id: 1, filename: 'f.bin', state: 'saving' });
  reportChromeDownload(h, tab, { id: 1, state: 'data', data: 'x' });
  assert.equal(reportChromeDownload(h, tab, { id: 1, state: 'saved' }), false);
  assert.deepEqual(changes.slice(started), ['download_started f.bin in t1'], 'no outcome yet: Chrome still has it');
  assert.deepEqual(tab.downloads[0], { name: 'f.bin', path: '', state: 'progressing' });
  reportChromeDownload(h, tab, { id: 1, url: 'https://a/f.bin', filename: '/Users/u/Downloads/f.bin', state: 'complete' });
  assert.equal(changes.at(-1), 'download_completed f.bin -> /Users/u/Downloads/f.bin');
  // a folder that can't be made (a file stands in its place)
  const blocker = path.join(tmp(), 'not-a-dir');
  fs.writeFileSync(blocker, '');
  reportChromeDownload(h, tab, { id: 2, url: 'https://a/g.bin', state: 'in_progress' }, blocker);
  reportChromeDownload(h, tab, { id: 2, filename: 'g.bin', state: 'saving' }, blocker);
  assert.equal(reportChromeDownload(h, tab, { id: 2, state: 'saved' }, blocker), false);
  // a write that fails (the disk is full): what was written goes, later slices are ignored, the end answers false
  const dir = tmp();
  let full = false;
  let closeFails = false;
  let openFails = false;
  let rmFails = false;
  // one fake for the whole test (each install's restore puts back the one before it)
  useFakeFs(t, {
    writeSync: (...a: any[]) => {
      if (full) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
      return (fs.writeSync as any)(...a);
    },
    closeSync: (fd: number) => {
      fs.closeSync(fd);
      if (closeFails) throw new Error('EIO');
    },
    openSync: (...a: any[]) => {
      if (openFails) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      return (fs.openSync as any)(...a);
    },
    rmSync: (...a: any[]) => {
      if (rmFails) throw new Error('EPERM');
      return (fs.rmSync as any)(...a);
    },
  });
  reportChromeDownload(h, tab, { id: 3, url: 'https://a/h.bin', state: 'in_progress' }, dir);
  reportChromeDownload(h, tab, { id: 3, filename: 'h.bin', state: 'saving' }, dir);
  assert.equal(saveStep(tab, { id: 3, state: 'data', data: 'a' }, dir).outcome, 'written');
  full = true;
  assert.equal(saveStep(tab, { id: 3, state: 'data', data: 'b' }, dir), null);
  assert.equal(saveStep(tab, { id: 3, state: 'data', data: 'c' }, dir), null, 'a failed file takes no more slices');
  assert.equal(reportChromeDownload(h, tab, { id: 3, state: 'saved' }, dir), false);
  assert.deepEqual(fs.readdirSync(dir), []);
  // a file that can't be closed is not kept either
  full = false;
  closeFails = true;
  reportChromeDownload(h, tab, { id: 4, url: 'https://a/k.bin', state: 'in_progress' }, dir);
  reportChromeDownload(h, tab, { id: 4, filename: 'k.bin', state: 'saving' }, dir);
  assert.equal(reportChromeDownload(h, tab, { id: 4, state: 'saved' }, dir), false);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(
    changes.some((l) => l.startsWith('download_failed')),
    false,
  );
  // a file that can't be opened (after its name was held) lets the name go
  closeFails = false;
  openFails = true;
  reportChromeDownload(h, tab, { id: 6, url: 'https://a/o.bin', state: 'in_progress' }, dir);
  assert.equal(reportChromeDownload(h, tab, { id: 6, filename: 'o.bin', state: 'saving' }, dir), false);
  assert.equal(saveStep({}, { id: 1, filename: 'o.bin', state: 'saving' }, dir), null);
  openFails = false;
  // a deleted file that can't be removed is only noted
  rmFails = true;
  reportChromeDownload(h, tab, { id: 5, url: 'https://a/m.bin', state: 'in_progress' }, dir);
  reportChromeDownload(h, tab, { id: 5, filename: 'm.bin', state: 'saving' }, dir);
  assert.equal(reportChromeDownload(h, tab, { id: 5, state: 'save_failed' }, dir), false);
});

test('reportChromeDownload: a save step for a download Chrome already ended drops its file and answers false', () => {
  const dir = tmp();
  const { h } = host();
  const tab: any = { chatId: 'c', id: 't1', downloads: [] };
  reportChromeDownload(h, tab, { id: 1, url: 'https://a/f.bin', state: 'in_progress' }, dir);
  reportChromeDownload(h, tab, { id: 1, filename: 'f.bin', state: 'saving' }, dir);
  reportChromeDownload(h, tab, { id: 1, state: 'data', data: 'x' }, dir);
  // Chrome's own download was interrupted while the extension held it
  reportChromeDownload(h, tab, { id: 1, url: 'https://a/f.bin', state: 'interrupted', error: 'NETWORK_FAILED' }, dir);
  assert.equal(fs.readdirSync(dir).length, 1, 'still open');
  assert.equal(reportChromeDownload(h, tab, { id: 1, state: 'data', data: 'y' }, dir), false);
  assert.equal(reportChromeDownload(h, tab, { id: 1, state: 'saved' }, dir), false);
  assert.deepEqual(fs.readdirSync(dir), [], 'its file goes, and its name is free again');
  // a 'saving' for a download never reported opens nothing; a later 'saved' answers false
  assert.equal(reportChromeDownload(h, tab, { id: 2, filename: 'g', state: 'saving' }, dir), false);
  assert.equal(reportChromeDownload(h, tab, { id: 2, state: 'saved' }, dir), false);
  assert.deepEqual(fs.readdirSync(dir), []);
  // reports of Chrome's own download answer nothing
  assert.equal(reportChromeDownload(h, tab, { id: 3, url: 'https://a/x', state: 'in_progress' }, dir), undefined);
});

test('downloadsDirOf: the chat downloads folder the Chrome host writes into, only where MoPilot saves downloads', () => {
  const of = (chatId: string) => ({ downloads: chatId === 'none' ? null : `/d/${chatId}` });
  assert.equal(downloadsDirOf(of, true)('c'), '/d/c');
  assert.equal(downloadsDirOf(of, true)('none'), null);
  assert.equal(downloadsDirOf(() => null, true)('c'), null);
  assert.equal(downloadsDirOf(of, false), undefined);
  assert.equal(downloadsDirOf(null, true), undefined);
});

test('chromeDownloadSave: abandoning a tab drops its half-written files; steps for unknown downloads are nothing', () => {
  const dir = tmp();
  const tab = {};
  assert.equal(saveStep(tab, { id: 1, state: 'saving', filename: 'a.txt' }, dir).outcome, 'opened');
  assert.equal(saveStep(tab, { id: 1, state: 'data', data: 'x' }, dir).outcome, 'written');
  abandonSaves(tab);
  abandonSaves({});
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(saveStep(tab, { id: 1, state: 'saved' }, dir), null);
  assert.equal(saveStep(tab, { id: 5, state: 'data' }, dir), null);
  assert.equal(saveStep(tab, { id: 5, state: 'weird' }, dir), null);
  assert.equal(saveStep(tab, { id: 6, state: 'saving', filename: 'b' }, dir).outcome, 'opened');
  assert.equal(saveStep(tab, { id: 6, state: 'weird' }, dir), null);
  assert.deepEqual(['saving', 'data', 'saved', 'save_failed', 'in_progress', 'waiting', 'complete'].map(isSaveStep), [
    true,
    true,
    true,
    true,
    false,
    false,
    false,
  ]);
});

test('reportChromeDownload: Chrome Save dialog waiting for the user is said once, shown on the tab, and cleared when they answer', () => {
  const { h, changes } = host();
  const tab: any = { chatId: 'c', id: 't1', downloads: [] };
  const url = 'https://a.example/f.mp4';
  reportChromeDownload(h, tab, { id: 1, url, filename: '', state: 'in_progress' });
  reportChromeDownload(h, tab, { id: 1, url, filename: '', state: 'waiting' });
  reportChromeDownload(h, tab, { id: 1, url, filename: '', state: 'waiting' });
  assert.deepEqual(changes, [
    'download_started f.mp4 in t1',
    "download_waiting f.mp4 in t1: Chrome's Save dialog is waiting for the user to choose where to save it (their Chrome asks where to save each file); it is not saved until they answer",
  ]);
  assert.equal(tab.downloads[0].waiting, true);
  reportChromeDownload(h, tab, { id: 1, url, filename: '/D/f.mp4', state: 'in_progress' });
  assert.equal(tab.downloads[0].waiting, false);
  // a chat deleted meanwhile is not told it waits, but the tab still shows it
  h.chats.clear();
  reportChromeDownload(h, tab, { id: 2, url, state: 'in_progress' });
  reportChromeDownload(h, tab, { id: 2, url, state: 'waiting' });
  assert.equal(changes.at(-1), 'download_started f.mp4 in t1');
  assert.equal(tab.downloads[1].waiting, true);
});

/* ---------- main: the host wiring ---------- */

const images = { fromBuffer: (b: Buffer) => ({ b, isEmpty: () => false, toBitmap: () => Buffer.from([255, 255, 255, 255]) }) };

test('chromeHost: save steps for a chat tab are written into that chat folder; the tab state line says a Save dialog waits; a dropped connection drops half files', async () => {
  const dir = tmp();
  const x = playExtension(fakeChrome());
  const r = new ChromeRelay({ connectMs: 2000, commandMs: 500, openPage: x.openPage });
  relays.push(r);
  const tabs = chromeBrowserTabs({ relay: r, images, downloadsDir: (chatId: string) => path.join(dir, chatId) });
  const t1 = await tabs.create('c', { focus: true });
  const ext = x.connections[0] as any;
  const tabId = t1.wc.tabId;
  ext.event('chrome.downloads.onChanged', { tabId, id: 4, url: 'https://a.example/f.csv', filename: '', state: 'in_progress' });
  ext.event('chrome.downloads.onChanged', { tabId, id: 4, url: 'https://a.example/f.csv', filename: 'f.csv', state: 'saving' });
  ext.event('chrome.downloads.onChanged', { tabId, id: 4, state: 'data', data: b64('a,b\n'), base64: true });
  ext.event('chrome.downloads.onChanged', { tabId, id: 4, state: 'saved' });
  const file = path.join(dir, 'c', 'f.csv');
  await until(() => t1.downloads[0]?.state === 'completed');
  // the extension is told the file is here, so it drops Chrome's copy
  const verdicts = () => x.chrome.log.filter((c: any[]) => c[0] === 'chrome.downloads.saved').map((c: any[]) => c[1][0]);
  await until(() => verdicts().length === 1);
  assert.deepEqual(verdicts(), [{ id: 4, ok: true }]);
  // a save of a tab that is not the chat's: the extension hears no, and Chrome's download goes on
  ext.event('chrome.downloads.onChanged', { tabId: 99999, id: 8, state: 'saved' });
  await until(() => verdicts().length === 2);
  assert.deepEqual(verdicts()[1], { id: 8, ok: false });
  assert.equal(fs.readFileSync(file, 'utf8'), 'a,b\n');
  // a Save dialog of Chrome's waits: the tabs line says so
  ext.event('chrome.downloads.onChanged', { tabId, id: 5, url: 'https://a.example/g.zip', filename: '', state: 'in_progress' });
  ext.event('chrome.downloads.onChanged', { tabId, id: 5, url: 'https://a.example/g.zip', filename: '', state: 'waiting' });
  await until(() => t1.downloads[1]?.waiting === true);
  // beside one still coming in plainly
  ext.event('chrome.downloads.onChanged', { tabId, id: 7, url: 'https://a.example/k.pdf', filename: '', state: 'in_progress' });
  await until(() => t1.downloads.length === 3);
  assert.match(String(tabs.state('c')), /downloading in .*: g\.zip \(waiting for the user in Chrome's Save dialog\), k\.pdf/);
  // a save in flight when the connection goes: its half file goes too
  ext.event('chrome.downloads.onChanged', { tabId, id: 6, url: 'https://a.example/h.bin', filename: '', state: 'in_progress' });
  ext.event('chrome.downloads.onChanged', { tabId, id: 6, url: 'https://a.example/h.bin', filename: 'h.bin', state: 'saving' });
  await until(() => fs.existsSync(path.join(dir, 'c', 'h.bin')));
  ext.close();
  await until(() => !fs.existsSync(path.join(dir, 'c', 'h.bin')));
  tabs.dispose();
});
