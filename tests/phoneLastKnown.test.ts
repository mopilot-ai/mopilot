// What a chat's header, pill and task line last showed (mobile/src/remote/lastKnown.ts): learned from the Mac, drawn at once on the next visit, sealed with the chat's rows, and never trusted past its shape.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { fakeCache } from './support/phone/chat-cache-kit';

const path = '../mobile/src/remote/lastKnown';
const { forgetKnown, known, learn, readKnown, restore, takeUnsaved, useKnown, TASKS_FRESH_MS } = await import(path);

afterEach(() => forgetKnown());

const ring = { windows: [{ usedPercent: 40, resetsAt: null, at: 5, stale: false }] };

test('A: a value learned is what the chat shows next, and the same value again draws nothing', async () => {
  const seen: unknown[] = [];
  function Probe() {
    seen.push(useKnown('k'));
    return null;
  }
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(createElement(Probe)));
  assert.equal(seen.at(-1), undefined);
  await act(async () => learn('k', { agent: 'Claude Code', ring }));
  const first = seen.at(-1);
  assert.deepEqual(first, { agent: 'Claude Code', ring });
  const draws = seen.length;
  await act(async () => learn('k', { agent: 'Claude Code' }));
  assert.equal(seen.length, draws, 'a value that did not change redraws nothing');
  await act(async () => learn('k', { agent: 'Codex' }));
  assert.deepEqual(known('k'), { agent: 'Codex', ring });
  await act(async () => root.unmount());
});

test('B: a chat without a key learns and shows nothing; the oldest chat goes past the bound', () => {
  learn(undefined, { agent: 'x' });
  assert.equal(known(undefined), undefined);
  for (let i = 0; i < 22; i++) learn(`c${i}`, { agent: `a${i}` });
  assert.equal(known('c0'), undefined);
  assert.equal(known('c21')?.agent, 'a21');
});

test('C: a sealed copy fills only what this run has not learned, and a learned value is unsaved until asked for once', () => {
  restore('k', {});
  assert.equal(known('k'), undefined, 'an empty copy keeps nothing');
  learn('k', { agent: 'Codex' });
  restore('k', { agent: 'Claude Code', pill: { model: 'Opus' } });
  assert.deepEqual(known('k'), { agent: 'Codex', pill: { model: 'Opus' } });
  assert.equal(takeUnsaved('k'), true);
  assert.equal(takeUnsaved('k'), false);
  assert.equal(takeUnsaved('other'), false);
});

test('D: forgetting one chat, or all, leaves nothing to show or to save', async () => {
  const draws: unknown[] = [];
  function Probe() {
    draws.push(useKnown('a'));
    return null;
  }
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(createElement(Probe)));
  learn('a', { agent: 'x' });
  learn('b', { agent: 'y' });
  forgetKnown('a');
  assert.equal(known('a'), undefined);
  assert.equal(known('b')?.agent, 'y');
  assert.equal(takeUnsaved('a'), false);
  forgetKnown();
  assert.equal(known('b'), undefined);
  assert.equal(takeUnsaved('b'), false);
  await act(async () => forgetKnown('a'));
  assert.equal(draws.at(-1), undefined, 'a screen showing the chat is told');
  await act(async () => root.unmount());
});

test('E: a sealed copy is read back only in the shape written, field by field', () => {
  assert.deepEqual(readKnown(null), {});
  assert.deepEqual(readKnown('text'), {});
  assert.deepEqual(readKnown({ ring: { windows: 'no' }, pill: { model: '' }, agent: 3, changes: { files: 1 }, tasks: { count: 0 } }), {});
  const bad = { usedPercent: 'x', resetsAt: null, at: 1, stale: false };
  assert.deepEqual(
    readKnown({
      ring: { windows: [bad, { usedPercent: 3, resetsAt: 'x', at: 1, stale: false }, { usedPercent: 3, resetsAt: null, at: 1 }] },
    }),
    { ring: { windows: [] } },
  );
  const full = {
    ring: { windows: [{ usedPercent: 40, resetsAt: 9, at: 5, stale: true, extra: 1 }] },
    pill: { model: 'Opus', detail: 'High', permission: 'Default', permissionId: 'default', extra: 1 },
    agent: 'Claude Code',
    changes: { files: 2, added: 3, removed: 1 },
    tasks: { count: 2, title: 'Review', startedAt: 7, ahead: -3, at: 9 },
  };
  assert.deepEqual(readKnown(full), {
    ring: { windows: [{ usedPercent: 40, resetsAt: 9, at: 5, stale: true }] },
    pill: { model: 'Opus', detail: 'High', permission: 'Default', permissionId: 'default' },
    agent: 'Claude Code',
    changes: { files: 2, added: 3, removed: 1 },
    tasks: { count: 2, title: 'Review', startedAt: 7, ahead: -3, at: 9 },
  });
  assert.deepEqual(readKnown({ pill: { model: 'Opus' }, tasks: { count: 1, title: 'Run', ahead: 0, at: 1 } }), {
    pill: { model: 'Opus' },
    tasks: { count: 1, title: 'Run', ahead: 0, at: 1 },
  });
  assert.ok(TASKS_FRESH_MS > 0);
});

test('F: the chat cache keeps what the header showed with the rows, sealed, and a plain list without it', async () => {
  const { cache, disk } = fakeCache();
  const rows = [{ key: 'a', role: 'user', text: 'hi' }];
  await cache.save('k', rows, null, false, { agent: 'Claude Code', pill: { model: 'Opus' } });
  const chat = await cache.loadChat('k');
  assert.deepEqual(chat.known, { agent: 'Claude Code', pill: { model: 'Opus' } });
  assert.deepEqual(chat.rows, rows);
  assert.ok(!disk.get('k')!.includes('Claude Code'), 'sealed: nothing readable in the stored value');
  await cache.save('plain', rows);
  assert.equal((await cache.loadChat('plain')).known, undefined);
  assert.deepEqual((await cache.loadChat('plain')).rows, rows);
  await flush();
});
