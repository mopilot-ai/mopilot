// tabEntries.cjs and browserDispatch.cjs: whose doing an error or a request is, noted as it comes in, and the commands by which an agent acts on a page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Session, console as toInspector } from 'node:inspector';
import { createRequire } from 'node:module';
import { drive, setup, tabOf } from './support/browser-host-kit.ts';

const require = createRequire(import.meta.url);
const { noteLine, requestEntry } = require('../electron/capabilities/browser/tabEntries.cjs');
const { BUFFER_MAX } = require('../electron/capabilities/browser/hostUtil.cjs');
const { sendTabCommand, noteOp } = require('../electron/capabilities/browser/browserDispatch.cjs');
const { acted, called, callFailed, doing, problemLines } = require('../electron/capabilities/browser/pageProblems.cjs');

const fresh = (): any => ({
  chatId: 'entries',
  url: 'https://a.example/x',
  openedAt: 0,
  heard: { from: 0, lines: new Set() },
  console: [],
  network: new Map(),
  netOrder: [],
});
const thrown = (timestamp?: number) => ({ timestamp, exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: boom' } } });
/** The tab hears of an error, and what it keeps of it. */
const error = (tab: any, timestamp?: number) => {
  noteLine(tab, 'Runtime.exceptionThrown', thrown(timestamp));
  return tab.console.at(-1);
};
const T0 = 1_000_000;
/** Sets the clock to so many milliseconds after T0. */
const clock = (t: any) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  return (ms: number) => t.mock.timers.setTime(T0 + ms);
};
/** Sends the tab's page a command; `heard` runs as the page hears of it. */
const send = async (tab: any, method: string, params: any = {}, heard = () => {}) => {
  const backend = { isDestroyed: () => false, debugger: { sendCommand: async () => (heard(), {}) } };
  Object.assign(tab, { id: 'tab_1', host: { o: {} }, attach: async () => {}, check: () => {}, backend });
  await sendTabCommand(tab, method, params, '', null);
};

test('an error is noted with its page and whose doing it is', (t) => {
  t.after(called('entries'));
  const tab = fresh();
  assert.deepEqual([error(tab).by, error(tab).page], ['page', 'https://a.example/x']);
  acted(tab);
  assert.equal(error(tab).by, 'action');
  assert.equal(error(tab, Date.now()).by, 'action');
  tab.takenOver = true;
  assert.equal(error(tab).by, 'user');
});

test('what Chrome tells of again is taken once, whatever it is, also what the buffer has let go; another line, or one with no time, is news', () => {
  const tab = fresh();
  const logs = (text: string, timestamp?: number) =>
    noteLine(tab, 'Runtime.consoleAPICalled', { type: 'log', args: [{ value: text }], timestamp });
  const has = () => tab.console.map((e: any) => e.text);
  /** All that Chrome kept of the page, more than the buffer holds; the clock was set back on the way. */
  const tell = () => {
    error(tab, 9000);
    noteLine(tab, 'Log.entryAdded', { entry: { level: 'error', text: 'refused', timestamp: 9001 } });
    for (let i = 1; i < BUFFER_MAX; i++) logs(`m${i}`, i);
  };
  tell();
  const had = has();
  assert.deepEqual([had.length, had[0], had.at(-1)], [BUFFER_MAX, 'refused', `m${BUFFER_MAX - 1}`]);
  tell();
  assert.deepEqual(has(), had);
  for (let i = 0; i < 2; i++) {
    logs('later', 9002);
    logs('the same time', 9002);
    logs('no time');
  }
  assert.deepEqual(has().slice(-5), [`m${BUFFER_MAX - 1}`, 'later', 'the same time', 'no time', 'no time']);
  // 5000 lines are known, and no more
  for (let i = 0; i <= 5000; i++) logs('x', 10_000 + i);
  logs('y', 10_001);
  assert.equal(has().at(-1), 'x');
  logs('y', 10_000);
  assert.equal(has().at(-1), 'y');
});

test('V8 itself tells a debugger that comes later of what it kept, before it answers and each line with the time it had: only what nobody heard is new', async () => {
  const tab = fresh();
  const heard: string[] = [];
  /** Attaches a debugger as a turn does; what it returns lets go. */
  const attach = async () => {
    const session = new Session();
    session.connect();
    session.on('Runtime.consoleAPICalled', ({ params }) => {
      heard.push(String(params.args[0]?.value));
      noteLine(tab, 'Runtime.consoleAPICalled', params);
    });
    tab.heard.from = Date.now();
    await new Promise((answered) => session.post('Runtime.enable', answered));
    return () => session.disconnect();
  };
  /** Of the lines this test logged. */
  const ours = (texts: string[]) => texts.filter((text) => text.startsWith('kept '));
  const first = await attach();
  toInspector.log('kept 1');
  first();
  toInspector.log('kept 2');
  // so that the next turn begins later than the line
  await new Promise((later) => setTimeout(later, 5));
  (await attach())();
  assert.deepEqual(ours(heard), ['kept 1', 'kept 1', 'kept 2']);
  const lines = tab.console.filter((e: any) => ours([e.text]).length);
  assert.deepEqual(ours(lines.map((e: any) => e.text)), ['kept 1', 'kept 2']);
  assert.ok(lines[1].at < tab.heard.from, 'at the time it was logged');
});

test('an error thrown while nobody listened goes with the action that was at work then; with none, it is nobody’s we know', (t) => {
  const at = clock(t);
  const tab = fresh();
  const answered = called('entries');
  acted(tab);
  at(100);
  answered();
  // the turn ended; the next one attaches the debugger a minute later
  at(60_000);
  tab.heard.from = T0 + 60_000;
  const by = (ms: number) => {
    const e = error(tab, T0 + ms);
    return [e.by, e.at - T0];
  };
  assert.deepEqual(by(1500), ['action', 1500], 'a moment after the answer');
  assert.deepEqual(by(-1), ['before', -1]);
  assert.deepEqual(by(30_000), ['before', 30_000]);
  assert.deepEqual(by(60_000), ['page', 60_000], 'the debugger was there');
  tab.userTook = true;
  assert.deepEqual(by(31_000), ['user', 31_000]);
  noteLine(tab, 'Log.entryAdded', { entry: { text: 'old', timestamp: T0 + 5 } });
  assert.equal(tab.console.at(-1).at, T0 + 5);
});

test('an action that fails as one of an earlier turn did, or as the user’s own try between the turns, is told; those two are not told again', (t) => {
  const at = clock(t);
  const tab = fresh();
  const boom = (ms: number) => error(tab, T0 + ms);
  const read = (ms: number) => (at(ms), problemLines(tab, T0 + ms, () => true));
  const save = (ms: number) => {
    at(ms);
    const answered = called('entries');
    acted(tab);
    boom(ms);
    const lines = read(ms);
    answered();
    return lines;
  };
  assert.deepEqual(save(0), ['Page errors (1): Error: boom.']);
  for (const turn of [3000, 600_000]) {
    at(turn);
    tab.heard.from = T0 + turn;
    boom(0);
    boom(turn - 500);
    assert.deepEqual(read(turn), [], `the turn that began at ${turn}`);
    assert.deepEqual(save(turn + 10), ['Page errors (1): Error: boom.']);
  }
});

test('what the user does in a page on a Host reaches it as commands too: it is theirs, also a moment after they hand the tab back', async () => {
  const tab = fresh();
  tab.takenOver = true;
  await send(tab, 'Input.dispatchMouseEvent');
  tab.takenOver = false;
  assert.equal(doing(tab), 'user');
  await send(tab, 'Input.dispatchMouseEvent');
  assert.equal(doing(tab), 'action');
});

test('a request is the doing of what sent it, also after the site sends it on to another address', (t) => {
  t.after(called('entries'));
  const tab = fresh();
  const p = { requestId: 'r', request: { method: 'POST', url: 'https://a.example/login' }, type: 'Document' };
  acted(tab);
  const first = requestEntry(p, '', tab, undefined);
  assert.deepEqual([first.by, first.page, first.id], ['action', 'https://a.example/x', 'r']);
  // answered only once the user has the tab
  tab.signin = { reason: 'Sign in' };
  assert.equal(requestEntry(p, '', tab, first).by, 'action');
  assert.equal(requestEntry(p, '', tab, undefined).by, 'user');
});

test('a request the site answered is known by its status, also when Chrome calls it cancelled: its answer had no body and the page looked at the status alone', async (t) => {
  const tab = tabOf(setup(t));
  tab.wc.url = 'https://a.example/x';
  await drive(t, tab.attach());
  const says = (event: string, p: object) => tab.wc.debugger.event(`Network.${event}`, p);
  /** The page sends a request; `status` comes back, if any, and with `end` Chrome says how it ended. */
  const sent = (requestId: string, status: number | null, end?: object) => {
    says('requestWillBeSent', { requestId, request: { method: 'POST', url: `https://a.example/${requestId}` }, type: 'Fetch' });
    if (status) says('responseReceived', { requestId, response: { status, mimeType: '' } });
    if (end) says('loadingFailed', { requestId, ...end });
  };
  const cancelled = { errorText: 'net::ERR_ABORTED', canceled: true };
  const told = () => problemLines(tab, Date.now(), () => true);
  acted(tab);
  sent('save', 400, cancelled);
  sent('mail', 204, cancelled);
  sent('draft', null, cancelled);
  sent('cut', 200, { errorText: 'net::ERR_CONNECTION_RESET' });
  assert.deepEqual(told(), ['Failed requests (2): POST /save 400; POST /cut net::ERR_CONNECTION_RESET.']);
  assert.deepEqual(
    [...tab.network.values()].map((r: any) => [r.status, r.error, r.ms]),
    [
      [400, null, 0],
      [204, null, 0],
      [null, 'canceled', 0],
      [200, 'net::ERR_CONNECTION_RESET', 0],
    ],
  );
  // refused, and the rest of its answer is still on its way: told now, and not again when it is there
  sent('send', 503);
  assert.deepEqual(told(), ['Failed requests (1): POST /send 503.']);
  says('loadingFinished', { requestId: 'send' });
  assert.deepEqual(told(), []);
  // a page that was still on its way when the call that opened it failed: what became of it is news
  const began = Date.now();
  says('requestWillBeSent', { requestId: 'page', request: { url: 'https://a.example/page' }, type: 'Document' });
  callFailed(tab, began);
  says('loadingFailed', { requestId: 'page', errorText: 'net::ERR_CONNECTION_RESET' });
  assert.deepEqual(told(), ['Failed requests (1): GET /page net::ERR_CONNECTION_RESET.']);
  // a page refused with nothing in it, as Chrome 158 tells it: the status, an error, then the end of its own error page under the same id
  says('requestWillBeSent', { requestId: 'empty', request: { url: 'https://a.example/empty' }, type: 'Document' });
  says('responseReceived', { requestId: 'empty', response: { status: 500 } });
  says('loadingFailed', { requestId: 'empty', errorText: 'net::ERR_HTTP_RESPONSE_CODE_FAILURE' });
  callFailed(tab, began);
  says('loadingFinished', { requestId: 'empty' });
  assert.deepEqual(told(), ['Failed requests (1): GET /empty 500.']);
});

test('an action begins as its command is sent, before the page hears of it; a look at the page is no action', async () => {
  const by: Record<string, string> = {};
  const sent = async (method: string, params: any = {}) => {
    const tab = fresh();
    await send(tab, method, params, () => (by[method + (params.userGesture ? ' (own)' : '')] = doing(tab)));
  };
  const acts = [
    'Input.dispatchMouseEvent',
    'Input.dispatchKeyEvent',
    'Input.insertText',
    'DOM.setFileInputFiles',
    'WebMCP.invokeTool',
    'Page.navigate',
    'Page.navigateToHistoryEntry',
    'Page.reload',
    'Page.handleJavaScriptDialog',
    'Emulation.setDeviceMetricsOverride',
    'Emulation.clearDeviceMetricsOverride',
    'Emulation.setEmulatedMedia',
  ];
  const looks = [
    'Runtime.evaluate',
    'Page.captureScreenshot',
    'Page.getNavigationHistory',
    'DOM.describeNode',
    'WebMCP.enable',
    'Page.navigateX',
    'Emulation.setPageScaleFactor',
  ];
  for (const m of [...acts, ...looks]) await sent(m);
  await sent('Runtime.evaluate', { userGesture: true });
  assert.deepEqual(by, {
    ...Object.fromEntries(acts.map((m) => [m, 'action'])),
    ...Object.fromEntries(looks.map((m) => [m, 'page'])),
    'Runtime.evaluate (own)': 'action',
  });
});

test('every op of the page agent is known to act on the page or to look at it, and one that acts is an action', () => {
  const source = readFileSync(new URL('../electron/capabilities/browser/pageAgent.cjs', import.meta.url), 'utf8');
  const ops = (/\n  const ops = \{([^}]+)\};/.exec(source) as RegExpExecArray)[1].match(/\w+/g) as string[];
  /** A new op belongs in one of the two; in `acts`, browserDispatch.cjs has to know it too. */
  const acts = ['scrollTo', 'formInput', 'focus', 'select', 'credentialFocus'];
  const looks = ['anchor', 'tree', 'find', 'text', 'hasText', 'state', 'query', 'inspect', 'intent', 'mask', 'credentialFields'];
  assert.deepEqual([...ops].sort(), [...acts, ...looks, 'locate', 'credentialCheck'].sort());
  const by = (op: string, args: any = {}) => {
    const tab = fresh();
    noteOp(tab, op, args);
    return doing(tab);
  };
  for (const op of ops) assert.equal(by(op, { scroll: false }), acts.includes(op) ? 'action' : 'page', op);
  // these two act or look as they are told
  assert.deepEqual([by('locate'), by('locate', { scroll: true, hit: true })], ['action', 'action'], 'it scrolls the element into view');
  assert.deepEqual([by('credentialCheck'), by('credentialCheck', { submit: true })], ['page', 'action'], 'it submits the form');
});
