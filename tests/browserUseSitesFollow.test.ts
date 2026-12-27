// The Sites table of Settings > Browser (src/components/pages/settings/BrowserUse.tsx) follows what the extension's own settings page changes while it is open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, f, flush, mount, reset, view } from './support/browser-use-settings-kit.ts';

test("a site revoked on the extension's settings page leaves the open table; the built-in browser's own are not read again", async () => {
  reset(view({ sites: [] }));
  f.grants = [];
  f.chromeGrants = [{ origin: 'https://a.test', level: 'write' }];
  const m = await mount();
  const reads = () => f.calls.filter((c: any) => c[0] === 'sites').map((c: any) => c[1]);
  try {
    assert.deepEqual(
      m.sites().map((row) => row[0]),
      ['https://a.test'],
    );
    assert.deepEqual(reads(), ['iab', 'chrome']);
    f.chromeGrants = [];
    await act(async () => f.told());
    await flush();
    assert.deepEqual(m.sites(), []);
    assert.deepEqual(reads(), ['iab', 'chrome', 'chrome']);
  } finally {
    await m.close();
  }
  assert.equal(f.told, null, 'the page closed: it no longer listens');
});
