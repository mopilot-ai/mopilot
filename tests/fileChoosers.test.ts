// A tab's file chooser is the agent's to answer only while it acts there, so a person's own click on an upload button opens Chrome's picker; the agent's own pick shows on its cursor (#5923).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup, tabOf, drive, flush } from './support/browser-host-kit.ts';
import { withTab } from './support/iab-backend/fixture.ts';

const require = createRequire(import.meta.url);
const { syncChoosers, agentAction, showUpload, CHOOSER_GRACE_MS } = require('../electron/capabilities/browser/fileChoosers.cjs');
const { labelFor, overlayArgs } = require('../electron/capabilities/browser/agentCursorLabels.cjs');

const INTERCEPT = 'Page.setInterceptFileChooserDialog';

/** A tab as syncChoosers sees it, recording what its debugger was sent. */
function fakeTab(o: any = {}) {
  const sent: any[] = [];
  const tab: any = {
    listening: true,
    acting: 0,
    backend: {
      destroyed: false,
      isDestroyed: () => tab.backend.destroyed,
      debugger: {
        fail: null as Error | null,
        async sendCommand(method: string, params: any) {
          if (tab.backend.debugger.fail) throw tab.backend.debugger.fail;
          sent.push([method, params.enabled]);
          return {};
        },
      },
    },
    ...o,
  };
  return { tab, sent };
}

test('interception follows who answers: on while the agent acts or just did, off otherwise, sent only when it changes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { tab, sent } = fakeTab();
  const settle = () => new Promise((r) => setImmediate(r));
  // no action: nothing to switch, Chrome's picker is the person's
  tab.intercepting = false;
  await syncChoosers(tab);
  assert.deepEqual(sent, []);
  // an action: on before its first command, counted while it runs; a failed one counts the same
  let during: any[] = [];
  const result = await agentAction(
    tab,
    async () => {
      during = [...sent];
      assert.equal(tab.acting, 1);
      return 'done';
    },
    (f: () => Promise<string>) => f(),
  );
  assert.equal(result, 'done');
  assert.deepEqual(during, [[INTERCEPT, true]]);
  await settle();
  assert.equal(tab.acting, 0);
  // a page may open its chooser a moment after the click, so it stays for the grace, then goes
  await syncChoosers(tab);
  assert.deepEqual(sent, [[INTERCEPT, true]]);
  t.mock.timers.tick(CHOOSER_GRACE_MS + 20);
  await settle();
  assert.deepEqual(sent, [
    [INTERCEPT, true],
    [INTERCEPT, false],
  ]);
  // a second action inside the first one's grace keeps it on until its own grace ends
  await agentAction(
    tab,
    async () => {},
    (f: () => Promise<void>) => f(),
  );
  await settle();
  t.mock.timers.tick(CHOOSER_GRACE_MS / 2);
  await assert.rejects(
    agentAction(
      tab,
      async () => {
        throw new Error('page gone');
      },
      (f: () => Promise<void>) => f(),
    ),
    /page gone/,
  );
  await settle();
  assert.equal(tab.acting, 0);
  t.mock.timers.tick(CHOOSER_GRACE_MS / 2 + 20);
  await settle();
  assert.equal(sent.length, 3, "still on: the second action ended inside the first one's grace");
  t.mock.timers.tick(CHOOSER_GRACE_MS);
  await settle();
  assert.deepEqual(sent.slice(2), [
    [INTERCEPT, true],
    [INTERCEPT, false],
  ]);
});

test('nothing is sent without CDP or a page; a refused switch is sent again next time', async () => {
  const { tab, sent } = fakeTab({ listening: false, acting: 1 });
  await syncChoosers(tab);
  tab.listening = true;
  tab.backend.destroyed = true;
  await syncChoosers(tab);
  assert.deepEqual(sent, []);
  tab.backend.destroyed = false;
  tab.backend.debugger.fail = new Error('Target closed');
  await syncChoosers(tab);
  assert.equal(tab.intercepting, null, 'not known');
  tab.backend.debugger.fail = null;
  await syncChoosers(tab);
  assert.deepEqual(sent, [[INTERCEPT, true]]);
});

test("IAB×Claude, Chrome×Claude: attaching leaves the person's picker alone; an action turns interception on before its first command and off after the grace", async (t) => {
  const h = setup(t);
  const tab = tabOf(h);
  const dbg = tab.wc.debugger;
  const switches = () => dbg.sent(INTERCEPT).map((c: any) => c.params.enabled);
  await drive(t, tab.attach());
  assert.deepEqual(switches(), [false], 'attached outside an action');
  let during: boolean[] = [];
  await drive(
    t,
    h.tabs.run(tab, async () => {
      during = switches();
    }),
  );
  assert.deepEqual(during, [false, true], 'on before the action sends anything');
  t.mock.timers.tick(CHOOSER_GRACE_MS - 200);
  await flush();
  assert.deepEqual(switches(), [false, true], 'through the grace');
  t.mock.timers.tick(400);
  await flush();
  assert.deepEqual(switches(), [false, true, false], "then the person's again");
  // CDP let go and taken up again inside an action: the fresh session starts intercepting with its setup
  tab.detach();
  await drive(
    t,
    h.tabs.run(tab, () => tab.attach()),
  );
  assert.deepEqual(switches(), [false, true, false, true]);
});

test("the agent's file pick shows on its cursor: the pointer at the input when it has a box, and the files' names", async (t) => {
  const h = setup(t);
  const tab = tabOf(h);
  const acts: any[] = [];
  h.tabs.o.cursor = { act: async (_tab: any, a: any) => acts.push(a) };
  const show = (ref: string | null, files: string[]) => showUpload(h.tabs, tab, ref, files);
  const boxes: Record<string, any> = {
    ref_1: { x: 40, y: 50, w: 20, h: 20 },
    ref_2: { x: 0, y: 0, w: 0, h: 0 },
  };
  h.tabs.locate = async (_tab: any, ref: string) => {
    if (!boxes[ref]) throw new Error('stale');
    return boxes[ref];
  };
  await show('ref_1', ['/u/chat/clip.mp4']);
  await show('ref_2', ['C:\\u\\a.png', '/u/b.png']);
  await show('ref_gone', ['/u/c.png']);
  await show(null, ['/u/d.png']);
  await show('ref_1', []);
  assert.deepEqual(acts, [
    { kind: 'upload', x: 40, y: 50, files: ['clip.mp4'] },
    { kind: 'upload', files: ['a.png', 'b.png'] },
    { kind: 'upload', files: ['c.png'] },
    { kind: 'upload', files: ['d.png'] },
  ]);
  h.tabs.o.cursor = null;
  await show('ref_1', ['/u/e.png']);
  assert.equal(acts.length, 4, 'no cursor, nothing shown');
});

test('the label names the file it attaches, or how many; the pointer goes to the input without a click', () => {
  assert.equal(labelFor({ kind: 'upload', files: ['clip.mp4'] }), 'Attaching “clip.mp4”');
  assert.equal(labelFor({ kind: 'upload', files: ['a.png', 'b.png', 'c.png'] }), 'Attaching 3 files');
  assert.equal(labelFor({ kind: 'upload' }), 'Attaching 0 files');
  assert.match(labelFor({ kind: 'upload', files: [`${'x'.repeat(60)}.mp4`] }), /^Attaching “x+…”$/);
  assert.deepEqual(overlayArgs({ kind: 'upload', x: 4, y: 5, files: ['a.png'] }), { label: 'Attaching “a.png”', x: 4, y: 5 });
});

test("IAB×Codex: the plugin can't keep choosers intercepted, and its upload shows on the cursor as browser_file_upload's does", async () => {
  const { call, tab, host } = await withTab();
  const cmd = (method: string, commandParams: any) => call('executeCdp', { target: { tabId: 1 }, method, commandParams });
  assert.deepEqual(await cmd(INTERCEPT, { enabled: true }), {});
  assert.equal(tab.sends.filter((s: any) => s[0] === INTERCEPT).length, 0, 'never reaches the page');
  await call('attach', { tabId: 1 });
  await cmd('DOM.setFileInputFiles', { files: ['/u/chat/clip.mp4'], objectId: 'n' });
  assert.deepEqual(host.o.cursor.acts.at(-1), [tab.id, { kind: 'upload', files: ['clip.mp4'] }]);
  assert.ok(tab.sends.some((s: any) => s[0] === 'DOM.setFileInputFiles'));
  // a malformed list shows nothing and is the page's to refuse
  const before = host.o.cursor.acts.length;
  await cmd('DOM.setFileInputFiles', { files: 'nope', objectId: 'n' });
  assert.equal(host.o.cursor.acts.length, before);
});
