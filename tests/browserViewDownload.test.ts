// A pane view's address that turns into a download (electron/capabilities/browser/views.cjs nav): no failed load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup } from './support/browser-view-fixture.ts';

const require = createRequire(import.meta.url);
const { noteDownload } = require('../electron/capabilities/browser/downloadNavigations.cjs');

test('nav: an address that downloads is no failed load, though loadURL rejects before the download is said', async () => {
  const { views, sender } = setup();
  const e = views.create({ url: 'about:blank' });
  const url = 'https://a.test/file.bin';
  e.wc.loadURL = () => Promise.reject(new Error(`ERR_FAILED (-2) loading '${url}'`));
  const loading = views.nav(e.id, sender, 'load', url);
  setImmediate(() => noteDownload(e.wc, [url]));
  assert.equal(await loading, undefined);
});

test('nav: a load that fails with no download still fails', async () => {
  const { views, sender } = setup();
  const e = views.create({ url: 'about:blank' });
  e.wc.loadURL = () => Promise.reject(new Error('ERR_CONNECTION_REFUSED (-102)'));
  await assert.rejects(views.nav(e.id, sender, 'load', 'https://a.test/'), /REFUSED/);
});
