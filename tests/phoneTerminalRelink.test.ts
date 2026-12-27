// The terminal through gaps in the connection (mobile/src/remote/useTerminal.ts, screens/Terminal.tsx): a read again keeps the screen and the typed line, asks for what is missing, and tells of a new shell, a refusal or a failure only when there is one.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click, inputText } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
const terminalPath = '../mobile/src/screens/Terminal';
const useTerminalPath = '../mobile/src/remote/useTerminal';
const { Terminal } = await import(terminalPath);
const { AGAIN_MS, SLOW_MS, CUT, NEW_SHELL } = await import(useTerminalPath);

const b64 = (s: string) => Buffer.from(s).toString('base64');
const mounted: any[] = [];
test.afterEach(async () => {
  mock.timers.reset();
  for (const m of mounted.splice(0)) await act(async () => m.root.unmount()), m.host.remove();
});
const OPENED = { resumed: true, at: 0, truncated: false };

function live(handler: (m: string, p: any) => unknown) {
  const s = scripted(handler);
  const events = new Set<(e: any) => void>();
  const subscribers = new Set<() => void>();
  s.runtime.onEvent = (f: (e: any) => void) => (events.add(f), () => events.delete(f));
  s.runtime.subscribe = (f: () => void) => (subscribers.add(f), () => subscribers.delete(f));
  const send = async (e: any) => {
    await act(async () => events.forEach((f) => f(e)));
    await flush();
  };
  let relinks = 0;
  const relink = async () => {
    s.state.snap = { ...s.state.snap, relinks: ++relinks };
    await act(async () => subscribers.forEach((f) => f()));
    await flush();
  };
  const told = async (phase: string) => {
    s.state.snap = { ...s.state.snap, phase };
    await act(async () => subscribers.forEach((f) => f()));
    await flush();
  };
  return { ...s, send, relink, told, subscribers };
}
async function mount(runtime: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(createElement(Terminal, { runtime, chatId: 'c', back: () => {} })));
  await flush();
  return { host, root };
}
const opens = (calls: any[]) => calls.filter((c) => c[0] === 'pty.open').map((c) => c[1]);
const methods = (calls: any[]) => calls.map((c) => c[0]);
const input = (host: HTMLElement) => host.querySelector<HTMLInputElement>('input[placeholder="Type a command"]');
const has = (host: HTMLElement, re: RegExp) => assert.match(host.textContent!, re);
const hasNot = (host: HTMLElement, re: RegExp) => assert.doesNotMatch(host.textContent!, re);

test('after a quiet gap the chat is followed again and the terminal is read again from what is on screen, with its text and the typed line in place', async () => {
  const t = live((m) => (m === 'pty.open' ? OPENED : undefined));
  const { host } = await mount(t.runtime);
  const stream = opens(t.calls)[0].stream;
  await t.send({ ev: 'pty.data', stream, at: 0, data: b64('abc') });
  await inputText('Type a command', 'git sta');
  const before = t.calls.length;
  await t.relink();
  assert.deepEqual(methods(t.calls.slice(before)), ['chat.follow', 'pty.open']);
  assert.deepEqual(
    opens(t.calls).map((o) => [o.stream, o.from]),
    [
      [stream, undefined],
      [stream, 3],
    ],
    'the same stream, from the bytes the screen has',
  );
  has(host, /abc/);
  hasNot(host, /Opening/);
  assert.equal(input(host)!.value, 'git sta', 'the line being typed stays');
  await t.send({ ev: 'pty.data', stream, at: 3, data: b64('def') });
  has(host, /abcdef/);
});

test('after an outage the person was told of the terminal is read again in place too, once the computer is back; one that ended is left as it is', async () => {
  const t = live((m) => (m === 'pty.open' ? OPENED : undefined));
  const { host } = await mount(t.runtime);
  const stream = opens(t.calls)[0].stream;
  await t.send({ ev: 'pty.data', stream, at: 0, data: b64('bye') });
  await t.told('offline');
  await t.relink();
  assert.equal(opens(t.calls).length, 1, 'nothing is asked while the computer is away');
  has(host, /bye/);
  await t.told('online');
  assert.equal(opens(t.calls).length, 2);
  await t.send({ ev: 'pty.exit', stream: opens(t.calls)[1].stream, at: 3, exitCode: 0 });
  await t.relink();
  assert.equal(opens(t.calls).length, 2, 'asking would start another shell');
  has(host, /ended with code 0/);
});

test('a shell that is gone is replaced under the old text, says so, and what was typed for the old one is not run by the new', async () => {
  let answer: any = OPENED;
  const t = live((m) => (m === 'pty.open' ? answer : undefined));
  const { host } = await mount(t.runtime);
  const stream = opens(t.calls)[0].stream;
  await t.send({ ev: 'pty.data', stream, at: 0, data: b64('old') });
  answer = { resumed: false, at: 0, truncated: false };
  await t.relink();
  has(host, /old/);
  has(host, new RegExp(NEW_SHELL));
  assert.equal(opens(t.calls).at(-1).from, 3, 'the question was asked from what the old shell had sent');
  answer = OPENED;
  await t.relink();
  assert.equal(opens(t.calls).at(-1).from, undefined, 'the new shell has sent nothing yet');
  await t.send({ ev: 'pty.data', stream, at: 0, data: b64('new') });
  has(host, /old\s+new/);
  await click('Esc');
  assert.deepEqual(
    t.calls.filter((c) => c[0] === 'pty.write').map((c) => c[1].data),
    ['\u001b'],
    'a key typed for the new shell reaches it',
  );
  answer = { resumed: true, at: 0, truncated: true };
  await t.relink();
  has(host, new RegExp(CUT));
  hasNot(host, new RegExp(NEW_SHELL));
});

test('keys typed while the terminal is being read again wait for the answer and go to the shell that answered', async () => {
  let release: (v: unknown) => void = () => {};
  let hold = false;
  const t = live((m) => (m === 'pty.open' ? (hold ? new Promise((r) => (release = r)) : OPENED) : undefined));
  const { host } = await mount(t.runtime);
  hold = true;
  await t.relink();
  await click('Esc');
  assert.equal(t.calls.filter((c) => c[0] === 'pty.write').length, 0, 'nobody knows yet which shell will get it');
  await act(async () => release(OPENED));
  await flush();
  assert.equal(t.calls.filter((c) => c[0] === 'pty.write').length, 1);
  hasNot(host, /Opening/);
});

test('a key typed for a shell that ended before it was sent is dropped', async () => {
  let release: (v: unknown) => void = () => {};
  let hold = false;
  const t = live((m) => (m === 'pty.open' ? (hold ? new Promise((r) => (release = r)) : OPENED) : undefined));
  await mount(t.runtime);
  hold = true;
  await t.relink();
  await click('Esc');
  await act(async () => release({ resumed: false, at: 0, truncated: false }));
  await flush();
  assert.equal(t.calls.filter((c) => c[0] === 'pty.write').length, 0, 'the new shell may be in another folder');
});

test('an answer that is slow is waited for in the open, but not a fast one', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let release: (v: unknown) => void = () => {};
  const t = live((m) => (m === 'pty.open' ? new Promise((r) => (release = r)) : undefined));
  const { host } = await mount(t.runtime);
  has(host, /approve it there/);
  await act(async () => release(OPENED));
  await flush();
  hasNot(host, /approve it there/);
  await t.relink();
  hasNot(host, /approve it there/);
  mock.timers.tick(SLOW_MS - 1);
  await flush();
  hasNot(host, /approve it there/);
  mock.timers.tick(1);
  await flush();
  has(host, /approve it there/);
  await act(async () => release(OPENED));
  await flush();
  hasNot(host, /approve it there/);
});

test('a read again that fails is asked again after 2, 4 and 8 seconds with the screen in place, then the person is told', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  assert.deepEqual(AGAIN_MS, [2000, 4000, 8000]);
  let down = false;
  const t = live((m) => {
    if (m !== 'pty.open') return undefined;
    if (down) throw new Error('Connection closed');
    return OPENED;
  });
  const { host } = await mount(t.runtime);
  const stream = opens(t.calls)[0].stream;
  await t.send({ ev: 'pty.data', stream, at: 0, data: b64('abc') });
  down = true;
  await t.relink();
  assert.equal(opens(t.calls).length, 2);
  hasNot(host, /could not be reached|Retry/i);
  for (const [i, wait] of AGAIN_MS.entries()) {
    mock.timers.tick(wait - 1);
    await flush();
    assert.equal(opens(t.calls).length, i + 2, `not before ${wait} ms`);
    mock.timers.tick(1);
    await flush();
    assert.equal(opens(t.calls).length, i + 3);
  }
  assert.ok(host.querySelector('button[aria-label="Retry"]'), 'after the last wait the person is told');
  has(host, /abc/);
  down = false;
  await click('Retry');
  hasNot(host, /Retry/);
  assert.equal(input(host) !== null, true);
});

test('the computer saying no to a read again is shown at once, without asking again', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let refuse = false;
  const t = live((m) => {
    if (m !== 'pty.open') return undefined;
    if (refuse) throw Object.assign(new Error('The terminal is off for this phone.'), { code: 'TERMINAL_OFF' });
    return OPENED;
  });
  const { host } = await mount(t.runtime);
  refuse = true;
  await t.relink();
  has(host, /The terminal is off for this phone/);
  assert.ok(host.querySelector('button[aria-label="Retry"]'));
  mock.timers.tick(30_000);
  await flush();
  assert.equal(opens(t.calls).length, 2);
});

test('a gap while a read again is out asks once more when it answers, and a failure after such a gap asks at once', async () => {
  const settle: Array<(v: unknown, fail?: boolean) => void> = [];
  let hold = false;
  const t = live((m) =>
    m === 'pty.open' ? (hold ? new Promise((res, rej) => settle.push((v, fail) => (fail ? rej(v) : res(v)))) : OPENED) : undefined,
  );
  await mount(t.runtime);
  hold = true;
  await t.relink();
  assert.equal(opens(t.calls).length, 2);
  await t.relink();
  assert.equal(opens(t.calls).length, 2, 'one is out: it is asked again when it answers');
  await act(async () => settle[0](OPENED));
  await flush();
  assert.equal(opens(t.calls).length, 3);
  await t.relink();
  await act(async () => settle[1](new Error('Connection closed'), true));
  await flush();
  assert.equal(opens(t.calls).length, 4, 'a gap took the answer with it');
});

test('a first open that fails after a gap is asked again at once, and one that is refused is not', async () => {
  const settle: Array<(v: unknown, fail?: boolean) => void> = [];
  const t = live((m) => (m === 'pty.open' ? new Promise((res, rej) => settle.push((v, fail) => (fail ? rej(v) : res(v)))) : undefined));
  const { host } = await mount(t.runtime);
  await t.relink();
  assert.equal(opens(t.calls).length, 1, 'the first open is out');
  await act(async () => settle[0](new Error('Connection closed'), true));
  await flush();
  assert.equal(opens(t.calls).length, 2);
  await act(async () => settle[1](Object.assign(new Error('No terminal for you.'), { code: 'NOPE' }), true));
  await flush();
  has(host, /No terminal for you/);
  assert.equal(opens(t.calls).length, 2);
});

test('an answer to an open that was replaced is ignored, and leaving the screen cancels the wait to ask again', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const settle: Array<(v: unknown, fail?: boolean) => void> = [];
  let mode = 'ok';
  const t = live((m) => {
    if (m !== 'pty.open') return undefined;
    if (mode === 'ok') return OPENED;
    if (mode === 'fail') throw new Error('Connection closed');
    return new Promise((res, rej) => settle.push((v, fail) => (fail ? rej(v) : res(v))));
  });
  const { root } = await mount(t.runtime);
  mode = 'hang';
  await t.relink();
  const first = settle.length - 1;
  await click('Retry').catch(() => undefined);
  await t.relink();
  await act(async () => settle[first](new Error('Connection closed'), true));
  await act(async () => settle[first](OPENED));
  await flush();
  mode = 'fail';
  await act(async () => settle.at(-1)!(new Error('Connection closed'), true));
  await flush();
  const asked = opens(t.calls).length;
  await act(async () => root.unmount());
  mock.timers.tick(60_000);
  await flush();
  assert.equal(opens(t.calls).length, asked, 'a screen that left asks nothing');
});

test('a key that fails to send says so, and the next one that goes through clears it', async () => {
  let fail = true;
  const t = live((m) => {
    if (m === 'pty.write' && fail) throw new Error('Computer is offline');
    return m === 'pty.open' ? OPENED : undefined;
  });
  const { host } = await mount(t.runtime);
  await click('Esc');
  has(host, /offline or asleep/);
  fail = false;
  await click('Esc');
  hasNot(host, /offline or asleep/);
});

test('the terminal is closed on leaving and what is still queued is not sent to it', async () => {
  let release: (v: unknown) => void = () => {};
  let hold = false;
  const t = live((m) => (m === 'pty.open' ? (hold ? new Promise((r) => (release = r)) : OPENED) : undefined));
  const { root } = await mount(t.runtime);
  hold = true;
  await t.relink();
  await click('Esc');
  await act(async () => root.unmount());
  await act(async () => release(OPENED));
  await flush();
  assert.equal(t.calls.filter((c) => c[0] === 'pty.write').length, 0);
  assert.equal(t.calls.filter((c) => c[0] === 'pty.close').length, 1);
});

test('an answer that says nothing opens a plain terminal, and a resize or close the computer cannot take is let go', async () => {
  const t = live((m) => {
    if (m === 'pty.resize' || m === 'pty.close') throw new Error('Connection closed');
    return undefined;
  });
  const { host, root } = await mount(t.runtime);
  has(host, /No output yet/);
  hasNot(host, new RegExp(CUT));
  await t.relink();
  has(host, /No output yet/);
  await act(async () => root.unmount());
  await flush();
  assert.deepEqual(
    t.calls.filter((c) => c[0] === 'pty.resize' || c[0] === 'pty.close').map((c) => c[0]),
    ['pty.resize', 'pty.close'],
  );
});

test('leaving for another computer closes the terminal on the one it runs on', async () => {
  const t = live((m) => (m === 'pty.open' ? OPENED : undefined));
  t.state.snap = { ...t.state.snap, selectedPair: 'p' };
  const closed: unknown[] = [];
  const { request } = t.runtime;
  t.runtime.request = (method: string, params: unknown, pair?: string) => {
    if (method === 'pty.close') closed.push(pair);
    return request(method, params);
  };
  const { root } = await mount(t.runtime);
  t.state.snap = { ...t.state.snap, selectedPair: 'q', generation: 2 };
  await act(async () => root.unmount());
  assert.deepEqual(closed, ['p']);
  // opened before any computer was named: the close goes where a request without a name goes
  t.state.snap = { ...t.state.snap, selectedPair: null };
  const unnamed = await mount(t.runtime);
  await act(async () => unnamed.root.unmount());
  assert.deepEqual(closed, ['p', undefined]);
});
