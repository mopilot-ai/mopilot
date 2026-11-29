// The new chat's context before its first send (src/store/prewarm.ts useNewChatContext) over the real store: main's
// word on what the warmed session holds counts only while the composer would still start what was warmed, a malformed
// or unavailable count is never zero use, and stopping forgets it.
import './support/dom.ts';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { loadStore, listeners, resetAll } from './support/store-harness.ts';

const { store: S, resetState } = await loadStore();
const st = () => S.useStore.getState();
const set = S.useStore.setState;
const P = await import('../src/store/prewarm.ts');

const CLAUDE = { kind: 'claude', cwd: '/w' };
const reading = { used: 18_400, window: 200_000, autoCompactAt: 167_000 };

beforeEach(() => {
  resetState();
  resetAll();
  set({
    conn: 'ready',
    home: '/home/me',
    route: { name: 'home' },
    newChatCwd: '/w',
    newChatProjectId: null,
    prefs: { ...st().prefs, defaultHarness: 'claude' },
    claude: { status: { state: 'apikey' } as any, models: [] },
  });
});

/** Render the hook (`on` as the ring passes it) and read what it returns now. */
async function probe(on = true) {
  let seen: unknown = undefined;
  let enabled = on;
  const Probe = () => ((seen = P.useNewChatContext(enabled)), null);
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(createElement(Probe)));
  return {
    read: () => seen,
    async rerender(next: boolean) {
      enabled = next;
      await act(async () => root.render(createElement(Probe)));
    },
    push: (c: unknown) => act(async () => listeners['session.onPrewarmContext'](c)),
    change: (patch: Record<string, unknown>) => act(async () => set(patch as any)),
    unmount: () => act(async () => root.unmount()),
  };
}

test('main’s reading shows while the composer would start what was warmed, and goes the moment it would start something else', async () => {
  assert.deepEqual(P.prewarmSpec(), CLAUDE);
  const stop = P.startPrewarm();
  const p = await probe();
  try {
    assert.equal(p.read(), null, 'nothing before main says');
    await p.push({ ...reading, spec: CLAUDE });
    assert.deepEqual(p.read(), reading);
    // another folder: the reading was the old one's, though main has not let it go yet
    await p.change({ newChatCwd: '/else' });
    assert.equal(p.read(), null);
    await p.change({ newChatCwd: '/w' });
    assert.deepEqual(p.read(), reading);
    // another harness, a temporary chat, or off Home
    await p.change({ prefs: { ...st().prefs, defaultHarness: 'codex' } });
    assert.equal(p.read(), null);
    await p.change({ prefs: { ...st().prefs, defaultHarness: 'claude' }, newChatTemporary: true });
    assert.equal(p.read(), null);
    await p.change({ newChatTemporary: false, route: { name: 'thread', id: 'x' } });
    assert.equal(p.read(), null);
    await p.change({ route: { name: 'home' } });
    assert.deepEqual(p.read(), reading);
    // the ring switched it off (an open chat, another machine's, Momo)
    await p.rerender(false);
    assert.equal(p.read(), null);
    await p.rerender(true);
    assert.deepEqual(p.read(), reading);
  } finally {
    await p.unmount();
    stop();
  }
});

test('a malformed or unavailable count is never zero use, a reading without its spec is not shown, and stopping forgets it', async () => {
  const stop = P.startPrewarm();
  const p = await probe();
  let heard = 0;
  const unhear = P.onNewChatContext(() => heard++);
  try {
    await p.push({ ...reading, autoCompactAt: 'soon', spec: CLAUDE });
    assert.deepEqual(p.read(), { ...reading, autoCompactAt: null });
    await p.push({ ...reading, used: null, spec: CLAUDE });
    assert.equal(p.read(), null);
    await p.push({ ...reading, window: 0, spec: CLAUDE });
    assert.equal(p.read(), null);
    await p.push(reading);
    assert.equal(p.read(), null);
    await p.push({ ...reading, spec: CLAUDE });
    await p.push(null);
    assert.equal(p.read(), null);
    assert.equal(heard, 6);
    unhear();
    await p.push({ ...reading, spec: CLAUDE });
    assert.equal(heard, 6, 'an unsubscribed listener hears nothing more');
    assert.deepEqual(p.read(), reading);
  } finally {
    stop();
  }
  await act(async () => {});
  await p.rerender(true);
  assert.equal(p.read(), null);
  await p.unmount();
});
