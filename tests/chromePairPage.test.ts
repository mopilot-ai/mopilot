// The page MoPilot opens in the user's Chrome to pair its extension (#6672): for the native host, and again with a code when nothing came of that, as where a company's policy keeps Chrome from any host.
import { after, mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { emptyChromeFolder, memoryPairing } from './support/chrome-extension-kit.ts';

const require = createRequire(import.meta.url);
const { PairPage, SILENT_MS } = require('../electron/capabilities/browser/chromePairPage.cjs');
const { ChromeExtensionChannel } = require('../electron/capabilities/browser/chromeExtension.cjs');
const { setupChromeRelay } = require('../electron/app/chromeRelay.cjs');

const stops: (() => void)[] = [];
after(() => stops.forEach((s) => s()));

const PAIRING = { port: 50001, paired: false };

/** The page, on a clock the test moves; `opened`: what stands after its address's `#pair=`. */
function pairPage(t: TestContext, o: object = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const opened: string[] = [];
  let n = 0;
  const onSilent = mock.fn();
  const page = new PairPage({
    openPage: async (url: string) => void opened.push(url.split('#pair=')[1]),
    offer: (user: boolean) => `${user ? 'user' : 'step'}${++n}`,
    hostRoute: () => true,
    onSilent,
    ...o,
  });
  return { page, opened, onSilent };
}
const withCode = (token: string) => encodeURIComponent(`mopilot-claim:1:50001:${token}`);

test('nothing came of a page for the host: it opens again with a code while somebody waits, and later pages have one at once', async (t) => {
  const { page, opened, onSilent } = pairPage(t);
  let waits = true;
  assert.equal(await page.open(PAIRING, { user: false, wanted: () => waits }), 'opened');
  t.mock.timers.tick(SILENT_MS - 1);
  assert.deepEqual([page.host, opened], [true, ['host']]);
  t.mock.timers.tick(1);
  assert.deepEqual([page.host, opened, onSilent.mock.callCount()], [false, ['host', withCode('step2')], 1]);
  // the user goes on there: no third page comes by itself, and the next one has its code too
  t.mock.timers.tick(SILENT_MS * 2);
  assert.equal(opened.length, 2);
  assert.equal(await page.open(PAIRING, { user: true }), 'offered');
  assert.equal(opened[2], withCode('user3'));

  // the host asked after all, or the extension connected: the host is the way again
  page.heard();
  assert.equal(await page.open({ ...PAIRING, paired: true }, { user: false, wanted: () => waits }), 'opened');
  assert.equal(opened[3], 'host&wake=1');
  waits = false;
  t.mock.timers.tick(SILENT_MS);
  assert.deepEqual([page.host, opened.length], [false, 4], 'the step is over: no page comes for it, the next one knows');
});

test('the host asks in time: no second page, however long the user takes to answer', async (t) => {
  const { page, opened, onSilent } = pairPage(t);
  await page.open(PAIRING, { user: true });
  t.mock.timers.tick(SILENT_MS - 1);
  page.heard();
  t.mock.timers.tick(SILENT_MS * 10);
  assert.deepEqual([page.host, opened, onSilent.mock.callCount()], [true, ['host'], 0]);
});

test('the extension connects before Chrome has said that it took the page: that is an answer too', async (t) => {
  let took: () => void = () => undefined;
  const { page, onSilent } = pairPage(t, { openPage: () => new Promise<void>((r) => (took = r)) });
  const opening = page.open(PAIRING, { user: false });
  page.heard();
  took();
  assert.equal(await opening, 'opened');
  t.mock.timers.tick(SILENT_MS);
  assert.deepEqual([page.host, onSilent.mock.callCount()], [true, 0]);
});

test('Connect pressed again starts the wait anew; a page that can’t be opened starts none, and one with a code that can’t is noted', async (t) => {
  let fails = false;
  const opened: string[] = [];
  const { page } = pairPage(t, {
    openPage: async (url: string) => {
      if (fails) throw new Error('no Chrome');
      opened.push(url);
    },
    onSilent: undefined,
  });
  await page.open(PAIRING, { user: true });
  t.mock.timers.tick(SILENT_MS - 1);
  await page.open(PAIRING, { user: true });
  t.mock.timers.tick(SILENT_MS - 1);
  assert.deepEqual([page.host, opened.length], [true, 2]);
  fails = true;
  const noted = t.mock.method(console, 'debug', () => undefined);
  t.mock.timers.tick(1);
  await new Promise((r) => setImmediate(r));
  assert.match(String(noted.mock.calls[0]?.arguments.join(' ')), /open MoPilot's Chrome extension page with a code.*no Chrome/);
  page.heard();
  await assert.rejects(page.open(PAIRING, { user: true }), /no Chrome/);
  t.mock.timers.tick(SILENT_MS);
  assert.equal(page.host, true, 'no page was opened, so nothing says that the host is silent');
});

test('where no host is installed the page has the code from the start', async (t) => {
  const { page, opened } = pairPage(t, { hostRoute: undefined, pageId: () => 'a'.repeat(32) });
  assert.equal(await page.open(PAIRING, { user: false }), 'offered');
  assert.deepEqual([page.host, opened], [false, [withCode('step1')]]);
});

test('an agent whose user didn’t press Connect on that second page is told of it, and Settings says the same', async () => {
  const opened: string[] = [];
  const channel = new ChromeExtensionChannel({
    pairing: memoryPairing(),
    openPage: async (url: string) => opened.push(url),
    hostRoute: () => true,
    port: 0,
    silentMs: 5,
    connectMs: 60,
  });
  stops.push(() => channel.stop());
  assert.equal(channel.status().host, true);
  await assert.rejects(channel.connect('c'), /only have to press Connect there, in Chrome/);
  assert.equal(opened.length, 2);
  assert.equal(channel.status().host, false);
  // a host MoPilot trusts asks: from now on the question comes in MoPilot
  channel.hostClaim({ auto: true });
  assert.equal(channel.status().host, true);
});

test('the app reads the status again once the host stays silent', (t) => {
  emptyChromeFolder(t);
  const onStatus = mock.fn();
  const setup = setupChromeRelay({
    registry: { register: () => () => undefined },
    grants: {},
    token: () => null,
    profileDir: () => '',
    images: {},
    isFlagEnabled: () => false,
    kind: 'extension',
    open: async () => undefined,
    onStatus,
    pairing: memoryPairing({ secret: 'D'.repeat(43), port: 0, paired: false }),
  });
  stops.push(() => setup.stop());
  setup.relay.emit('silent');
  assert.equal(onStatus.mock.callCount(), 1);
});
