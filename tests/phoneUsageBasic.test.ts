// A basic harness's plan on the usage read the menu bar and the phone share (electron/remote/usage.cjs): its reader's windows, a limit's reset, and its own name.
import './support/phone/register.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const usagePath = '../mobile/src/remote/usage.ts';
const { parseUsage } = await import(usagePath);
const { useFakeClock } = await import('./support/ports/clock.ts');
const require = createRequire(import.meta.url);
const { readPhoneUsage } = require('../electron/remote/usage.cjs');
const at = Date.now();
const window = { label: '5h', usedPercent: 62, resetsAt: at / 1000 + 3600, at, stale: false };

function world() {
  const accounts: any[] = [{ harness: 'acp', account: 'gemini', billing: 'harness', status: 'ok' }];
  const live = { identity: { instances: (h?: string) => accounts.filter((a) => !h || h === a.harness) } };
  return { live, claude: {}, accounts };
}

test("a basic harness with a plan reader reports its windows, its limit's reset and its own name; one without stays unsupported", async () => {
  const w = world();
  const gemini = w.accounts.find((a) => a.harness === 'acp');
  Object.assign(gemini, { provider: { label: 'Gemini' }, label: null });
  const read = { windows: [{ label: 'Daily', usedPercent: 25, resetsAt: window.resetsAt }], at };
  const asked: unknown[][] = [];
  const service: any = {
    readable: () => ['gemini'],
    refresh: async (...a: unknown[]) => (asked.push(a), read),
    payload: () => ({ usage: {} }),
  };
  const live = { ...w.live, basicUsage: service };
  const row = async () => parseUsage(await readPhoneUsage(live, w.claude, at, 'background')).find((a: any) => a.harness === 'acp');
  const first = await row();
  assert.deepEqual([first.label, first.state, first.windows[0].usedPercent, first.windows[0].stale], ['Gemini', 'available', 25, false]);
  assert.deepEqual(asked, [['gemini', 'background']]);
  // a turn that ran into the limit says so, with its reset, though no window is full
  service.refresh = async () => ({ ...read, limitedUntil: at + 60_000 });
  assert.deepEqual(
    (await row()).windows.map((x: any) => [x.label, x.usedPercent]),
    [
      ['Daily', 25],
      ['Limit', 100],
    ],
  );
  service.refresh = async () => ({ windows: [{ label: 'Daily', usedPercent: 100, resetsAt: null }], at, limitedUntil: at + 60_000 });
  assert.equal((await row()).windows.length, 1);
  // a failed read keeps what was last read; nothing read at all is unavailable
  service.refresh = async () => Promise.reject(new Error('offline'));
  service.payload = () => ({ usage: { gemini: read } });
  assert.equal((await row()).state, 'available');
  service.payload = () => ({ usage: {} });
  assert.equal((await row()).state, 'unavailable');
  service.refresh = async () => null;
  assert.equal((await row()).state, 'unavailable');
  service.readable = () => [];
  assert.equal((await row()).state, 'unsupported');
});

test('a harness that is off or signed out has no reader run', async () => {
  const w = world();
  const service = { readable: () => assert.fail('read'), refresh: () => assert.fail('read') };
  const live = { ...w.live, basicUsage: service };
  const state = async () => (await readPhoneUsage(live, w.claude, at, 'surface')).accounts[0].state;
  w.accounts[0].status = 'unavailable';
  assert.equal(await state(), 'unavailable');
  w.accounts[0].status = 'signedOut';
  assert.equal(await state(), 'signin');
});

test('a reader that takes too long does not hold up the read: what is known is shown', async (tc) => {
  const clock = useFakeClock(tc, at);
  const w = world();
  const service = {
    readable: () => ['gemini'],
    refresh: () => new Promise(() => {}),
    payload: () => ({ usage: { gemini: { windows: [window], at } } }),
  };
  const pending = readPhoneUsage({ ...w.live, basicUsage: service }, w.claude, at, 'now');
  await new Promise((r) => setImmediate(r));
  clock.advance(5_000);
  assert.equal((await pending).accounts[0].state, 'available');
  assert.equal(clock.pending, 0);
});
