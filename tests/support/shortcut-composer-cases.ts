// The composer flow keys (stash, send and go, effort) reaching the focused composer, and Send and go moving the window on; registered against the real App fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { window as domWindow } from './dom.ts';
const window = domWindow as unknown as Window & typeof globalThis;

export function registerComposerFlowCases(fx: any) {
  const { reset, mount, cmd, set, calls, unmount, getState } = fx;
  test('the composer flow keys are commands for the focused composer', async () => {
    reset({ route: { name: 'thread', id: 'a' } });
    await mount();
    const heard: unknown[] = [];
    const composer = document.body.appendChild(document.createElement('div'));
    composer.dataset.composerChat = 'a';
    composer.dataset.composerMain = 'true';
    for (const name of ['stash-prompt', 'send-and-go', 'open-effort-picker', 'step-effort'])
      window.addEventListener(name, (e) => heard.push([name, (e as CustomEvent).detail]));
    try {
      for (const id of ['stash-prompt', 'send-and-next', 'send-and-new', 'effort-picker', 'effort-up', 'effort-down'])
        await cmd('shortcut', id);
      assert.deepEqual(heard, [
        ['stash-prompt', null],
        ['send-and-go', { to: 'next' }],
        ['send-and-go', { to: 'new' }],
        ['open-effort-picker', null],
        ['step-effort', { delta: 1 }],
        ['step-effort', { delta: -1 }],
      ]);
    } finally {
      composer.remove();
      await unmount();
    }
  });

  test('once a composer’s send went out the window moves to the next chat needing attention, says when there is none, or starts a new chat', async () => {
    reset({ route: { name: 'thread', id: 'c' } });
    await mount();
    const sentGo = (from: string | null, to: 'next' | 'new') =>
      act(async () => void window.dispatchEvent(new CustomEvent('composer-sent-go', { detail: { from, to } })));
    try {
      await set({ unread: { a: true }, pending: [] });
      await sentGo('c', 'next');
      assert.equal(getState().route.id, 'a');
      await sentGo('a', 'next');
      assert.deepEqual(calls.filter((c: unknown[]) => c[0] === 'toast').at(-1), ['toast', 'No other chat needs attention.']);
      await sentGo('a', 'new');
      assert.equal(getState().route.name, 'home');
    } finally {
      await unmount();
    }
  });
}
