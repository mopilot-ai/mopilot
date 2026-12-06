// The basic harnesses' plan usage in a window (src/session/harness/basicUsage.ts): main's payload kept in the store,
// followed once, read again when a surface showing a harness opens, and a failed ask noted, never thrown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { useFakeNative } from './support/ports/native.ts';

const { createElement: h, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { get, set } = await import('../src/store/core.ts');
const { followBasicUsage, refreshBasicUsage, useBasicUsage } = await import('../src/session/harness/basicUsage.ts');

const READ_AT = Date.now();
const payload = (pct: number) => ({
  readable: ['kimi'],
  usage: {
    kimi: {
      windows: [{ label: '5h', usedPercent: pct, resetsAt: null }],
      at: READ_AT,
      attemptedAt: READ_AT,
      fetchState: 'success' as const,
      fetchError: null,
      plan: null,
    },
  },
});

test('an ask keeps what main says; a failed one keeps what the store had', async (t) => {
  const asked: unknown[][] = [];
  let fail = false;
  useFakeNative(t, { acp: { usage: async (...a: unknown[]) => (asked.push(a), fail ? Promise.reject(new Error('gone')) : payload(10)) } });
  await refreshBasicUsage('kimi', 'now');
  assert.deepEqual(asked, [['kimi', 'now']]);
  assert.deepEqual(get().basicUsage, payload(10));
  fail = true;
  await refreshBasicUsage(null, 'surface');
  assert.deepEqual(get().basicUsage.readable, ['kimi']);
});

test("a window follows main's changes once, asking for every harness's on the way in", async (t) => {
  const fake = useFakeNative(t, { acp: { usage: async () => payload(20) } });
  followBasicUsage();
  followBasicUsage();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(fake.callsTo('acp.usage'), [[null, 'background']]);
  fake.emit('acp.onUsage', payload(70));
  assert.equal(get().basicUsage.usage.kimi.windows[0].usedPercent, 70);
});

test('a surface showing a harness asks for it when it opens, and draws its view; none for no harness or a closed one', async (t) => {
  const fake = useFakeNative(t, { acp: { usage: async () => payload(40) } });
  set({ basicUsage: payload(40) });
  const seen: unknown[] = [];
  const Probe = ({ id, open }: { id: string | null; open?: boolean }) => (seen.push(useBasicUsage(id, open)?.short ?? null), null);
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(h(Probe, { id: 'kimi' })));
  await act(async () => root.render(h(Probe, { id: null })));
  await act(async () => root.render(h(Probe, { id: 'kimi', open: false })));
  await act(async () => root.unmount());
  assert.deepEqual(fake.callsTo('acp.usage'), [['kimi', 'surface']]);
  assert.ok(seen.includes('60% left (5h)'));
  assert.ok(seen.includes(null));
  // a store from before main sent any reads as empty
  set({ basicUsage: undefined as any });
  const empty = createRoot(document.createElement('div'));
  await act(async () => empty.render(h(Probe, { id: 'kimi', open: false })));
  await act(async () => empty.unmount());
  assert.equal(seen.at(-1), null);
});
