// The looks of a browser_computer wait (electron/capabilities/browser/pageWait.cjs) over a scripted tab: a look that fails because the page is
// changing is tried again, one that is refused ends the wait, a look stuck behind a long action does not outlast the limit, and the text is
// searched in nested frames only as deep as it should be.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createPageWait, conditionOf, limitOf, pageHasText } = require('../electron/capabilities/browser/pageWait.cjs');
const { ToolError } = require('../electron/capabilities/contract/registry.cjs');
const { guarded } = require('../electron/capabilities/contract/actionGuard.cjs');

/** A tab whose agent answers hasText from `answers` (one per call, the last repeated), and a host that runs what it is given at once. */
function scripted(answers: any[], o: { run?: (tab: any, fn: () => any) => any } = {}) {
  const calls: any[] = [];
  const tab: any = {
    id: 't1',
    url: 'https://a.test/',
    chatId: 'c',
    frames: new Map([
      ['F1', { sessionId: 'F1', parent: '', ownerRef: 'ref_1' }],
      ['F2', { sessionId: 'F2', parent: 'F1', ownerRef: 'ref_2' }],
    ]),
    ownerRef: async (f: any) => f.ownerRef,
    agent: async (op: string, args: any, session: string) => {
      calls.push([op, args.text, session]);
      const a = answers[Math.min(calls.length - 1, answers.length - 1)];
      if (a instanceof Error) throw a;
      return typeof a === 'function' ? a(session) : a;
    },
  };
  const tabs: any = { run: o.run ?? ((_t: any, fn: () => any) => fn()), ready: async () => undefined, ...tab };
  const wait = createPageWait({ tabs, pageGate: async () => undefined, checkPage: () => 'ok', status: () => 'S.' });
  return { tab, tabs, calls, wait: (args: any, ctx: any = { chatId: 'c' }) => wait(tab, args, ctx) };
}

test('a look that fails because the page is changing is tried again; a refusal ends the wait; neither counts as the text being gone', async () => {
  const w = scripted([
    new ToolError('The page changed while reading it. Try again.', 'page_changed'),
    new Error('Boom'),
    { found: false, frames: [] },
  ]);
  assert.match(await w.wait({ until_text_gone: 'Spinner', duration: 1 }), /^Met: "Spinner" went away after 0\.[3-6] s\. S\.$/);
  assert.equal(w.calls.length, 3);
  const failed = scripted([new ToolError('The page script failed: x', 'failed'), { found: true, frames: [] }]);
  assert.match(await failed.wait({ until_text: 'Ready', duration: 1 }), /^Met: "Ready" appeared after 0\.2 s\. S\.$/);
  const refused = scripted([new ToolError('ref is stale', 'stale_ref')]);
  await assert.rejects(refused.wait({ until_text: 'x', duration: 1 }), { code: 'stale_ref' });
});

test('a look queued behind a long action does not outlast the limit, and does nothing when it finally runs', async () => {
  let release: (v?: unknown) => void = () => {};
  let stuck = 0;
  const hold = new Promise((resolve) => (release = resolve));
  const w = scripted([{ found: false, frames: [] }], {
    // the first look runs at once; the next waits for the action in front of it
    run: (_t, fn) => (stuck++ === 0 ? fn() : hold.then(fn)),
  });
  assert.match(await w.wait({ until_text: 'x', duration: 0.3 }), /^Not met in 0\.3 s: "x" did not appear\. S\.$/);
  release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(w.calls.length, 1, 'the late look read nothing');
  // a late look that fails is noted, and nobody is left waiting on it
  let fail: (e?: unknown) => void = () => {};
  const failing = new Promise((_resolve, reject) => (fail = reject));
  stuck = 0;
  const f = scripted([{ found: false, frames: [] }], { run: (_t, fn) => (stuck++ === 0 ? fn() : failing) });
  assert.match(await f.wait({ until_text: 'x', duration: 0.3 }), /^Not met in 0\.3 s: /);
  fail(new Error('gone'));
  await new Promise((resolve) => setTimeout(resolve, 20));
});

test('the text is searched in nested frames to a limit, and a frame that is gone is skipped', async () => {
  const deep = (session: string) => ({ found: false, frames: [session === '' ? 'ref_1' : session === 'F1' ? 'ref_2' : 'ref_gone'] });
  const w = scripted([deep]);
  assert.equal(await pageHasText(w.tabs, w.tab, 'x'), false);
  assert.deepEqual(
    w.calls.map((c) => c[2]),
    ['', 'F1', 'F2'],
  );
  // an owner no frame has is skipped, and the search ends
  const gone = scripted([{ found: false, frames: ['ref_none'] }]);
  assert.equal(await pageHasText(gone.tabs, gone.tab, 'x'), false);
  // a page of frames inside frames inside frames stops at the depth limit
  const loop = scripted([{ found: false, frames: ['ref_1'] }]);
  loop.tab.frames = new Map([
    ['F1', { sessionId: 'F1', parent: '', ownerRef: 'ref_1' }],
    ['F1b', { sessionId: 'F1', parent: 'F1', ownerRef: 'ref_1' }],
  ]);
  assert.equal(await pageHasText(loop.tabs, loop.tab, 'x'), false);
  assert.equal(loop.calls.length, 9, 'the page, then eight frames deep');
});

test('what a wait names: no condition is a plain wait, the limit is 10 s by default and at most 30', () => {
  assert.equal(conditionOf({ duration: 3 }), null);
  assert.deepEqual(conditionOf({ until_url: '/a', until_text: null }), { kind: 'until_url', value: '/a' });
  assert.deepEqual(
    [limitOf({}), limitOf({ duration: 4 }), limitOf({ duration: 99 }), limitOf({ duration: -2 }), limitOf({ duration: 'x' })],
    [10, 4, 30, 0, 0],
  );
});

test('a turn that ended while a wait polled ends it, and a plain wait without a duration is one second', async () => {
  let epoch = 0;
  const w = scripted([{ found: false, frames: [] }]);
  const waiting = guarded({ epoch: () => epoch }, () => w.wait({ until_text: 'x', duration: 5 }));
  setTimeout(() => epoch++, 50);
  await assert.rejects(waiting, { code: 'stopped', message: /Stopped by the user/ });
  // a plain wait asks nothing of the page; a call already stopped does not sleep
  const stopped = new AbortController();
  stopped.abort();
  assert.equal(await w.wait({}, { chatId: 'c', signal: stopped.signal }), 'Waited 1 second. S.');
  assert.equal(await w.wait({ duration: 99 }, { chatId: 'c', signal: stopped.signal }), 'Waited 30 seconds. S.');
});

test('text that shows in the last interval before the limit is found by the look after the last sleep', async () => {
  const t0 = Date.now();
  const w = scripted([() => ({ found: Date.now() - t0 >= 250, frames: [] })]);
  assert.match(await w.wait({ until_text: 'x', duration: 0.3 }), /^Met: "x" appeared after /);
});
