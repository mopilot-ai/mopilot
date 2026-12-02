// The IPC of native sessions (electron/app/ipc/hostNative.cjs, #5576 Phase 4): each window says which machines it shows, a window that closes shows none, the windows hear every change, Try again and a read go through the Host IPC's handler, and the machines service tells it of registry changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useFakeClock } from './support/ports/clock.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { registerHostNative, registeredBy } = require('../electron/app/ipc/hostNative.cjs');
const { recentIgnored, clearIgnored } = require('../electron/ignored.cjs');

function rig(flag = true) {
  const handlers = new Map<string, (...a: any[]) => any>();
  const own = new Map<string, (...a: any[]) => any>();
  const broadcasts: any[] = [];
  const dialled: string[] = [];
  const machines = [
    { id: 'm1', status: 'online' },
    { id: 'm2', status: 'online' },
  ];
  const deps: any = { broadcastAll: (channel: string, payload: unknown) => broadcasts.push([channel, payload]), live: {} };
  const sessions = registerHostNative({
    ipcMain: { handle: (c: string, f: any) => handlers.set(c, f) },
    handle: (c: string, f: any) => own.set(c, f),
    allowed: () => true,
    flagOn: () => flag,
    deps,
    service: () => ({
      list: () => ({ machines }),
      session: async (id: string) => {
        dialled.push(id);
        if (id === 'm2') throw new Error('m2 cannot be reached');
        return {
          close: () => undefined,
          call: async (method: string) => {
            if (method === 'host.hello')
              return {
                protocol: { minor: 1, floor: 1 },
                features: ['chatList', 'chatEvents', 'nativeList', 'nativeEvents', 'nativeRead'],
                capabilities: {},
                moved: [],
              };
            if (method === 'host.chats.watch') return { watching: true, at: 0, generation: 'g' };
            if (method === 'host.native.read') return { items: [{ t: 'user', turnId: 't1', text: 'hi' }], end: 'e' };
            return { chats: [], at: 0, generation: 'g' };
          },
        };
      },
    }),
  });
  return { handlers, own, broadcasts, dialled, deps, sessions, machines };
}

test('registered by hostLists, it names its channels; a window that shows a machine dials it, and closing the window stops it', async (t) => {
  const clock = useFakeClock(t, 0);
  assert.equal(registeredBy, 'hostLists');
  const r = rig();
  assert.deepEqual([...r.handlers.keys()], ['host:nativeIndex']);
  assert.deepEqual([...r.own.keys()], ['host:nativeShown', 'host:nativeRetry', 'host:nativeRead']);
  assert.equal(r.deps.live.hostNative, r.sessions, 'the machines service tells it of registry changes');
  let destroyed = () => {};
  let heard = 0;
  const sender = { on: (e: string, f: () => void) => e === 'destroyed' && ((destroyed = f), heard++) };
  await r.own.get('host:nativeShown')!.call({ sender }, ['m1']);
  await r.own.get('host:nativeShown')!.call({ sender }, ['m1']);
  assert.equal(heard, 1, "a window's closing is heard once");
  await waitFor(() => r.handlers.get('host:nativeIndex')!()[0]?.state === 'ready', 'the list');
  clock.advance(200);
  assert.deepEqual(r.broadcasts.at(-1), ['host:nativeIndex', r.sessions.snapshot()]);
  destroyed();
  assert.equal(r.handlers.get('host:nativeIndex')!()[0].state, 'stale', 'a closed window shows nothing');
  // an event with no window (a test, a tool) shows nothing for anyone
  await r.own.get('host:nativeShown')!.call({}, []);
  // the turns are the core translator's (nativeTranscript.cjs)
  const read = await r.own.get('host:nativeRead')!('m1', 'native:claude:s1');
  assert.deepEqual(
    read.turns.map((turn: any) => [turn.id, turn.items[0].type]),
    [['t1', 'userMessage']],
  );
  // a machine that cannot be reached is reported, not thrown
  clearIgnored();
  await r.own.get('host:nativeShown')!.call({ sender }, ['m2']);
  await waitFor(() => r.handlers.get('host:nativeIndex')!().find((e: any) => e.machineId === 'm2')?.state === 'failed', 'm2 to fail');
  assert.match(JSON.stringify(recentIgnored()), /sessions started outside MoPilot/);
  r.own.get('host:nativeRetry')!('m1');
  r.machines[0].status = 'offline';
  r.deps.live.hostNative.sync();
  r.sessions.dispose();
});

test('with the flag off the window shows nothing and a read is refused', async (t) => {
  useFakeClock(t, 0);
  const r = rig(false);
  await r.own.get('host:nativeShown')!.call({ sender: { on: () => undefined } }, ['m1']);
  assert.deepEqual(r.handlers.get('host:nativeIndex')!(), []);
  assert.deepEqual(r.dialled, []);
  await assert.rejects(r.own.get('host:nativeRead')!('m1', 'native:claude:s1'), { code: 'not_allowed' });
});

test('the flag is the app flag hosts.nativeSessions (off by default); without main live services nothing is published', () => {
  const sessions = registerHostNative({
    ipcMain: { handle: () => undefined },
    handle: () => undefined,
    allowed: () => true,
    service: () => assert.fail('never asked'),
  });
  sessions.show('w', ['m1']);
  assert.deepEqual(sessions.snapshot(), []);
  sessions.dispose();
});

test('a window that loads its page again or whose page dies shows nothing until its page says again', async (t) => {
  const clock = useFakeClock(t, 0);
  const r = rig();
  const on = new Map<string, (...a: any[]) => void>();
  const sender = { on: (e: string, f: (...a: any[]) => void) => on.set(e, f) };
  const state = () => r.handlers.get('host:nativeIndex')!().find((e: any) => e.machineId === 'm1')?.state;
  const show = async () => {
    await r.own.get('host:nativeShown')!.call({ sender }, ['m1']);
    await waitFor(() => state() === 'ready', 'm1 shown');
    clock.advance(200);
  };
  await show();
  on.get('did-start-navigation')!({ isMainFrame: true, isSameDocument: true });
  on.get('did-start-navigation')!({ isMainFrame: false, isSameDocument: false });
  on.get('did-start-navigation')!(undefined);
  assert.equal(state(), 'ready', 'an in-page or frame navigation keeps it');
  on.get('did-start-navigation')!({ isMainFrame: true, isSameDocument: false });
  assert.equal(state(), 'stale', 'a reload shows nothing');
  await show();
  on.get('render-process-gone')!({}, { reason: 'crashed' });
  assert.equal(state(), 'stale', 'a page that died shows nothing');
  r.sessions.dispose();
});
