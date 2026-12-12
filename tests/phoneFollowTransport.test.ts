// A painted transcript can outlive its transport, but live controls cannot.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const path = '../mobile/src/remote/useFollowedTranscript';
const { useFollowedTranscript } = await import(path);
const storePath = '../mobile/src/remote/threadStore';
const { createThreadStore, useThreadView } = await import(storePath);

test('the very first render on a new transport keeps the old history but never reports its controls as live', async () => {
  let generation = 1;
  let release!: (value: unknown) => void;
  const ready = {
    rev: 1,
    feedSeq: 0,
    session: { turn: 'running', cards: [{ id: 'old' }] },
    itemsShape: 'rows',
    items: [{ id: 'one', role: 'user', text: 'Visible' }],
  };
  const runtime = {
    snapshot: () => ({ user: { id: 'u' }, selectedPair: 'p', generation }),
    request: (method: string) =>
      method !== 'chat.follow' || generation === 1 ? Promise.resolve(ready) : new Promise((resolve) => (release = resolve)),
    onEvent: () => () => undefined,
  };
  const earlier = { reread: () => undefined, reset: () => undefined };
  const resetCards = { current: () => undefined };
  const setError = () => undefined;
  const store = createThreadStore();
  let refresh!: () => void;
  const frames: [number, boolean, boolean, boolean][] = [];
  function Sample() {
    const {
      transcriptOwner,
      link,
      followSent,
      refresh: rerun,
    } = useFollowedTranscript({
      store,
      base: runtime,
      runtime,
      chatId: 'c',
      offline: false,
      earlier,
      resetCards,
      setError,
    });
    const { thread, viewThread } = useThreadView(store, transcriptOwner, link, false);
    refresh = rerun;
    frames.push([generation, !!thread, !!viewThread, followSent]);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(createElement(Sample)));
    await flush();
    assert.deepEqual(frames.at(-1), [1, true, true, true]);
    generation++;
    await act(async () => refresh());
    assert.equal(release, undefined, 'a stale callback never dispatches a follow on the new link');
    await act(async () => root.render(createElement(Sample)));
    assert.deepEqual(
      frames.find(([gen]) => gen === 2),
      [2, false, true, false],
    );
    assert.ok(frames.filter(([gen]) => gen === 2).every((frame) => !frame[1]));
    await act(async () => release({ ...ready, rev: 2 }));
    assert.deepEqual(frames.at(-1), [2, true, true, true]);
  } finally {
    await act(async () => root.unmount());
  }
});

test('a retiring follow cannot publish a late snapshot or a late failure before React cleans it up', async () => {
  for (const rejectOld of [false, true]) {
    let generation = 1;
    let complete!: (reply: object) => void;
    let fail!: (error: Error) => void;
    const runtime = {
      snapshot: () => ({ selectedPair: 'p', generation }),
      onEvent: () => () => undefined,
      request: (method: string) =>
        method === 'chat.follow'
          ? new Promise((resolve, reject) => {
              complete = resolve;
              fail = reject;
            })
          : Promise.resolve({}),
    };
    const earlier = { reread: () => assert.fail('retired answer applied'), reset: () => assert.fail('retired failure reset history') };
    const store = createThreadStore();
    const seen: (string | null)[] = [];
    const setError = (error: string | null) => seen.push(error);
    const resetCards = { current: () => undefined };
    function Sample() {
      const { lost } = useFollowedTranscript({
        store,
        base: runtime,
        runtime,
        chatId: 'c',
        offline: false,
        earlier,
        resetCards,
        setError,
      });
      seen.push(lost);
      return null;
    }
    const root = createRoot(document.createElement('div'));
    try {
      await act(async () => root.render(createElement(Sample)));
      generation++;
      await act(async () => {
        if (rejectOld) fail(new Error('No such chat'));
        else complete({ rev: 1, session: { turn: 'idle' }, items: [] });
      });
      assert.ok(seen.every((error) => error === null));
    } finally {
      await act(async () => root.unmount());
    }
  }
});
