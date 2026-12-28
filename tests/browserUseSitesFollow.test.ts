// The Sites table of Settings > Browser (src/components/pages/settings/BrowserUse.tsx) follows what the extension's own settings page changes while it is open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, f, flush, mount, reset, view, window } from './support/browser-use-settings-kit.ts';

test("one browser's table that can't be read stays said while the other one is changed, until it is read", async () => {
  reset(view({ sites: [] }));
  f.grants = [{ origin: 'https://a.test', level: 'read' }];
  f.chromeGrants = [{ origin: 'https://b.test', level: 'write' }];
  const whole = f.table;
  let damaged = true;
  f.table = (browser: string) => (browser === 'chrome' && damaged ? Promise.reject(new Error('a damaged file')) : whole(browser));
  const m = await mount();
  const said = () => m.q('[role="alert"]')?.textContent ?? null;
  try {
    assert.equal(said(), "Couldn't load MoPilot site permissions: a damaged file Retry");
    await m.click(m.q('[aria-label="Remove https://a.test"]'));
    assert.equal(said(), "Couldn't load MoPilot site permissions: a damaged file Retry");
    assert.doesNotMatch(m.host.textContent!, /No saved sites yet/);
    await m.click(m.button('Retry'));
    assert.equal(said(), "Couldn't load MoPilot site permissions: a damaged file Retry");
    damaged = false;
    await m.click(m.button('Retry'));
    assert.equal(said(), null);
    assert.deepEqual(
      m.sites().map((row) => row[0]),
      ['https://b.test'],
    );
  } finally {
    f.table = whole;
    await m.close();
  }
});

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

test("a successful site edit takes precedence over a late first list of that browser, never over the other one's", async () => {
  for (const failed of [false, true]) {
    reset();
    let resolve!: (value: any) => void;
    let reject!: (reason: any) => void;
    let chrome!: (value: any) => void;
    f.native.browser.sites = (browser: string) =>
      new Promise((ok, fail) => {
        if (browser === 'chrome') chrome = ok;
        else {
          resolve = ok;
          reject = fail;
        }
      });
    const m = await mount();
    try {
      await m.pick(m.q('.sites-add select'), 'iab:read');
      await act(() => {
        const input = m.q('input[aria-label="Site to add"]');
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, 'new.test');
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
      });
      await act(async () => m.q('.sites-add').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
      await flush();
      assert.ok(m.sites().some((row) => row[0] === 'https://new.test'));
      await act(async () => {
        if (failed) reject(new Error('outdated read failed'));
        else resolve([{ origin: 'https://stale.test', level: 'read' }]);
        chrome([{ origin: 'https://chrome.test', level: 'read' }]);
      });
      await flush();
      const shown = m.sites().map((row) => row[0]);
      assert.ok(shown.includes('https://new.test') && shown.includes('https://chrome.test'));
      assert.ok(!shown.includes('https://stale.test'));
      assert.equal(m.q('[role="alert"]'), null);
    } finally {
      await m.close();
    }
  }
});
