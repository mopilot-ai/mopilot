// After the message that carries a held agent move is sent, or the Mac stops holding the move, the phone's controls are read again: the pill never stays on "Next message" for a chat that has moved (#6353).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
import { deferred } from './support/async-scenarios';
import './support/phone/register.ts';

const controlsPath = '../mobile/src/remote/useChatControls';
const movingPath = '../mobile/src/remote/useMovingSend';
const clientPath = '../mobile/src/remote/client';
const { useChatControls, moveIn, runningIn } = await import(controlsPath);
const { useMovingSend } = await import(movingPath);
const { ownedRequest } = await import(clientPath);

type Item = { id: string; status: 'queued' | 'sending' | 'failed' };
type Move = 'none' | 'held' | 'settling';

/** A Mac (or Host) holding a move of one chat; `settle` is the move taking effect, which no note row announces. */
function mac(target = 'codex') {
  const st = { harnessId: target, switching: true, over: null as null | (() => unknown) };
  const { runtime, calls } = scripted((method) => {
    if (method === 'machine.hello') return { capabilities: { methods: ['options.get', 'chat.switch'] } };
    if (method === 'harnesses.list') return { harnesses: [{ id: target, label: target }] };
    if (method === 'options.get') {
      if (st.over) return st.over();
      return { models: [], harness: st.harnessId, harnessId: st.harnessId, switching: st.switching };
    }
    return undefined;
  });
  return {
    runtime,
    st,
    reads: () => calls.filter(([m]) => m === 'options.get').length,
    settle: () => void (st.switching = false),
  };
}

let chats = 0;
async function mount(m: ReturnType<typeof mac>, at: Move = 'held') {
  const chatId = `moved-${++chats}`;
  const request = ownedRequest(m.runtime);
  const host = document.createElement('div');
  const root = createRoot(host);
  let settings: any;
  let follow: (id: string) => void = () => {};
  const Probe = ({ queued, move, running, away }: { queued: Item[]; move: Move; running: boolean; away: boolean }) => {
    settings = useChatControls(request, chatId, true, 0, move, running);
    follow = useMovingSend(queued as never, away, settings);
    return null;
  };
  let props = { queued: [] as Item[], move: at, running: false, away: false };
  const set = async (next: Partial<typeof props>) => {
    props = { ...props, ...next };
    await act(async () => root.render(createElement(Probe, props)));
    await flush();
  };
  await set({});
  await flush();
  return {
    set,
    send: async (id: string, status: Item['status'] = 'queued') => {
      // as the chat screen does: the send is followed in the tap, and the outbox lists it with the next render
      await act(async () => follow(id));
      await set({ queued: [{ id, status }] });
    },
    shows: () => [settings.controls?.switching, settings.controls?.sending === true],
    agent: () => settings.controls?.harness?.id,
    unmount: () => act(async () => root.unmount()),
  };
}

for (const target of ['codex', 'claude', 'acp:x'])
  test(`${target}: the sent message that carried the move reads the controls again and the pill follows`, async () => {
    const m = mac(target);
    const v = await mount(m);
    assert.deepEqual(v.shows(), [true, false], 'held');
    await v.send('s1');
    await v.set({ queued: [{ id: 's1', status: 'sending' }] });
    assert.deepEqual(v.shows(), [true, true], 'moving');
    m.settle();
    const before = m.reads();
    await v.set({ queued: [] });
    assert.equal(m.reads(), before + 1, 'read once');
    assert.deepEqual(v.shows(), [false, false]);
    await v.unmount();
  });

test('a send so quick that it is never seen sending is still read after', async () => {
  const m = mac();
  const v = await mount(m);
  await v.send('s2');
  m.settle();
  await v.set({ queued: [] });
  assert.deepEqual(v.shows(), [false, false]);
  await v.unmount();
});

/** Waits in short steps: effects run at the end of each `act`, so one long wait would hold back the next retry. */
const pause = async (ms: number) => {
  for (let at = 0; at < ms; at += 100) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
};

test('"moving" stays until that read lands', async () => {
  const m = mac();
  const v = await mount(m);
  await v.send('s3');
  await v.set({ queued: [{ id: 's3', status: 'sending' }] });
  const read = deferred<unknown>();
  m.st.over = () => read.promise;
  await v.set({ queued: [] });
  assert.deepEqual(v.shows(), [true, true], 'still moving while the read is out');
  await act(async () => read.resolve({ models: [], harnessId: 'codex', harness: 'Codex', switching: false }));
  await flush();
  assert.deepEqual(v.shows(), [false, false]);
  await v.unmount();
});

test('a read after the send that fails is tried again, and the pill follows the one that answers', async () => {
  const m = mac();
  const v = await mount(m);
  await v.send('s6');
  m.settle();
  let failures = 1;
  m.st.over = () => {
    if (failures-- > 0) throw new Error('The computer did not answer.');
    return { models: [], harnessId: 'codex', harness: 'Codex', switching: false };
  };
  await v.set({ queued: [] });
  await pause(700);
  assert.deepEqual(v.shows(), [false, false]);
  await v.unmount();
});

test('reads that keep failing end "moving" after a few tries, and ask no more', async () => {
  const m = mac();
  const v = await mount(m);
  await v.send('s7');
  m.st.over = () => {
    throw new Error('The computer did not answer.');
  };
  const before = m.reads();
  await v.set({ queued: [] });
  await pause(2200);
  assert.equal(v.shows()[1], false);
  assert.equal(m.reads(), before + 3);
  await v.unmount();
});

test('a message that waits for the computer is still followed: delivered later, the controls are read again', async () => {
  const m = mac();
  const v = await mount(m);
  await v.send('s4');
  await v.set({ away: true });
  assert.deepEqual(v.shows(), [true, false], 'waiting is not moving');
  await v.set({ away: false, queued: [{ id: 's4', status: 'sending' }] });
  m.settle();
  await v.set({ queued: [] });
  assert.deepEqual(v.shows(), [false, false]);
  await v.unmount();
});

test('a cancelled message leaves the move held, and says so after the read', async () => {
  const m = mac();
  const v = await mount(m);
  await v.send('s5');
  await v.set({ queued: [{ id: 's5', status: 'failed' }] });
  await v.set({ queued: [] });
  assert.deepEqual(v.shows(), [true, false]);
  await v.unmount();
});

test('the Mac saying it holds no move any more reads the controls, whoever sent the message', async () => {
  const m = mac();
  const v = await mount(m);
  const before = m.reads();
  await v.set({ move: 'held' });
  assert.equal(m.reads(), before, 'still held: nothing to read');
  m.settle();
  await v.set({ move: 'none' });
  assert.equal(m.reads(), before + 1);
  assert.deepEqual(v.shows(), [false, false]);
  await v.unmount();
});

test('while the Mac opens the target the pill keeps the move: a read of the agent being left is not shown', async () => {
  const m = mac();
  const v = await mount(m);
  await v.send('s8');
  await v.set({ queued: [{ id: 's8', status: 'sending' }], move: 'settling' });
  // the Mac's menus meanwhile name the agent being left, holding nothing
  m.st.harnessId = 'claude';
  m.st.switching = false;
  await v.set({ queued: [] });
  assert.deepEqual([v.agent(), ...v.shows()], ['codex', true, true]);
  m.st.harnessId = 'codex';
  await v.set({ move: 'none' });
  assert.deepEqual([v.agent(), ...v.shows()], ['codex', false, false]);
  await v.unmount();
});

test('a switch the Mac could not finish is held again, and the pill says so', async () => {
  // an older Mac does not say it is settling: the hold just goes, then comes back
  const m = mac();
  const v = await mount(m);
  m.st.switching = false;
  await v.set({ move: 'none' });
  assert.equal(v.shows()[0], false);
  m.st.switching = true;
  await v.set({ move: 'held' });
  assert.equal(v.shows()[0], true);
  await v.unmount();
});

test('an older Mac read mid-switch is read once more when the turn ends, and only then', async () => {
  const m = mac();
  const v = await mount(m);
  m.st.harnessId = 'claude';
  m.st.switching = false;
  await v.set({ move: 'none', running: true });
  assert.equal(v.agent(), 'claude');
  m.st.harnessId = 'codex';
  await v.set({ running: false });
  assert.equal(v.agent(), 'codex');
  const after = m.reads();
  await v.set({ running: true });
  await v.set({ running: false });
  assert.equal(m.reads(), after, 'a later turn with no move asks nothing');
  await v.unmount();
});

test('a followed phone is told both the held move and the one being carried out', async () => {
  const { createRequire } = await import('node:module');
  const { viewOf } = createRequire(import.meta.url)('../electron/remote/sessionView.cjs');
  const move = { harness: 'codex' };
  assert.deepEqual(viewOf({ pendingSwitch: null, switching: move }), { pendingSwitch: null, switching: move });
});

test('a chat opened while the Mac is carrying a move out still gets its controls', async () => {
  const m = mac();
  m.st.harnessId = 'claude';
  m.st.switching = false;
  const v = await mount(m, 'settling');
  assert.equal(v.agent(), 'claude');
  m.st.harnessId = 'codex';
  await v.set({ move: 'none' });
  assert.equal(v.agent(), 'codex');
  await v.unmount();
});

test('a move that fails as the turn ends, both in one render, is read and "moving" ends', async () => {
  const m = mac();
  const v = await mount(m);
  await v.set({ running: true });
  await v.send('s9');
  await v.set({ queued: [{ id: 's9', status: 'sending' }], move: 'settling' });
  m.st.switching = false;
  await v.set({ queued: [] });
  assert.deepEqual(v.shows(), [true, true], 'the read of the agent being left is dropped');
  m.st.switching = true;
  await v.set({ move: 'held', running: false });
  assert.deepEqual(v.shows(), [true, false]);
  await v.unmount();
});

test('an older Mac whose move fails before the read answers: the held move is read again', async () => {
  const m = mac();
  const v = await mount(m);
  await v.set({ running: true });
  const stale = deferred<unknown>();
  m.st.over = () => stale.promise;
  await v.set({ move: 'none' });
  m.st.over = null;
  await v.set({ move: 'held', running: false });
  await act(async () => stale.resolve({ models: [], harnessId: 'claude', harness: 'Claude Code', switching: false }));
  await flush();
  assert.deepEqual([v.agent(), v.shows()[0]], ['codex', true]);
  await v.unmount();
});

test('the read made when the Mac stops holding the move is tried again if it fails', async () => {
  const m = mac();
  const v = await mount(m);
  m.settle();
  let failures = 1;
  m.st.over = () => {
    if (failures-- > 0) throw new Error('The computer did not answer.');
    return { models: [], harnessId: 'codex', harness: 'Codex', switching: false };
  };
  await v.set({ move: 'none' });
  await pause(700);
  assert.equal(v.shows()[0], false);
  await v.unmount();
});

test('reads that fail while the message is still on its way do not end "moving"', async () => {
  const m = mac();
  const v = await mount(m);
  await v.send('s10');
  await v.set({ queued: [{ id: 's10', status: 'sending' }] });
  m.st.over = () => {
    throw new Error('The computer did not answer.');
  };
  await v.set({ move: 'none' });
  await pause(1800);
  assert.equal(v.shows()[1], true);
  await v.unmount();
});

test('the move and the running turn are read from the followed session', () => {
  const held = { harness: 'codex' };
  assert.equal(moveIn({ session: { pendingSwitch: held } }), 'held');
  assert.equal(moveIn({ session: { pendingSwitch: null, switching: held } }), 'settling');
  assert.equal(moveIn({ session: {} }), 'none');
  assert.equal(moveIn(null), 'none');
  for (const turnStatus of ['running', 'inProgress', 'awaitingUser']) assert.equal(runningIn({ session: { turnStatus } }), true);
  assert.equal(runningIn({ session: { turnStatus: 'idle' } }), false);
  assert.equal(runningIn(null), false);
});
