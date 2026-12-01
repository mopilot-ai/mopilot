// Control-matrix cases for file uploads in the user's Chrome (group Z): a file-access refusal hands the file to the page (#5871), a failure names the extension that serves the chat, and
// a Codex thread is told how to see that an upload worked (bu3: the Codex plugin relayed the ChatGPT extension's fix).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { extensionWorld } from './support/chrome-extension-kit.ts';
import { playExtension } from './support/chrome-relay-kit.ts';
import { fileInputPage } from './support/file-input-page.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const GUARDS = ['electron/capabilities/', 'electron/chrome-extension/', 'shared/'];

const require = createRequire(import.meta.url);
const { ChromeRelay } = require('../electron/capabilities/browser/chromeRelay.cjs');
const { chromeBackendNote } = require('../electron/capabilities/browser/chromeBackend.cjs');
const { UPLOAD_HINT } = require('../electron/capabilities/browser/iabBackend/protocol.cjs');
const { inAppBrowserNote } = require('../electron/capabilities/channels/codexThreadContracts.cjs');

const stops: (() => void)[] = [];
after(() => {
  for (const s of stops) s();
});
const code = (c: string, re?: RegExp) => (e: any) => e?.code === c && (!re || re.test(e.message));
/** What chrome.debugger.sendCommand rejects with when the extension may not read local files. */
const NOT_ALLOWED = () => new Error('{"code":-32000,"message":"Not allowed"}');

test('CM-Z27: a file upload Chrome refuses for want of file access reaches the page anyway; when that fails, the error names the extension serving the chat', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-z27-'));
  stops.push(() => fs.rmSync(work, { recursive: true, force: true }));
  const clip = path.join(work, 'clip.mp4');
  fs.writeFileSync(clip, 'video-bytes');

  // MoPilot's own extension: Chrome shows it no "Allow access to file URLs", so the bytes go to the page
  const w = await extensionWorld();
  stops.push(w.stop);
  await w.channel.connect('c');
  const started = w.channel.token('c');
  const tab = await w.channel.createTab(started);
  const tok = { ...started, membership: tab.membership };
  await w.channel.attach(tok, tab.id);
  const page = fileInputPage({ multiple: false });
  Object.assign(w.chrome.cdp, page.cdp);
  w.chrome.cdp['DOM.setFileInputFiles'] = NOT_ALLOWED();
  const upload = (files = [clip]) => w.channel.cdp(tok, { tabId: tab.id }, 'DOM.setFileInputFiles', { backendNodeId: 7, files });
  assert.deepEqual(await upload(), {});
  assert.deepEqual(
    page.input.files!.map((f) => [f.name, f.type]),
    [['clip.mp4', 'video/mp4']],
  );
  assert.equal(await page.input.files![0].text(), 'video-bytes');
  assert.deepEqual(page.input.events, ['input', 'change']);
  // what the agent can fix stays its own; any other failure names the cause and never the switch Chrome doesn't show
  await assert.rejects(upload([clip, clip]), code('bad_args', /takes one file/));
  await assert.rejects(upload([path.join(work, 'gone.mp4')]), (e: any) => {
    assert.equal(e.code, 'file_access');
    assert.match(e.message, /^MoPilot couldn't hand the file to the page: .*ENOENT/);
    assert.doesNotMatch(e.message, /Allow access to file URLs|ChatGPT/);
    return true;
  });
  // any other refusal of an upload, and the same words from another command, pass through as Chrome said them
  w.chrome.cdp['DOM.setFileInputFiles'] = new Error('No node with given id found');
  await assert.rejects(upload(), code('failed', /No node with given id found$/));
  w.chrome.cdp['DOM.setFileInputFiles'] = {};
  await upload();
  w.chrome.cdp['Page.navigate'] = NOT_ALLOWED();
  await assert.rejects(w.channel.cdp(tok, { tabId: tab.id }, 'Page.navigate', { url: 'https://a.test/' }), code('failed', /Not allowed/));

  // the Playwright Extension behind MoPilot's relay: the page transfer too, and its switch when that fails
  const x = playExtension();
  const relay = new ChromeRelay({ openPage: x.openPage, connectMs: 2000, commandMs: 1000 });
  stops.push(() => relay.stop());
  const link = await relay.connect('p');
  const ptok = relay.token('p');
  const ppage = fileInputPage();
  Object.assign(x.chrome.cdp, ppage.cdp);
  x.chrome.cdp['DOM.setFileInputFiles'] = NOT_ALLOWED();
  const pupload = (files: string[]) => relay.cdp(ptok, { tabId: link.connectTab }, 'DOM.setFileInputFiles', { backendNodeId: 7, files });
  await pupload([clip]);
  assert.equal(await ppage.input.files![0].text(), 'video-bytes');
  await assert.rejects(
    pupload(['/no/such/r.txt']),
    code('file_access', /click Details under "Playwright Extension", and turn on "Allow access to file URLs"/),
  );
});

test("CM-Z28: a Codex thread on MoPilot's browsers is told how to tell an upload worked: the input's value, never the plugin element's missing files, and not the ChatGPT extension's fix", () => {
  // bu3: setFiles had attached the file, but evaluate()'s read-only element has no `files`, so the model read [] and
  // relayed the plugin's troubleshooting for the ChatGPT extension
  assert.match(UPLOAD_HINT, /`el\.files` reads empty/);
  assert.match(UPLOAD_HINT, /check the input's `value` \(it reads C:\\fakepath\\<file name>/);
  assert.match(UPLOAD_HINT, /troubleshooting about the ChatGPT browser extension does not apply/);
  // a page that read the files and cleared the input is not a failed upload: retrying would attach the file twice (#5926)
  assert.match(UPLOAD_HINT, /clear the input \(an empty `value` after that is not a failure\)/);
  assert.match(UPLOAD_HINT, /before uploading again, or the page gets the file twice/);
  // the user's Chrome through MoPilot's extension, and the in-app browser served to the plugin, say it
  assert.ok(chromeBackendNote('th-1').endsWith(UPLOAD_HINT));
  for (const chrome of [true, false]) assert.ok(inAppBrowserNote('sage', chrome, true).value.endsWith(UPLOAD_HINT));
  // once, when the thread has both MoPilot's Chrome backend and the in-app one
  const both = inAppBrowserNote('sage', true, true, null, chromeBackendNote('th-1')).value;
  assert.equal(both.split(UPLOAD_HINT).length, 2);
  // where the plugin has no MoPilot browser (browser_* only, or the vendor's own Chrome) it isn't said
  for (const chrome of [true, false])
    assert.doesNotMatch(inAppBrowserNote('sage', chrome, false).value, /File uploads with the Browser plugin/);
});
