// Control matrix, computer use (docs/control-plane/matrix.md, group D): a second chat that finds the screen or an app in use
// waits its turn (electron/capabilities/tools/deskQueue.cjs) instead of being refused at once, on every harness that shares
// the desktop_* and desktop_app_* tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { rig as appRig, rejects as appRejects } from './support/app-scoped-kit.ts';
import { MAIL, NOTES, rig as deskRig, rejects } from './support/desktop-kit.ts';

export const GUARDS = ['electron/capabilities/tools/'];

const require = createRequire(import.meta.url);
const { DeskQueue, waitingStrip, waitedFor } = require('../electron/capabilities/tools/deskQueue.cjs');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const NOTES_ID = 'com.apple.Notes';
const CLICK = { app: 'Notes', element_index: 7 };

/** Makes each chat's session show what its strip shows, as the real session does. */
function track(r: any) {
  const inner = r.cu.onActivity;
  const shown = new Map<string, any>();
  r.cu.session = (chatId: string) => ({ ...r.state.session, computer: shown.get(chatId) ?? null });
  r.cu.onActivity = (chatId: string, a: any) => {
    shown.set(chatId, a);
    inner(chatId, a);
  };
}
const strips = (r: any, chatId: string) => r.activity.filter(([c]: any) => c === chatId).map(([, a]: any) => a);

/** One chat holds the screen; a second chat's click is called, and waits. */
async function deskWithTwoChats() {
  const r = deskRig();
  track(r);
  await r.ready([NOTES]);
  await r.call('desktop_left_click', { coordinate: [10, 10] });
  await r.grant([NOTES], 'c2');
  r.d.session('c2').consent = true;
  r.d.session('c2').geom = r.d.session('c1').geom;
  r.cu.queue.ms = 5000;
  const second = r.call('desktop_left_click', { coordinate: [10, 10] }, { chatId: 'c2' });
  const result = second.then(
    () => null,
    (e: any) => e,
  );
  return { r, result, second };
}
const letGo = (r: any) => {
  r.cu.controlling = null;
  r.cu.queue.wake();
};

test('CM-D26: a second chat that finds the screen in use waits, its strip says whose it is, and it does nothing once it is free', async () => {
  const { r, result } = await deskWithTwoChats();
  await sleep(20);
  assert.equal(r.callsOf('click').length, 1, 'nothing was clicked while it waited');
  assert.deepEqual(strips(r, 'c2'), [{ app: 'Notes', state: 'waiting', holder: 'c1' }]);
  assert.deepEqual(r.cu.queue.waitingChats(), ['c2']);
  letGo(r);
  const e = await result;
  assert.equal(e.code, 'changed');
  assert.match(e.message, /^Notes was in use by another chat\. Nothing was done: the screen may have changed, so take a new screenshot/);
  assert.equal(r.callsOf('click').length, 1, 'the call that waited did not click');
  // the strip does not stay: it is gone with the wait
  assert.deepEqual(strips(r, 'c2').at(-1), null);
  assert.deepEqual(r.cu.queue.waitingChats(), []);
  // the next call of the chat takes the screen, checked afresh
  await r.call('desktop_left_click', { coordinate: [10, 10] }, { chatId: 'c2' });
  assert.equal(r.cu.controlling, 'c2');
  assert.equal(r.callsOf('click').length, 2);
});

test('CM-D27: the wait ends when the holder is stopped, the call is aborted, its turn ends or the app shuts down, and after the limit it answers busy as before', async () => {
  // the limit
  let { r, result } = await deskWithTwoChats();
  r.cu.queue.ms = 30;
  let e = await result;
  assert.equal(e.code, 'busy');
  assert.match(e.message, /^Another chat is controlling this Mac\. Only one chat can control the desktop at a time/);
  assert.deepEqual(strips(r, 'c2').at(-1), null, 'no stale waiting strip');
  assert.equal(r.cu.queue.tickets.size, 0, 'nobody is left in line');
  // Stop (the call's abort)
  r = deskRig();
  track(r);
  await r.ready([NOTES]);
  await r.call('desktop_left_click', { coordinate: [10, 10] });
  await r.grant([NOTES], 'c2');
  r.d.session('c2').consent = true;
  r.d.session('c2').geom = r.d.session('c1').geom;
  r.cu.queue.ms = 5000;
  const abort = new AbortController();
  const stopped = r.call('desktop_left_click', { coordinate: [10, 10] }, { chatId: 'c2', signal: abort.signal });
  await sleep(20);
  abort.abort();
  await rejects(stopped, 'refused', /Stopped by the user/);
  assert.deepEqual(strips(r, 'c2').at(-1), null);
  // the turn's end
  const ended = r.call('desktop_left_click', { coordinate: [10, 10] }, { chatId: 'c2' });
  await sleep(20);
  await r.d.turnEnded('c2');
  await assert.rejects(ended, (x: any) => x.code === 'stopped' || x.code === 'refused');
  assert.deepEqual(strips(r, 'c2').at(-1), null);
  // the app shutting down
  const closing = r.call('desktop_left_click', { coordinate: [10, 10] }, { chatId: 'c2' });
  await sleep(20);
  r.cu.closed = true;
  e = await closing.then(
    () => null,
    (x: any) => x,
  );
  assert.ok(e, 'the waiting call ended');
  assert.deepEqual(strips(r, 'c2').at(-1), null);
});

test('CM-D28: a call that would close a circle of waits is refused at once, for apps and for the whole screen', async () => {
  // c1 works in Notes and wants Mail; c2 works in Mail and wants Notes
  let r = appRig();
  track(r);
  await r.shoot('com.apple.Notes', 'c1');
  await r.shoot('com.apple.mail', 'c1');
  await r.shoot('com.apple.Notes', 'c2');
  await r.shoot('com.apple.mail', 'c2');
  await r.call('desktop_app_click', CLICK, { chatId: 'c1' });
  await r.call('desktop_app_click', { app: 'Mail', element_index: 7 }, { chatId: 'c2' });
  r.cu.queue.ms = 5000;
  const first = r.call('desktop_app_click', { app: 'Mail', element_index: 7 }, { chatId: 'c1' }).then(
    () => null,
    (e: any) => e,
  );
  await sleep(20);
  assert.deepEqual(strips(r, 'c1').at(-1), { app: 'Mail', state: 'waiting', holder: 'c2' });
  const t0 = Date.now();
  await appRejects(r.call('desktop_app_click', CLICK, { chatId: 'c2' }), 'busy', /Another chat is working in Notes/);
  assert.ok(Date.now() - t0 < 1000, 'refused at once, not after a wait');
  // c2 lets go of Mail: c1, which waited, is told and takes nothing
  r.apps.turnEnded('c2');
  assert.equal((await first).code, 'changed');
  assert.equal(r.apps.lockedBy('com.apple.mail', 'c2'), null);
  // the whole screen and an app: c1 works in Notes and waits for Mail, where c2 works; c2 clicks in Notes with the screen tools
  r = appRig();
  await r.shoot('com.apple.Notes', 'c1');
  await r.shoot('com.apple.mail', 'c1');
  await r.shoot('com.apple.mail', 'c2');
  await r.call('desktop_app_click', CLICK, { chatId: 'c1' });
  await r.call('desktop_app_click', { app: 'Mail', element_index: 7 }, { chatId: 'c2' });
  r.cu.queue.ms = 5000;
  const waiting = r.call('desktop_app_click', { app: 'Mail', element_index: 7 }, { chatId: 'c1' }).then(
    () => null,
    (e: any) => e,
  );
  await sleep(20);
  assert.deepEqual(r.cu.queue.waitingChats(), ['c1']);
  // (the screen tools' own checks are desktopGate.test.ts's: here the click is ready, on Notes)
  r.cu.takeover = { is: () => false };
  r.desktop.prepare = async () => ({
    g: { front: { bundleId: NOTES_ID, name: 'Notes' }, allowed: [NOTES_ID], granted: new Map() },
    point: { x: 1, y: 1 },
    el: null,
    end: null,
    combos: [],
  });
  await appRejects(
    r.desktop.input('c2', r.desktop.session('c2'), 'left_click', { coordinate: [1, 1] }, {}),
    'busy',
    /Another chat is working in Notes in the background/,
  );
  r.apps.turnEnded('c2');
  assert.equal((await waiting).code, 'changed');
});

test('CM-D29: a background call waits for the app the other chat works in, and for a chat that holds the whole screen; Esc stops it too', async () => {
  const r = appRig();
  track(r);
  await r.shoot('com.apple.Notes', 'c1');
  await r.shoot('com.apple.Notes', 'c2');
  await r.call('desktop_app_click', CLICK, { chatId: 'c1' });
  r.cu.queue.ms = 5000;
  const p = r.call('desktop_app_menu', { app: 'Notes', path: ['File', 'New'] }, { chatId: 'c2' }).then(
    () => null,
    (e: any) => e,
  );
  await sleep(20);
  assert.deepEqual(r.apps.workingChats().sort(), ['c1', 'c2'], "a person's Esc stops the waiting chat too");
  assert.equal(r.callsOf('app.menu').length, 0);
  r.apps.turnEnded('c1');
  const e = await p;
  assert.equal(e.code, 'changed');
  assert.match(e.message, /^Notes was in use by another chat/);
  assert.equal(r.callsOf('app.menu').length, 0, 'the menu was not pressed on a window that may have changed');
  assert.deepEqual(strips(r, 'c2').at(-1), null);
  // reading never waits: a screenshot of an app another chat works in comes back at once
  await r.call('desktop_app_click', CLICK, { chatId: 'c1' });
  await r.shoot('com.apple.Notes', 'c2');
  // the whole screen held by another chat
  r.apps.turnEnded('c1');
  r.cu.controlling = 'c3';
  const q = r.call('desktop_app_click', CLICK, { chatId: 'c2' }).then(
    () => null,
    (x: any) => x,
  );
  await sleep(20);
  assert.deepEqual(strips(r, 'c2').at(-1), { app: 'Notes', state: 'waiting', holder: 'c3' });
  // the lock itself refuses as well, whoever asks for it
  assert.throws(() => r.apps.lock('c2', { bundleId: NOTES_ID, name: 'Notes' }, 1), { code: 'busy' });
  r.cu.controlling = null;
  r.cu.queue.wake();
  assert.equal((await q).code, 'changed');
  // the limit, with the screen taken: today's display-scope message
  r.cu.controlling = 'c3';
  r.cu.queue.ms = 30;
  await appRejects(r.call('desktop_app_click', CLICK, { chatId: 'c2' }), 'busy', /taken over the screen/);
});

test('CM-D30: calls waiting for the same thing go in the order they came, and a call that comes while one is about to go on waits behind it', async () => {
  const q = new DeskQueue({ ms: 5000, pollMs: 5 });
  let holder: string | null = 'a';
  const order: string[] = [];
  const wait = (chatId: string, wants = ['screen']) =>
    q.enter({
      chatId,
      wants,
      holds: () => (holder && holder !== chatId ? [{ chat: holder, key: 'screen' }] : []),
      busy: () => new Error('busy'),
      onWait: () => {},
      onEnd: () => {},
      signal: null,
    });
  const b = wait('b');
  const c = wait('c');
  const other = wait('d', ['app:x']);
  holder = null;
  // the screen is free, and b has not gone on yet: e finds b ahead of it and waits, d (another thing) goes on at once
  const e = wait('e');
  assert.notEqual(e.waited, null);
  assert.ok(other.waited, 'd also waited: the holder was still there when it came');
  b.waited!.then(() => order.push('b'));
  c.waited!.then(() => order.push('c'));
  e.waited!.then(() => order.push('e'));
  await Promise.all([b.waited, c.waited, e.waited, other.waited]);
  assert.deepEqual(order.slice().sort(), ['b', 'c', 'e']);
  // a call alone in the line goes on at once and takes nothing from the others
  const solo = wait('f');
  assert.equal(solo.waited, null);
  for (const t of [b, c, e, other, solo]) t.leave();
  assert.equal(q.tickets.size, 0);
  assert.equal(waitedFor('Mail').code, 'changed');
});

test('CM-D31: the strip shows who the call waits for, follows the holder, and never covers a take-over or a permission card or comes back stale', async () => {
  const shown: any[] = [];
  const session: any = { computer: { app: 'Notes', state: 'active' } };
  const cu = {
    session: () => session,
    onActivity: (c: string, a: any) => (shown.push([c, a]), (session.computer = a)),
  };
  const s = waitingStrip(cu, 'c2', 'Notes');
  s.onWait('c1');
  s.onWait('c3');
  assert.deepEqual(
    shown.map(([, a]) => a?.holder),
    ['c1', 'c3'],
  );
  s.onEnd();
  // what it showed before comes back
  assert.deepEqual(session.computer, { app: 'Notes', state: 'active' });
  s.onEnd();
  assert.equal(shown.length, 3, 'a second end does nothing');
  // another strip replaced it meanwhile (a take-over): left alone
  const t = waitingStrip(cu, 'c2', 'Notes');
  t.onWait('c1');
  session.computer = { app: 'Notes', state: 'takeover' };
  t.onEnd();
  assert.equal(session.computer.state, 'takeover');
  // a take-over or permission card on show is never covered
  const before = shown.length;
  for (const state of ['takeover', 'permission']) {
    session.computer = { app: 'Notes', state };
    const u = waitingStrip(cu, 'c2', 'Notes');
    u.onWait('c1');
    u.onEnd();
  }
  assert.equal(shown.length, before);
  // nothing on show before: nothing after
  session.computer = null;
  const v = waitingStrip(cu, 'c2', 'Notes');
  v.onWait('c1');
  v.onWait('c1');
  v.onEnd();
  assert.equal(session.computer, null);
  // a chat that already shows "waiting" comes back to nothing, not to waiting
  session.computer = { app: 'Notes', state: 'waiting', holder: 'c9' };
  const w = waitingStrip(cu, 'c2', 'Notes');
  w.onWait('c1');
  w.onEnd();
  assert.equal(session.computer, null);
  // two calls of the chat wait: the strip stays until the last of them is through
  session.computer = null;
  const two: any = { ...cu, queue: { waitingChats: () => ['c2'] } };
  const x = waitingStrip(two, 'c2', 'Notes');
  x.onWait('c1');
  x.onEnd();
  assert.equal(session.computer.state, 'waiting');
  two.queue.waitingChats = () => [];
  const y = waitingStrip(two, 'c2', 'Mail');
  y.onWait('c1');
  y.onEnd();
  assert.equal(session.computer, null);
  // a session that cannot be read shows and clears nothing it cannot tell
  const blind = waitingStrip({ onActivity: (c: string, a: any) => shown.push([c, a]) }, 'c2', 'Notes');
  const n = shown.length;
  blind.onWait('c1');
  blind.onEnd();
  assert.equal(shown.length, n + 1);
});

test('CM-D32: the queue watches for a lock its turn left behind and for a holder that changes while a call waits', async () => {
  const q = new DeskQueue({ ms: 5000, pollMs: 5 });
  let holder = 'a';
  const seen: string[] = [];
  const t = q.enter({
    chatId: 'b',
    wants: ['screen'],
    holds: () => [{ chat: holder, key: 'screen' }],
    busy: () => new Error('busy'),
    onWait: (h: string) => seen.push(h),
    onEnd: () => seen.push('end'),
    signal: null,
  });
  await sleep(40);
  holder = 'z';
  await sleep(40);
  // nobody woke it: the poll saw the lock go
  holder = 'b';
  await t.waited;
  assert.deepEqual(seen, ['a', 'z', 'end']);
  t.leave();
  // a circle through a call that came first for the same thing
  const q2 = new DeskQueue({ ms: 40, pollMs: 5 });
  const mk = (chatId: string, held: string | null) => ({
    chatId,
    wants: ['screen'],
    holds: () => (held ? [{ chat: held, key: 'screen' }] : []),
    busy: () => new Error('busy'),
    onWait: () => {},
    onEnd: () => {},
    signal: null,
  });
  const x = q2.enter(mk('x', 'y'));
  const y = q2.enter(mk('y', 'x'));
  const first = await Promise.allSettled([x.waited, y.waited]);
  assert.deepEqual(
    first.map((f) => f.status),
    ['rejected', 'rejected'],
  );
  // behind a waiting call with nobody holding: the limit names that call
  const q3 = new DeskQueue({ ms: 5000, pollMs: 5 });
  let g = 'g';
  const ahead = q3.enter({ ...mk('p', null), holds: () => (g ? [{ chat: g, key: 'screen' }] : []) });
  const aheadEnd = ahead.waited!.catch(() => {});
  q3.ms = 20;
  const behind = q3.enter({ ...mk('q', null), busy: (h: string) => new Error(`behind ${h}`) });
  await assert.rejects(behind.waited!, /behind p/);
  g = '';
  await aheadEnd;
});

test('CM-D33: a waiting call comes out of the strip when a chat is stopped by its person, and a ComputerUse wakes its waiters when the desktop is let go', async () => {
  const { ComputerUse } = require('../electron/capabilities/tools/computer.cjs');
  const cu = new ComputerUse({
    helper: { releaseControl: async () => {}, running: true },
    grants: {},
    broker: {},
    session: () => ({}),
    queue: { ms: 4000, pollMs: 100000 },
  });
  assert.equal(cu.queue.ms, 4000);
  assert.equal(cu.queue.pollMs, 100000);
  cu.controlling = 'c1';
  let woke = 0;
  const done = () => woke++;
  cu.queue.waiters.add(done);
  await cu.release('c1');
  assert.equal(woke, 1, 'let go: the waiters look again');
  cu.queue.waiters.add(done);
  cu.controlling = 'c1';
  cu.helperExited();
  assert.equal(woke, 2, 'the helper exited: they look again');
  cu.queue.waiters.add(done);
  cu.closed = true;
  assert.equal(woke, 3, 'the app closes: they look again');
  assert.equal(cu.queue.closed, true);
  cu.closed = false;
  assert.equal(cu.queue.closed, false);
});

test('CM-D34: a chat that waits holds up nobody: the holder goes on clicking and looking, other chats look too', async () => {
  const { r, result } = await deskWithTwoChats();
  await sleep(20);
  await r.call('desktop_left_click', { coordinate: [20, 20] });
  await r.call('desktop_screenshot');
  await r.grant([NOTES], 'c3');
  await r.call('desktop_screenshot', {}, { chatId: 'c3' });
  assert.deepEqual(r.cu.queue.waitingChats(), ['c2'], 'c2 waited all the while');
  assert.equal(r.callsOf('click').length, 2, 'the holder clicked again');
  letGo(r);
  assert.equal((await result).code, 'changed');
  // the way is clear again by the time a call left the queue the chats share: it goes on, checked afresh, with nothing to look at again
  r.cu.controlling = 'c1';
  const { run } = r.cu.queue;
  r.cu.queue.run = (...args: any[]) => {
    r.cu.controlling = null;
    return run.apply(r.cu.queue, args);
  };
  await r.call('desktop_left_click', { coordinate: [10, 10] }, { chatId: 'c2' });
  assert.equal(r.cu.controlling, 'c2');
  assert.equal(r.callsOf('click').length, 3);
});

test('CM-D35: a chat that comes to need an app in use gives the screen back before it waits, so the chat it waits for is never refused', async () => {
  // the screen tools: c1 holds the screen with the button down and other apps hidden, then clicks in Mail, where c9 works
  const r = deskRig({ hide: true });
  track(r);
  r.helper.hidden = [{ pid: 77, bundleId: 'com.example.other' }];
  await r.ready([NOTES, MAIL]);
  await r.call('desktop_left_mouse_down', { coordinate: [10, 10] });
  assert.equal(r.cu.controlling, 'c1');
  r.d.clip = { board: { readText: () => '', writeText: () => {} }, chats: new Set(['c1']), via: 'text', text: 'mine', written: null };
  let mail: string | null = 'c9';
  r.d.appLocked = (bundleId: string, chatId: string) => (bundleId === MAIL.bundleId && chatId !== mail ? mail : null);
  r.helper.at = MAIL;
  r.cu.queue.ms = 5000;
  const click = r.call('desktop_left_click', { coordinate: [10, 10] }).then(
    () => null,
    (e: any) => e,
  );
  await sleep(40);
  assert.deepEqual(r.cu.queue.waitingChats(), ['c1']);
  assert.equal(r.cu.controlling, null, 'the screen is free while it waits');
  assert.deepEqual(r.callsOf('releaseInput').at(-1).args[0], { keys: [], buttons: ['left'] }, 'no button stays down');
  assert.deepEqual(r.callsOf('restoreApps').at(-1).args[0], [77], 'the hidden apps are back');
  assert.ok(r.d.clip, 'its text on the clipboard stays: the turn goes on');
  // it waits outside the queue all calls share: a third chat's call goes through
  await r.grant([NOTES], 'c3');
  await r.call('desktop_screenshot', {}, { chatId: 'c3' });
  assert.deepEqual(r.cu.queue.waitingChats(), ['c1']);
  mail = null;
  r.cu.queue.wake();
  assert.equal((await click).code, 'changed');
  assert.equal(r.callsOf('click').length, 0);
  await r.call('desktop_left_click', { coordinate: [10, 10] });
  assert.equal(r.cu.controlling, 'c1', 'its next action takes the screen again');

  // the background tools: c2 holds the screen and calls into Notes, where c1 works
  const a = appRig();
  await a.shoot(NOTES_ID, 'c1');
  await a.shoot(NOTES_ID, 'c2');
  await a.call('desktop_app_click', CLICK, { chatId: 'c1' });
  a.cu.release = async (chatId: string) => {
    if (a.cu.controlling === chatId) a.cu.controlling = null;
  };
  a.cu.controlling = 'c2';
  a.cu.queue.ms = 5000;
  const waiting = a.call('desktop_app_click', CLICK, { chatId: 'c2' }).then(
    () => null,
    (e: any) => e,
  );
  await sleep(20);
  assert.equal(a.cu.controlling, null);
  await a.call('desktop_app_click', CLICK, { chatId: 'c1' });
  assert.deepEqual(a.cu.queue.waitingChats(), ['c2'], 'c1 worked on, and c2 still waits');
  a.apps.turnEnded('c1');
  assert.equal((await waiting).code, 'changed');
});
