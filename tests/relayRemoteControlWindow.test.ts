// MoPilot's Remote Control in the window (src/session/harness/relayRemoteControl.ts): Mobile Remote's settings read while an ACP chat
// shows the switch and again on a timer, a press that turns the relay on or off, a failure said in a toast, and an older read never
// overwriting a newer press.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { act, createElement as h } from 'react';
import { mount } from './support/composer-kit.ts';
import { fakeStore } from './support/shell-panels-kit.ts';
import { stubStore } from './support/stubs.ts';
import { useFakeNative } from './support/ports/native.ts';

const store = fakeStore({});
stubStore(store.exports);
const state = (extra: object = {}) => ({ visible: true, signedIn: true, enabled: false, devices: [], ...extra });
let reads: Array<() => Promise<any>>;
let sets: Array<() => Promise<any>>;
let polls: Array<{ key: string; ms: number; run: () => void; stopped: boolean }>;
/** Install the bridge the hook reads; the file's own queues supply each answer. */
const install = (t: { after: (fn: () => void) => void }) =>
  useFakeNative(t, {
    remoteSettings: {
      state: () => reads.shift()!(),
      setEnabled: (_on: boolean) => sets.shift()!(),
    },
  });
mock.module('../src/lib/visiblePoll.ts', {
  namedExports: {
    visiblePoll: (key: string, ms: number, run: () => void) => {
      const p = { key, ms, run, stopped: false };
      polls.push(p);
      return () => void (p.stopped = true);
    },
  },
});
const { useRelayRemoteControl, setRelayRemoteControl } = await import('../src/session/harness/relayRemoteControl.ts');

let seen: any;
const Probe = ({ active }: { active: boolean }) => ((seen = useRelayRemoteControl(active)), null);
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 5))));
beforeEach(() => {
  reads = [];
  sets = [];
  polls = [];
  store.calls.length = 0;
});

test('nothing is read or polled while no ACP chat shows it; one that does reads at once and again on the timer, and stops with it', async (t) => {
  install(t);
  const m = await mount(h(Probe, { active: false }));
  assert.equal(seen, null);
  assert.equal(polls.length, 0);
  reads.push(
    async () => state({ enabled: true }),
    async () => state({ enabled: false }),
  );
  await m.render(h(Probe, { active: true }));
  await settle();
  assert.equal((seen as any)?.enabled, true);
  assert.equal(polls.length, 1);
  assert.equal(polls[0].key, 'relay-remote-control');
  polls[0].run();
  await settle();
  assert.equal((seen as any)?.enabled, false);
  await m.render(h(Probe, { active: false }));
  assert.equal(polls[0].stopped, true);
  await m.unmount();
});

test('a failed read keeps the last answer, and a press enables the relay and shows what main answers', async (t) => {
  install(t);
  // the switch was off when the previous test finished: a failed read leaves it as it was
  reads.push(async () => {
    throw new Error('no window');
  });
  const m = await mount(h(Probe, { active: true }));
  await settle();
  assert.equal((seen as any)?.enabled, false);
  sets.push(async () => undefined);
  reads.push(async () => state({ enabled: true }));
  await act(async () => setRelayRemoteControl(true));
  assert.equal((seen as any)?.enabled, true);
  sets.push(async () => undefined);
  reads.push(async () => state({ visible: false }));
  await act(async () => setRelayRemoteControl(false));
  assert.equal((seen as any)?.visible, false);
  await m.unmount();
});

test('a press that main refuses is a toast and leaves the last state alone', async (t) => {
  install(t);
  reads.push(async () => state({ enabled: true }));
  const m = await mount(h(Probe, { active: true }));
  await settle();
  sets.push(async () => Promise.reject(new Error('Sign in to MoPilot first')));
  await act(async () => setRelayRemoteControl(false));
  assert.equal((seen as any)?.enabled, true);
  assert.deepEqual(store.calls.at(-1), ['toast', "Couldn't turn off Remote Control: Sign in to MoPilot first", 'error']);
  sets.push(async () => Promise.reject(new Error('disk is read-only')));
  await act(async () => setRelayRemoteControl(true));
  assert.match(String(store.calls.at(-1)![1]), /Couldn't turn on Remote Control/);
  await m.unmount();
});

test('a read that began before a press never overwrites it', async (t) => {
  install(t);
  reads.push(async () => state({ enabled: false }));
  const m = await mount(h(Probe, { active: true }));
  await settle();
  let slow: (v: any) => void = () => undefined;
  reads.push(() => new Promise((r) => (slow = r)));
  polls.at(-1)!.run();
  sets.push(async () => undefined);
  reads.push(async () => state({ enabled: true }));
  await act(async () => setRelayRemoteControl(true));
  slow(state({ enabled: false }));
  await settle();
  assert.equal((seen as any)?.enabled, true);
  await m.unmount();
});
