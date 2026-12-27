// The home of a phone that has a computer and is not connected to it: Connect is offered when nothing is connecting by itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';

const at = (name: string) => import(`../mobile/src/${name}`);
const { MobileApp } = await at('MobileApp');

async function home(more: object) {
  const calls: string[] = [];
  const snapshot = {
    generation: 1,
    phase: 'ready',
    user: { id: 'u' },
    pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }],
    selectedPair: null,
    safetyNumber: null,
    pendingPair: false,
    presence: {},
    reconnect: null,
    outbox: [],
    pairCleanup: false,
    ...more,
  };
  const runtime = {
    snapshot: () => snapshot,
    subscribe: () => () => undefined,
    start: async () => undefined,
    connect: async (pair: string) => void calls.push(pair),
    request: async () => ({}),
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(MobileApp, { runtime })));
  await flush();
  return {
    calls,
    offers: () => !!host.querySelector('[aria-label="Connect Studio Mac"]'),
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('a start that connects by itself shows no Connect over the list', async () => {
  const v = await home({ resuming: true });
  assert.equal(v.offers(), false);
  await v.done();
});

test('a phone that is not connecting offers its computer, and Connect connects it', async () => {
  const v = await home({ resuming: false });
  assert.equal(v.offers(), true);
  await click('Connect Studio Mac');
  assert.deepEqual(v.calls, ['p']);
  await v.done();
});
