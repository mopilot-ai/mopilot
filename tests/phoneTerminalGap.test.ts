// The phone's terminal across gaps in the connection: read again from what is on screen, one shell never taken for another, and nobody asked to tap Retry for a gap.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
const terminalPath = '../mobile/src/screens/Terminal';
const { Terminal } = await import(terminalPath);
const linkPath = '../mobile/src/macLink';
const { MacLinkProvider } = await import(linkPath);
const useTerminalPath = '../mobile/src/remote/useTerminal';
const { AGAIN_MS, NEW_SHELL, SLOW_MS } = await import(useTerminalPath);

const b64 = (s: string) => Buffer.from(s).toString('base64');
const mounted: any[] = [];
test.afterEach(async () => {
  for (const m of mounted.splice(0)) await act(async () => m.root.unmount()), m.host.remove();
  mock.timers.reset();
});

/** A terminal on a computer whose answers to pty.open the test gives one by one. */
async function terminal() {
  const answers: Array<{ resolve(v: unknown): void; reject(e: unknown): void }> = [];
  const written: string[] = [];
  const s = scripted((method, params) => {
    if (method === 'pty.open') return new Promise((resolve, reject) => answers.push({ resolve, reject }));
    if (method === 'pty.write') return void written.push(params.data);
    return undefined;
  });
  const subscribers = new Set<() => void>();
  const listeners = new Set<(e: any) => void>();
  s.runtime.subscribe = (f: () => void) => (subscribers.add(f), () => subscribers.delete(f));
  s.runtime.onEvent = (f: (e: any) => void) => (listeners.add(f), () => listeners.delete(f));
  s.state.snap = { selectedPair: 'p', generation: 1, phase: 'online', relinks: 0 };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const page = createElement(Terminal, { runtime: s.runtime, chatId: 'c', back: () => {} });
  /** Draws the page with the connection as the person was told of it. */
  const told = async (phase: string) => {
    const state = { phase, selectedPair: 'p', pairs: [{ pairId: 'p', name: 'Mac' }], presence: {}, calm: { line: null, chip: null } };
    await act(async () => root.render(createElement(MacLinkProvider, { state }, page)));
    await flush();
  };
  await told('online');
  const opens = () => s.calls.filter((c) => c[0] === 'pty.open').map((c) => c[1]);
  const answer = async (value: unknown) => {
    const last = answers.at(-1)!;
    await act(async () => (value instanceof Error ? last.reject(value) : last.resolve(value)));
    await flush();
  };
  return {
    host,
    opens,
    written,
    answer,
    told,
    calls: s.calls,
    text: () => host.textContent!,
    /** The connection was away for a moment nobody was told of. */
    gap: async () => {
      s.state.snap = { ...s.state.snap, relinks: s.state.snap.relinks + 1 };
      await act(async () => subscribers.forEach((f) => f()));
      await flush();
    },
    says: async (at: number, words: string) => {
      const stream = opens()[0].stream;
      await act(async () => listeners.forEach((f) => f({ ev: 'pty.data', stream, at, data: b64(words) })));
      await flush();
    },
    exits: async () => {
      const stream = opens()[0].stream;
      await act(async () => listeners.forEach((f) => f({ ev: 'pty.exit', stream, exitCode: 0 })));
      await flush();
    },
    type: async (key: string) => {
      const button = host.querySelector(`button[aria-label="${key}"]`) as HTMLButtonElement;
      assert.ok(button, `${key} can be pressed`);
      await act(async () => button.click());
      await flush();
    },
    leave: async () => {
      await act(async () => root.unmount());
      await flush();
    },
  };
}
const fresh = { resumed: false, at: 0, truncated: false };
const resumed = { resumed: true, truncated: false };

test('a gap while the computer asks to allow the terminal asks for nothing twice; once it is open what went by is read', async () => {
  const t = await terminal();
  await t.gap();
  assert.equal(t.opens().length, 1);
  assert.match(t.text(), /approve it there/);
  await t.answer(fresh);
  assert.equal(t.opens().length, 2, 'what the shell said meanwhile may be lost');
  await t.answer(resumed);
  assert.doesNotMatch(t.text(), /Opening|Retry/);
});

test('an open whose answer the gap took is asked for again by itself', async () => {
  const t = await terminal();
  await t.gap();
  await t.answer(new Error('Connection closed'));
  assert.equal(t.opens().length, 2);
  assert.doesNotMatch(t.text(), /Retry/);
  await t.answer(fresh);
  assert.match(t.text(), /No output yet/);
});

test('after a gap the terminal stays on screen and is read again from what it shows, in order with what comes meanwhile', async () => {
  const t = await terminal();
  await t.answer(fresh);
  await t.says(0, 'one ');
  await t.gap();
  assert.deepEqual(
    t.opens().map((o) => o.from),
    [undefined, 4],
  );
  await t.says(8, 'three ');
  assert.doesNotMatch(t.text(), /three/, 'later output waits for the part before it');
  await t.says(4, 'two ');
  await t.answer(resumed);
  // the computer sends what is missing first, so the part that came too early comes again
  await t.says(8, 'three ');
  assert.match(t.text(), /one two three /);
  assert.doesNotMatch(t.text(), /Opening|Retry/);
});

test('a reading that fails leaves the terminal in use and is tried again; only the last failure is told', async () => {
  const t = await terminal();
  await t.answer(fresh);
  await t.says(0, 'one ');
  mock.timers.enable({ apis: ['setTimeout'] });
  await t.gap();
  for (const wait of AGAIN_MS) {
    await t.answer(new Error('Request timed out'));
    assert.doesNotMatch(t.text(), /Retry|reach your computer/);
    const before = t.opens().length;
    await act(async () => mock.timers.tick(wait - 1));
    assert.equal(t.opens().length, before);
    await act(async () => mock.timers.tick(1));
    assert.equal(t.opens().length, before + 1);
  }
  await t.says(4, 'two ');
  await t.answer(new Error('Request timed out'));
  assert.match(t.text(), /one two /, 'what arrived is shown');
  assert.match(t.text(), /Retry/);
});

test('output that skipped ahead waits for the reading that is already planned', async () => {
  const t = await terminal();
  await t.answer(fresh);
  await t.says(0, 'one ');
  mock.timers.enable({ apis: ['setTimeout'] });
  await t.gap();
  await t.answer(new Error('Request timed out'));
  await t.says(9, 'far ahead');
  assert.equal(t.opens().length, 2);
  await act(async () => mock.timers.tick(AGAIN_MS[0]!));
  assert.equal(t.opens().length, 3);
});

test('the computer’s no is told at once', async () => {
  const t = await terminal();
  await t.answer(fresh);
  await t.gap();
  await t.answer(Object.assign(new Error('Mirroring is off for this device on this Mac.'), { code: 'forbidden' }));
  assert.match(t.text(), /Mirroring is off/);
  assert.match(t.text(), /Retry/);
});

test('a new shell after a gap goes on under what the old one said, and never runs what was typed for the old one', async () => {
  const t = await terminal();
  await t.answer(fresh);
  await t.says(0, 'a long line of the old shell');
  await t.gap();
  await t.type('Tab');
  assert.deepEqual(t.written, [], 'nobody knows yet which shell would get it');
  await t.answer(fresh);
  await flush();
  assert.deepEqual(t.written, []);
  assert.ok(t.text().includes(NEW_SHELL));
  await t.says(0, 'new');
  assert.match(t.text(), /a long line of the old shell\s*new/);
  await t.type('Tab');
  assert.deepEqual(t.written, ['\t']);
});

test('what is typed while the same shell is read again goes to it afterwards', async () => {
  const t = await terminal();
  await t.answer(fresh);
  await t.says(0, 'one ');
  await t.gap();
  await t.type('Tab');
  assert.deepEqual(t.written, []);
  await t.answer(resumed);
  await flush();
  assert.deepEqual(t.written, ['\t']);
});

test('a terminal that ended is not opened again by a gap', async () => {
  const t = await terminal();
  await t.answer(fresh);
  await t.exits();
  await t.gap();
  assert.equal(t.opens().length, 1);
  assert.match(t.text(), /ended with code 0/);
});

test('a reading that takes long says what the computer may be asking', async () => {
  const t = await terminal();
  await t.answer(fresh);
  mock.timers.enable({ apis: ['setTimeout'] });
  await t.gap();
  assert.doesNotMatch(t.text(), /approve it there/);
  await act(async () => mock.timers.tick(SLOW_MS));
  assert.match(t.text(), /approve it there/);
  assert.ok(t.host.querySelector('button[aria-label="Tab"]'), 'the line being typed stays');
  await t.answer(resumed);
  assert.doesNotMatch(t.text(), /approve it there/);
});

test('leaving ends the readings that were still planned or out', async () => {
  const t = await terminal();
  await t.answer(fresh);
  mock.timers.enable({ apis: ['setTimeout'] });
  await t.gap();
  await t.answer(new Error('Request timed out'));
  await t.leave();
  mock.timers.tick(AGAIN_MS[0]!);
  assert.equal(t.opens().length, 2);
  mock.timers.reset();
  const u = await terminal();
  await u.answer(fresh);
  await u.gap();
  await u.type('Tab');
  await u.leave();
  await u.answer(resumed);
  assert.deepEqual(u.written, [], 'a key for a terminal that is closed is dropped');
  const v = await terminal();
  await v.leave();
  await v.answer(new Error('Request timed out'));
  assert.equal(v.opens().length, 1);
});

test('while the computer is away the terminal says it goes on later: no approval is asked for, no error and no Retry, and nothing can be typed', async () => {
  const t = await terminal();
  assert.match(t.text(), /approve it there/);
  await t.told('offline');
  assert.match(t.text(), /The terminal goes on when the connection is back\./);
  assert.doesNotMatch(t.text(), /approve it there/, 'nobody can approve it there now');
  await t.answer(new Error('Request timed out'));
  assert.doesNotMatch(t.text(), /Retry|timed out|reach your computer/, 'one cause is said, not two');
  await t.told('online');
  assert.match(t.text(), /Retry/, 'what failed is said once the computer is there');
  assert.doesNotMatch(t.text(), /goes on when/);
  // an open one keeps what is on it
  const u = await terminal();
  await u.answer(fresh);
  await u.says(0, 'one ');
  await u.told('offline');
  assert.match(u.text(), /goes on when the connection is back\.\s*one /);
  assert.equal((u.host.querySelector('button[aria-label="Tab"]') as HTMLButtonElement).disabled, true);
});
