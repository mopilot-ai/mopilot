// A session started outside MoPilot, opened read-only (src/components/thread/NativeSessionView.tsx, #5576 Phase 4): its turns drawn by the chat view's turn renderer, read again while it is open and the window shows it, the strip where the composer would be, the machine in the header, and what a refused read says (the row's words, the Host's words, a failure with Try again; an offline machine).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, native, render, settle, turn, user, reply, window } from './support/thread-view/fixture.ts';

const { NativeSessionRoute } = await import('../src/components/thread/NativeSessionRoute.tsx');
const { NativeSessionView, readProblem, READ_ONLY_STRIP, NATIVE_POLL_MS } = await import('../src/components/thread/NativeSessionView.tsx');

const CHAT = 'native:claude:s1';
type Read = (machineId: string, chatId: string) => Promise<any>;
function setup(read: Read, o: { status?: string; flag?: boolean } = {}) {
  const reads: [string, string][] = [];
  (native as any).flags = { isEnabled: (k: string) => (o.flag ?? true) && k === 'hosts.nativeSessions', onChanged: () => () => undefined };
  // the Host bridge this view reads (its machines); any other call a turn's renderer makes answers nothing
  const host: Record<string, unknown> = {
    access: async () => true,
    onAccess: () => () => undefined,
    machines: async () => ({ machines: [{ id: 'm1', name: 'Studio', note: '', status: o.status ?? 'online' }], resolved: true }),
    onMachines: () => () => undefined,
  };
  (native as any).host = new Proxy(host, {
    get: (target, k: string) => target[k] ?? (k.startsWith('on') ? () => () => undefined : async () => null),
  });
  (native as any).hostNative = {
    // as the bridge answers it: a value, or the refusal as data with its code (a thrown Error crossing into the page keeps only its message)
    read: (m: string, c: string) => (
      reads.push([m, c]),
      read(m, c).then(
        (value) => ({ value }),
        (e: any) => ({ error: { message: String(e?.message ?? ''), ...(e?.code ? { code: e.code } : {}) } }),
      )
    ),
    shown: async () => undefined,
    list: async () => [],
    onChanged: () => () => undefined,
    retry: async () => undefined,
  };
  return reads;
}
const page = (turns: any[], o: object = {}) => ({ turns, more: false, older: false, ...o });
const tick = () => settle(() => new Promise((r) => setTimeout(r, 0)));
const texts = (v: any, sel: string) => v.$$(sel).map((e: any) => e.textContent?.trim());

test('the transcript draws as a chat, read only: the machine in the header, the strip in place of the composer', async () => {
  const reads = setup(async () => page([turn('t1', [user('u1', 'What is the capital of France?'), reply('a1', 'Paris')])]));
  const v = await render(h(NativeSessionView, { machineId: 'm1', chatId: CHAT, title: 'What is the capital of France?' }));
  await tick();
  assert.deepEqual(reads, [['m1', CHAT]]);
  assert.equal(v.$('.native-session-title')?.textContent, 'What is the capital of France?');
  assert.equal(v.$('.native-session-machine')?.textContent, 'Studio');
  assert.match(v.$('.thread-column')?.textContent ?? '', /What is the capital of France\?/);
  assert.ok(v.$('[data-stub="Markdown"][data-text="Paris"]'), 'the reply, drawn by the chat view’s own markdown');
  const labels = v.$$('button').map((b: any) => b.getAttribute('aria-label'));
  assert.deepEqual(
    labels.filter(Boolean),
    ['Copy', 'Copy'],
    'the message and the reply can be copied; nothing edits, rates or forks the session',
  );
  assert.equal(v.$('.read-only-note')?.textContent?.trim(), READ_ONLY_STRIP);
  assert.equal(READ_ONLY_STRIP, 'Started outside MoPilot · read-only');
  assert.equal(v.$('textarea'), null, 'no composer');
  await v.unmount();
});

test('it is read again while open and visible; a page that says more is followed at once; its oldest turns say they are not shown', async (t) => {
  const timers = t.mock.timers;
  timers.enable({ apis: ['setInterval'] });
  let n = 0;
  const reads = setup(async () => {
    n++;
    return n === 1
      ? page([turn('t1', [user('u1', 'one')])], { more: true })
      : page([turn('t1', [user('u1', 'one')]), turn('t2', [user('u2', 'two')])], { older: n > 2 });
  });
  const v = await render(h(NativeSessionView, { machineId: 'm1', chatId: CHAT }));
  await tick();
  assert.equal(reads.length, 2, 'more was written: read on');
  assert.match(v.$('.thread-column')?.textContent ?? '', /two/);
  assert.equal(v.$('.native-session-title')?.textContent, 'Untitled session');
  timers.tick(NATIVE_POLL_MS);
  await tick();
  assert.equal(reads.length, 3);
  assert.equal(v.$('.load-older')?.textContent, "Earlier turns aren't shown");
  // hidden: no read; shown again: one at once
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  window.document.dispatchEvent(new window.Event('visibilitychange') as any);
  timers.tick(NATIVE_POLL_MS * 3);
  await tick();
  assert.equal(reads.length, 3, 'a hidden window reads nothing');
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
  window.document.dispatchEvent(new window.Event('visibilitychange') as any);
  await tick();
  assert.equal(reads.length, 4);
  await v.unmount();
  timers.tick(NATIVE_POLL_MS * 3);
  await tick();
  assert.equal(reads.length, 4, 'closed: no more reads');
});

test('a session gone says the row’s words and is not read again; a Codex not running says the Host’s words and is', async (t) => {
  const timers = t.mock.timers;
  timers.enable({ apis: ['setInterval'] });
  const gone = setup(async () => {
    throw Object.assign(new Error('gone'), { code: 'native_gone' });
  });
  const v = await render(h(NativeSessionView, { machineId: 'm1', chatId: CHAT }));
  await tick();
  assert.deepEqual(texts(v, '.error-banner-text'), ['This session is no longer on Studio.']);
  assert.equal(v.$('.error-banner button'), null, 'nothing to try again');
  timers.tick(NATIVE_POLL_MS * 2);
  await tick();
  assert.equal(gone.length, 1);
  await v.unmount();

  const said = "Codex isn't running on Studio. Start a Codex chat there to read its threads.";
  const codex = setup(async () => {
    throw Object.assign(new Error(said), { code: 'native_not_started' });
  });
  const w = await render(h(NativeSessionView, { machineId: 'm1', chatId: 'native:codex:th1' }));
  await tick();
  assert.deepEqual(texts(w, '.error-banner-text'), [said]);
  timers.tick(NATIVE_POLL_MS);
  await tick();
  assert.equal(codex.length, 2, 'Codex may start: it is read again');
  await w.unmount();
});

test('a failed read says so with Try again, which reads again; an offline machine is not read', async () => {
  let fail = true;
  const reads = setup(async () => {
    if (fail) throw new Error('socket closed');
    return page([turn('t1', [user('u1', 'back')])]);
  });
  const v = await render(h(NativeSessionView, { machineId: 'm1', chatId: CHAT }));
  await tick();
  assert.deepEqual(texts(v, '.error-banner-text'), ["Couldn't read this session on Studio."]);
  fail = false;
  await settle(() => (v.$('.error-banner button') as HTMLElement).click());
  await tick();
  assert.equal(reads.length, 2);
  assert.match(v.$('.thread-column')?.textContent ?? '', /back/);
  await v.unmount();

  const offline = setup(async () => page([]), { status: 'offline' });
  const w = await render(h(NativeSessionView, { machineId: 'm1', chatId: CHAT }));
  await tick();
  assert.deepEqual(texts(w, '.error-banner-text'), ['Studio is offline.']);
  assert.equal(offline.length, 0);
  await w.unmount();
});

test('the route draws the view only with the flag on; what a refusal says', async () => {
  setup(async () => page([]), { flag: false });
  const off = await render(h(NativeSessionRoute, { route: { name: 'native', machineId: 'm1', chatId: CHAT } }));
  assert.equal(off.$('.native-session-view'), null);
  await off.unmount();
  setup(async () => page([]));
  const on = await render(h(NativeSessionRoute, { route: { name: 'native', machineId: 'm1', chatId: CHAT, title: 'T' } }));
  await tick();
  assert.equal(on.$('.native-session-title')?.textContent, 'T');
  await on.unmount();
  const home = await render(h(NativeSessionRoute, { route: { name: 'home' } }));
  assert.equal(home.$('.native-session-view'), null);
  await home.unmount();
  assert.deepEqual(readProblem(Object.assign(new Error(''), { code: 'native_not_started' }), 'Studio'), {
    line: "Codex isn't running on Studio. Start a Codex chat there to read its threads.",
    retry: false,
    stop: false,
  });
  assert.deepEqual(readProblem(Object.assign(new Error('x'), { code: 'read_timed_out' }), 'Studio'), {
    line: 'Studio took too long to answer.',
    retry: true,
    stop: true,
    code: 'read_timed_out',
  });
  // a listed session the Host no longer knows (deleted, then scanned) is gone, with no Try again
  assert.deepEqual(readProblem(Object.assign(new Error('x'), { code: 'chat_unknown' }), 'Studio'), {
    line: 'This session is no longer on Studio.',
    retry: false,
    stop: true,
    code: 'chat_unknown',
  });
});

test('a machine no longer in the list is offline; a read still out holds the next tick; an id that is no native row has no family', async (t) => {
  const gone = setup(async () => page([]));
  const v = await render(h(NativeSessionView, { machineId: 'm9', chatId: CHAT }));
  await tick();
  assert.deepEqual(texts(v, '.error-banner-text'), ['This machine is offline.']);
  assert.equal(gone.length, 0);
  await v.unmount();

  const timers = t.mock.timers;
  timers.enable({ apis: ['setInterval'] });
  let release = () => {};
  const slow = setup(() => new Promise((r) => (release = () => r(page([turn('t1', [user('u1', 'late')])])))));
  const w = await render(h(NativeSessionView, { machineId: 'm1', chatId: CHAT }));
  await tick();
  timers.tick(NATIVE_POLL_MS * 2);
  await tick();
  assert.equal(slow.length, 1, 'no second read while one is out');
  await settle(async () => release());
  await tick();
  assert.match(w.$('.thread-column')?.textContent ?? '', /late/);
  await w.unmount();
  const { nativeFamily } = await import('../src/lib/hostNativeSessions.ts');
  const { nativeActivity } = await import('../src/session/nativeActivity.ts');
  const { activityUx } = await import('../src/session/activityUx.ts');
  assert.equal(nativeActivity('claude:own'), activityUx('claude'), 'no known agent: drawn as Claude Code draws');
  assert.equal(nativeActivity('native:codex:t'), activityUx('codex'));
  assert.equal(nativeFamily('claude:own'), null);
  assert.equal(nativeFamily('native:codex:t'), 'codex');
});

test('a long session read page after page stops when the view goes or the window hides, and goes on when it shows again', async () => {
  let release = () => {};
  const reads = setup(
    () => new Promise((r) => (release = () => r(page([turn(`t${reads.length}`, [user(`u${reads.length}`, 'p')])], { more: true })))),
  );
  const v = await render(h(NativeSessionView, { machineId: 'm1', chatId: CHAT }));
  await tick();
  assert.equal(reads.length, 1);
  await v.unmount();
  await settle(async () => release());
  await tick();
  assert.equal(reads.length, 1, 'gone: no next page');

  const shown = setup(
    () =>
      new Promise(
        (r) => (release = () => r(page([turn(`t${shown.length}`, [user(`u${shown.length}`, 'p')])], { more: shown.length < 3 }))),
      ),
  );
  const w = await render(h(NativeSessionView, { machineId: 'm1', chatId: CHAT }));
  await tick();
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  await settle(async () => release());
  await tick();
  assert.equal(shown.length, 1, 'hidden: no next page');
  assert.ok(w.$('[data-turn-slot="t1"]'), 'the page that came is drawn');
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
  window.document.dispatchEvent(new window.Event('visibilitychange') as any);
  await tick();
  assert.equal(shown.length, 2, 'shown again: it goes on');
  await settle(async () => release());
  await tick();
  assert.equal(shown.length, 3);
  await settle(async () => release());
  await tick();
  assert.ok(w.$('[data-turn-slot="t3"]'));
  await w.unmount();

  // a read that fails after its view went says nothing and stops nothing: it is no one's
  let fail = () => {};
  const failed = setup(() => new Promise((_, no) => (fail = () => no(Object.assign(new Error('gone'), { code: 'native_gone' })))));
  const x = await render(h(NativeSessionView, { machineId: 'm1', chatId: CHAT }));
  await tick();
  await x.unmount();
  await settle(async () => fail());
  await tick();
  assert.equal(failed.length, 1, 'and nothing reads it again');
});
