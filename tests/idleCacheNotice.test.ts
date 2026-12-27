// The line above a long Claude Code chat's composer once its prompt cache ran out (IdleCacheNotice.tsx), and the compaction row's running and failed states and sizes (CompactionStatus.tsx, BlockItems.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeStore, render, one, settle } from './support/shell-panels-kit.ts';
import { mockContextModules, ownerOf, snapshotOf } from './support/context-kit.ts';
import { createElement as h, act } from 'react';
import { window } from './support/dom.ts';

const store = fakeStore({ runtime: {}, segments: {} });
const ctx = mockContextModules(store);
const { IdleCacheNotice } = await import('../src/components/composer/IdleCacheNotice.tsx');
const { CompactionStatus } = await import('../src/components/thread/CompactionStatus.tsx');
const { resetContextSnapshots } = await import('../src/session/useContextSnapshot.ts');

const HOUR = 3_600_000;
const forgetDismissals = () => window.localStorage.clear();
const owner = ownerOf('k', 'claude', 'k-native');
const claude = { k: [{ harness: 'claude', nativeId: 'k-native' }] };
function reset(segments: any = claude) {
  store.set({ segments, runtime: { k: { turns: [] } }, prefs: {} });
  resetContextSnapshots();
  ctx.asks.length = 0;
  ctx.compacted.length = 0;
  ctx.turn = 'idle';
  ctx.queue = [];
  ctx.compaction = null;
  ctx.activeTurn = null;
  ctx.blocked = null;
  ctx.compactCap = 'native';
  ctx.compactWait = Promise.resolve();
  ctx.compactReceipt = { action: 'started', id: 'compact' };
}
const cold = (over: any = {}) =>
  snapshotOf(owner, { used: 182_000, window: 1_000_000, cache: { at: Date.now() - HOUR - 1000, ttlMs: HOUR }, ...over });
const mount = (props: any = {}) => render(h(IdleCacheNotice, { threadId: 'k', hasDraft: false, sendDraft: () => {}, ...props }));

test('a long Claude Code chat whose cache ran out says what the next message costs and offers to compact first', async () => {
  reset();
  ctx.answer = async () => cold();
  const r = await mount();
  await settle(act);
  const line = one(r.host, '[data-idle-cache-notice]');
  assert.equal(line.querySelector('span')!.textContent, 'Next message re-reads about 182k tokens.');
  assert.equal(line.querySelector('button.btn-pill')!.textContent, 'Compact first');
  assert.equal(one(r.host, 'button[aria-label="Dismiss"]').tagName, 'BUTTON');
  await r.unmount();
});

test('it stays quiet while the cache lives, below the size, for other agents, while a turn runs and after a compaction', async () => {
  for (const [segments, snap, running] of [
    [claude, cold({ cache: { at: Date.now() - 1000, ttlMs: HOUR } }), false],
    [claude, cold({ used: 100_000 }), false],
    [claude, cold({ cache: null }), false],
    [claude, cold({ stale: 'compacted' }), false],
    [claude, cold(), true],
    // an agent that reports no prompt cache has none in its snapshot
    [{ k: [{ harness: 'codex', nativeId: 'k-native' }] }, cold({ cache: null }), false],
  ] as const) {
    reset(segments as any);
    store.set({ runtime: { k: { turns: [], activeTurnId: running ? 't' : null } } });
    ctx.answer = async () => snap;
    const r = await mount();
    await settle(act);
    assert.equal(r.host.querySelector('[data-idle-cache-notice]'), null);
    await r.unmount();
  }
});

test('the line appears when the cache runs out while the chat is open', async () => {
  reset();
  ctx.answer = async () => cold({ cache: { at: Date.now() - HOUR + 150, ttlMs: HOUR } });
  const r = await mount();
  await settle(act);
  assert.equal(r.host.querySelector('[data-idle-cache-notice]'), null);
  await act(async () => new Promise((resolve) => setTimeout(resolve, 400)));
  assert.ok(r.host.querySelector('[data-idle-cache-notice]'));
  await r.unmount();
});

test('dismissing it hides it for this chat until a later request starts a new idle period, also after a reload', async () => {
  forgetDismissals();
  reset();
  const snap = cold();
  ctx.answer = async () => snap;
  const r = await mount();
  await settle(act);
  await act(async () => one(r.host, 'button[aria-label="Dismiss"]').click());
  assert.equal(r.host.querySelector('[data-idle-cache-notice]'), null);
  assert.deepEqual(store.get().prefs.idleCacheDismissedIn, ['k']);
  await r.unmount();
  // reopened, or the window reloaded (what a window keeps in memory is gone): still dismissed for the same period
  resetContextSnapshots();
  const again = await mount();
  await settle(act);
  assert.equal(again.host.querySelector('[data-idle-cache-notice]'), null);
  await again.unmount();
  // a newer request, gone cold again, says it again
  reset();
  ctx.answer = async () => cold({ cache: { at: Date.now() - HOUR - 500, ttlMs: HOUR } });
  const next = await mount();
  await settle(act);
  assert.ok(next.host.querySelector('[data-idle-cache-notice]'));
  await next.unmount();
  forgetDismissals();
});

test('dismissed in three chats it is not shown again, in any chat; dismissing twice in one chat counts once', async () => {
  forgetDismissals();
  reset();
  ctx.answer = async () => cold();
  store.set({ prefs: { idleCacheDismissedIn: ['a', 'b'] } });
  const r = await mount();
  await settle(act);
  assert.ok(r.host.querySelector('[data-idle-cache-notice]'));
  await act(async () => one(r.host, 'button[aria-label="Dismiss"]').click());
  assert.deepEqual(store.get().prefs.idleCacheDismissedIn, ['a', 'b', 'k']);
  await r.unmount();
  forgetDismissals();
  const three = await mount();
  await settle(act);
  assert.equal(three.host.querySelector('[data-idle-cache-notice]'), null);
  await three.unmount();
  forgetDismissals();
});

test('Compact first runs the compaction and then sends the waiting draft; with no draft it sends nothing', async () => {
  reset();
  ctx.answer = async () => cold();
  const sent: string[] = [];
  const r = await mount({ hasDraft: true, sendDraft: () => sent.push('draft') });
  await settle(act);
  await act(async () => one(r.host, 'button.btn-pill').click());
  await settle(act);
  assert.deepEqual(ctx.compacted, ['k']);
  assert.deepEqual(sent, ['draft']);
  await r.unmount();

  reset();
  ctx.answer = async () => cold();
  const none: string[] = [];
  const bare = await mount({ hasDraft: false, sendDraft: () => none.push('draft') });
  await settle(act);
  await act(async () => one(bare.host, 'button.btn-pill').click());
  await settle(act);
  assert.deepEqual(ctx.compacted, ['k']);
  assert.deepEqual(none, []);
  await bare.unmount();
});

test('the draft that goes out after Compact first is what the box holds when the compaction ends, not what it held at the press', async () => {
  reset();
  ctx.answer = async () => cold();
  const sent: string[] = [];
  let finish = () => {};
  ctx.compactWait = new Promise<void>((resolve) => (finish = resolve));
  const props = (word: string, hasDraft = true) => ({ threadId: 'k', hasDraft, sendDraft: () => sent.push(word) });
  const r = await mount(props('first'));
  await settle(act);
  await act(async () => one(r.host, 'button.btn-pill').click());
  // the line is gone while it compacts, and the person goes on typing: the composer renders again with its new send
  await r.rerender(h(IdleCacheNotice, props('second')));
  await settle(act);
  finish();
  await settle(act);
  assert.deepEqual(sent, ['second']);
  await r.unmount();

  // the box emptied meanwhile: nothing goes out
  reset();
  ctx.answer = async () => cold();
  const none: string[] = [];
  let done = () => {};
  ctx.compactWait = new Promise<void>((resolve) => (done = resolve));
  const e = await mount({ hasDraft: true, sendDraft: () => none.push('stale') });
  await settle(act);
  await act(async () => one(e.host, 'button.btn-pill').click());
  await e.rerender(h(IdleCacheNotice, { threadId: 'k', hasDraft: false, sendDraft: () => none.push('empty') }));
  done();
  await settle(act);
  assert.deepEqual(none, []);
  await e.unmount();
});

test('a compaction the harness refused sends no draft, keeps it in the box and says why on the line', async () => {
  const refusals: [unknown, string][] = [
    [undefined, "Compaction didn't start. Your message is still in the box."],
    [{ action: 'failed', id: 'x', error: 'The harness is busy.' }, 'The harness is busy. Your message is still in the box.'],
    [{ action: 'queued', id: 'x', error: 'Kept for retry.' }, 'Kept for retry. Your message is still in the box.'],
  ];
  for (const [receipt, said] of refusals) {
    forgetDismissals();
    reset();
    ctx.answer = async () => cold();
    ctx.compactReceipt = receipt;
    const sent: string[] = [];
    const r = await mount({ hasDraft: true, sendDraft: () => sent.push('draft') });
    await settle(act);
    await act(async () => one(r.host, 'button.btn-pill').click());
    await settle(act);
    assert.deepEqual(sent, []);
    assert.equal(r.host.querySelector('span')!.textContent, said);
    await r.unmount();
  }
  // with nothing waiting the line says only why
  reset();
  ctx.answer = async () => cold();
  ctx.compactReceipt = undefined;
  const bare = await mount();
  await settle(act);
  await act(async () => one(bare.host, 'button.btn-pill').click());
  await settle(act);
  assert.equal(bare.host.querySelector('span')!.textContent, "Compaction didn't start.");
  await bare.unmount();
  // a compaction queued behind a turn counts as taken
  reset();
  ctx.answer = async () => cold();
  ctx.compactReceipt = { action: 'queued', id: 'q' };
  const sent: string[] = [];
  const queued = await mount({ hasDraft: true, sendDraft: () => sent.push('draft') });
  await settle(act);
  await act(async () => one(queued.host, 'button.btn-pill').click());
  await settle(act);
  assert.deepEqual(sent, ['draft']);
  await queued.unmount();
  // a blocked chat cannot be asked
  reset();
  ctx.answer = async () => cold();
  ctx.blocked = 'Unavailable';
  const blocked = await mount();
  await settle(act);
  const button = one(blocked.host, 'button.btn-pill') as HTMLButtonElement;
  assert.equal(button.disabled, true);
  assert.equal(button.title, 'Unavailable');
  await blocked.unmount();
});

test('a compaction that throws is noted, sends no draft and says why', async () => {
  reset();
  ctx.answer = async () => cold();
  ctx.compactWait = Promise.reject(new Error('transport down'));
  ctx.compactWait.catch(() => undefined);
  const sent: string[] = [];
  const r = await mount({ hasDraft: true, sendDraft: () => sent.push('draft') });
  await settle(act);
  await act(async () => one(r.host, 'button.btn-pill').click());
  await settle(act);
  assert.deepEqual(sent, []);
  assert.equal(r.host.querySelector('span')!.textContent, 'Error: transport down Your message is still in the box.');
  await r.unmount();
});

test('while it compacts the line gives way to the compaction row, which shows the size and, once failed, Retry', async () => {
  reset();
  ctx.answer = async () => cold();
  ctx.compaction = 'active';
  const r = await mount();
  const row = await render(h(CompactionStatus, { threadId: 'k', readOnly: false }));
  await settle(act);
  assert.equal(r.host.querySelector('[data-idle-cache-notice]'), null);
  assert.equal(one(row.host, '[data-compaction-state]').getAttribute('data-compaction-state'), 'running');
  assert.equal(one(row.host, '.divider-label').textContent!.trim(), 'Compacting context182k tokens');
  assert.equal(row.host.querySelector('button'), null);
  // a compaction the user's turn runs counts too
  ctx.compaction = null;
  ctx.activeTurn = { id: 't', human: true, compact: true } as any;
  await row.rerender(h(CompactionStatus, { threadId: 'k', readOnly: false }));
  assert.equal(one(row.host, '[data-compaction-state]').getAttribute('data-compaction-state'), 'running');
  // failed: Retry compacts again, read-only chats only say it
  ctx.activeTurn = null;
  ctx.compaction = 'failed';
  await row.rerender(h(CompactionStatus, { threadId: 'k', readOnly: false }));
  assert.equal(one(row.host, '.divider-label').textContent!.trim(), 'Compaction failedRetry');
  ctx.compacted.length = 0;
  await act(async () => one(row.host, 'button').click());
  assert.deepEqual(ctx.compacted, ['k']);
  await row.rerender(h(CompactionStatus, { threadId: 'k', readOnly: true }));
  assert.equal(row.host.querySelector('button'), null);
  // nothing running or failed: no row
  ctx.compaction = null;
  await row.rerender(h(CompactionStatus, { threadId: 'k', readOnly: false }));
  assert.equal(row.host.querySelector('[data-compaction-state]'), null);
  await r.unmount();
  await row.unmount();
});

test('a running compaction before any size is known shows no number', async () => {
  reset();
  ctx.answer = async () => null;
  ctx.compaction = 'active';
  const row = await render(h(CompactionStatus, { threadId: 'k', readOnly: false }));
  await settle(act);
  assert.equal(one(row.host, '.divider-label').textContent!.trim(), 'Compacting context');
  await row.unmount();
});
