// The home's card for shared items, New chat's hand-off and the build switch (mobile/src/share).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, click, createElement as h, createRoot, flush } from './support/phone/component-kit.ts';
import { another, ITEM, OTHER, queueRig } from './support/phone/share-kit.ts';
import { registerHooks } from 'node:module';
import { deferred } from './support/async-scenarios';

const boundaries: Record<string, string> = {
  'expo-constants': new URL('./support/phone/entry-constants.ts', import.meta.url).href,
  'expo-file-system': new URL('./support/phone/group-fs.ts', import.meta.url).href,
};
registerHooks({
  resolve: (specifier, context, next) =>
    specifier in boundaries ? { url: boundaries[specifier], shortCircuit: true } : next(specifier, context),
});

const { ShareCard, entryLine, entryTitle } = await import(new URL('../mobile/src/share/ShareCard.tsx', import.meta.url).href);
const { createProductionShare } = await import(new URL('../mobile/src/share/production.ts', import.meta.url).href);
const { ShareContext } = await import(new URL('../mobile/src/share/context.ts', import.meta.url).href);
const { clearHandoff, handoffSent, heldHandoff, nextShareSelection, shareDraft } = await import(
  new URL('../mobile/src/share/handoff.ts', import.meta.url).href
);
const { forgetShareStart, startShared, shareStartMessage } = await import(
  new URL('../mobile/src/share/startReceipt.ts', import.meta.url).href
);

test('a build without the share target, or without an App Group, has no queue', async () => {
  const runtime = {} as any;
  assert.equal(createProductionShare(runtime, undefined), null);
  assert.equal(createProductionShare(runtime, { phoneTargets: {} }), null);
  assert.equal(createProductionShare(runtime, { phoneTargets: { share: true }, appGroup: 'group.none' }), null);
  assert.equal(createProductionShare(runtime), null);
  const { containers, Directory } = await import(boundaries['expo-file-system']);
  containers['group.here'] = new Directory('/nowhere');
  (globalThis as any).expo = { modules: { MoPilotAppGroup: {} } };
  try {
    assert.ok(createProductionShare(runtime, { phoneTargets: { share: true }, appGroup: 'group.here' }));
  } finally {
    delete (globalThis as any).expo;
    delete containers['group.here'];
  }
});

test('titles and lines say what an item is and where it stands', () => {
  assert.equal(entryTitle({ text: ' Look\nmore ', files: [] }), 'Look');
  assert.equal(entryTitle({ text: '', files: ['a.png'] }), 'a.png');
  assert.equal(entryTitle({ text: '', files: ['a', 'b'] }), '2 files');
  const state = { pairs: [{ pairId: 'p', macId: 'm', name: 'Studio' }] };
  const line = (change: any) => entryLine({ pairId: 'p', status: 'waiting', progress: 0.5, error: null, ...change }, state);
  assert.equal(line({}), 'Waiting for Studio');
  assert.equal(line({ pairId: 'q' }), 'Waiting for your computer');
  assert.equal(line({ status: 'uploading' }), 'Uploading 50%');
  assert.equal(line({ status: 'sending' }), 'Sending…');
  assert.equal(line({ status: 'newChat' }), 'For a new chat');
  assert.equal(line({ status: 'failed', error: 'No.' }), 'No.');
  assert.equal(line({ status: 'failed' }), 'Not sent.');
});

async function draw(element: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  await flush();
  return {
    host,
    render: async (next: any) => act(async () => root.render(next)),
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

function shareOf(r: ReturnType<typeof queueRig>) {
  const listeners = new Set<() => void>();
  let entries = r.queue.entries();
  const sync = () => {
    entries = r.queue.entries();
    for (const fn of listeners) fn();
  };
  const wrap =
    <A extends unknown[], T>(fn: (...args: A) => Promise<T>) =>
    async (...args: A) => {
      const result = await fn(...args);
      sync();
      return result;
    };
  return {
    entries: () => entries,
    subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
    retry: wrap(r.queue.retry),
    discard: wrap(r.queue.discard),
    readNewChat: wrap(r.queue.readNewChat),
    drain: wrap(r.queue.drain),
    sync,
  } as any;
}

test('the card lists what waits and offers Connect, Retry, Start chat and Discard', async () => {
  const r = queueRig();
  r.account.online = null;
  r.add(ITEM, { text: 'Fix this' });
  r.add(OTHER, { text: 'Brand new', pairId: undefined, chatId: undefined });
  const share = shareOf(r);
  const connected: string[] = [];
  let created = 0;
  const state = { user: { id: 'user-1' }, phase: 'ready', pairs: [{ pairId: 'pair-1', macId: 'm', name: 'Studio' }] } as any;
  const runtime = {
    snapshot: () => state,
    connect: async (pair: string) => {
      connected.push(pair);
      throw new Error('away');
    },
  } as any;
  const card = (s: any, newChat?: () => void) => h(ShareContext.Provider, { value: share }, h(ShareCard, { state: s, runtime, newChat }));
  const view = await draw(card(state, () => created++));
  assert.equal(view.host.textContent, '');
  await act(async () => {
    await r.queue.drain();
    share.sync();
  });
  assert.match(view.host.textContent!, /Shared to MoPilot.*Fix this.*Waiting for Studio/);
  await click('Connect');
  assert.deepEqual(connected, ['pair-1']);
  await click('Start chat');
  assert.equal(created, 1);
  assert.equal(shareDraft('user-1')?.get(), 'Brand new');
  assert.equal(r.folders.has(OTHER), true);
  await act(async () => handoffSent(heldHandoff('user-1')));
  await flush();
  assert.equal(r.folders.has(OTHER), false);
  // a failed send offers Retry
  r.account.online = 'pair-1';
  r.hooks.send = async () => {
    throw Object.assign(new Error('That chat is gone.'), { code: 'gone' });
  };
  await act(async () => {
    await r.queue.drain();
    share.sync();
  });
  r.hooks.send = async () => {};
  await view.render(card({ ...state, phase: 'online', selectedPair: 'pair-1' }, () => created++));
  await click('Retry');
  assert.equal(r.sent.length, 1);
  assert.equal(view.host.textContent, '');
  r.account.online = null;
  r.add(another(1));
  await act(async () => {
    await r.queue.drain();
    share.sync();
  });
  // waiting while its computer is connected: Send now tries again
  r.account.online = 'pair-1';
  await click('Send now');
  assert.equal(r.sent.length, 2);
  r.account.online = null;
  r.add(another(2));
  await act(async () => {
    await r.queue.drain();
    share.sync();
  });
  await click('Discard');
  assert.equal(r.folders.size, 0);
  // signed out, or a build without the queue, draws nothing
  await view.render(card({ ...state, user: null }));
  assert.equal(view.host.textContent, '');
  await view.render(h(ShareCard, { state, runtime }));
  assert.equal(view.host.textContent, '');
  await view.close();
});

test('Start chat that finds the item gone opens nothing', async () => {
  const r = queueRig();
  r.add(ITEM, { pairId: undefined, chatId: undefined });
  const share = shareOf(r);
  await r.queue.drain();
  share.sync();
  share.readNewChat = async () => null;
  let created = 0;
  const state = { user: { id: 'user-1' }, phase: 'online', pairs: [] } as any;
  const view = await draw(
    h(
      ShareContext.Provider,
      { value: share },
      h(ShareCard, { state, runtime: { snapshot: () => state } as any, newChat: () => created++ }),
    ),
  );
  await click('Start chat');
  assert.equal(created, 0);
  await view.close();
});

test('a slow share read cannot replace a newer selection or a manually opened composer', async () => {
  const r = queueRig();
  for (const id of [ITEM, OTHER]) r.add(id, { text: `Item ${id}`, pairId: undefined, chatId: undefined });
  await r.queue.drain();
  const share = shareOf(r);
  const slow = deferred<unknown>();
  share.readNewChat = (id: string) => (id === ITEM ? slow.promise : Promise.resolve({ text: 'Second share', files: [] }));
  const opened: string[] = [];
  const state = { user: { id: 'user-1' }, phase: 'online', generation: 1, selectedPair: 'p', pairs: [] } as any;
  let live = state;
  const view = await draw(
    h(
      ShareContext.Provider,
      { value: share },
      h(ShareCard, {
        state,
        runtime: { snapshot: () => live } as any,
        newChat: () => opened.push(heldHandoff('user-1')!.text),
      }),
    ),
  );
  try {
    const start = (id: string) => {
      const group = [...view.host.querySelectorAll('span')].find((span) => span.textContent === `Item ${id}`)?.parentElement;
      return group?.querySelector<HTMLButtonElement>('button[aria-label="Start chat"]');
    };
    const buttons = [...view.host.querySelectorAll<HTMLButtonElement>('button[aria-label="Start chat"]')];
    assert.equal(buttons.length, 2);
    const [a, b] = [start(ITEM) ?? buttons[0], start(OTHER) ?? buttons[1]];
    await act(async () => a.click());
    await act(async () => b.click());
    await act(async () => slow.resolve({ text: 'First share', files: [] }));
    assert.deepEqual(opened, ['Second share']);
    clearHandoff();
    const later = deferred<unknown>();
    share.readNewChat = () => later.promise;
    await act(async () => a.click());
    nextShareSelection();
    await act(async () => later.resolve({ text: 'Stale share', files: [] }));
    assert.equal(heldHandoff('user-1'), null);
    assert.deepEqual(opened, ['Second share']);
    const switched = deferred<unknown>();
    share.readNewChat = () => switched.promise;
    await act(async () => a.click());
    live = { ...state, selectedPair: 'different', generation: 2 };
    await act(async () => switched.resolve({ text: 'Previous Mac', files: [] }));
    assert.equal(heldHandoff('user-1'), null);
    assert.deepEqual(opened, ['Second share']);
    live = state;
    share.readNewChat = () => Promise.reject(new Error('disk'));
    await act(async () => a.click());
    assert.match(view.host.textContent!, /Couldn't read this shared item/);
    const ready = deferred<unknown>();
    share.readNewChat = () => ready.promise;
    await act(async () => a.click());
    const pending = deferred<string>();
    const existing = startShared(
      { owner: 'user-1', itemId: ITEM, text: '', files: [], sent: () => {} },
      'first',
      () => pending.promise,
      () => false,
    );
    await act(async () => ready.resolve({ text: 'Also trying to send', files: [] }));
    assert.match(view.host.textContent!, /Start not confirmed/);
    assert.deepEqual(opened, ['Second share']);
    forgetShareStart('user-1', ITEM);
    pending.reject(new Error('definite refusal after removal'));
    await assert.rejects(existing, /definite refusal/);
  } finally {
    clearHandoff();
    await view.close();
  }
});

test('reopening a dismissed share cannot send it under a new ID while its first start is unresolved', async () => {
  const r = queueRig();
  r.add(ITEM, { text: 'Open my document', pairId: undefined, chatId: undefined });
  await r.queue.drain();
  const share = shareOf(r);
  const state = { user: { id: 'user-1' }, phase: 'online', generation: 1, selectedPair: 'p', pairs: [] } as any;
  let opened = 0;
  const v = await draw(
    h(
      ShareContext.Provider,
      { value: share },
      h(ShareCard, {
        state,
        runtime: { snapshot: () => state } as any,
        newChat: () => opened++,
      }),
    ),
  );
  try {
    await click('Start chat');
    const item = heldHandoff('user-1')!;
    const pending = deferred<string>();
    const first = startShared(
      item,
      'start-1',
      () => pending.promise,
      () => true,
    );
    assert.match(shareStartMessage('user-1', ITEM)!, /Start not confirmed/);
    clearHandoff();
    await click('Start chat');
    assert.equal(opened, 1);
    assert.match(v.host.textContent!, /Start not confirmed/);
    await assert.rejects(
      startShared(
        { ...item },
        'start-2',
        async () => 'must not send',
        () => false,
      ),
      /Start not confirmed/,
    );
    pending.reject(new Error('timeout'));
    await assert.rejects(first, /timeout/);
    await click('Start chat');
    assert.equal(opened, 1);
    await click('Discard');
    assert.equal(shareStartMessage('user-1', ITEM), null);
  } finally {
    clearHandoff();
    await v.close();
  }
});

test('an accepted share cannot be resent while durable queue removal is still running', async () => {
  const r = queueRig();
  r.add(ITEM, { text: 'Already sent', pairId: undefined, chatId: undefined });
  await r.queue.drain();
  const share = shareOf(r);
  const removal = deferred<void>();
  const drop = share.discard;
  share.discard = async (id: string) => {
    await removal.promise;
    return drop(id);
  };
  const state = { user: { id: 'user-1' }, phase: 'online', generation: 1, selectedPair: 'p', pairs: [] } as any;
  let opened = 0;
  const v = await draw(
    h(
      ShareContext.Provider,
      { value: share },
      h(ShareCard, {
        state,
        runtime: { snapshot: () => state } as any,
        newChat: () => opened++,
      }),
    ),
  );
  try {
    await click('Start chat');
    const held = heldHandoff('user-1')!;
    await startShared(
      held,
      'accepted',
      async () => 'accepted',
      () => false,
    );
    await assert.rejects(
      startShared(
        held,
        'accepted',
        async () => 'must not send',
        () => false,
      ),
      /already sent/,
    );
    await act(async () => handoffSent(held));
    await click('Start chat');
    assert.equal(opened, 1);
    assert.match(v.host.textContent!, /This shared item was already sent/);
    await act(async () => removal.resolve());
    await flush();
    assert.equal(shareStartMessage('user-1', ITEM), null);
    assert.doesNotMatch(v.host.textContent!, /Shared to MoPilot/);
  } finally {
    clearHandoff();
    await v.close();
  }
});

test('a failed queue removal offers retry to its owner but shows nothing to a newer account', async () => {
  const r = queueRig();
  r.add(ITEM, { pairId: undefined, chatId: undefined });
  await r.queue.drain();
  const share = shareOf(r);
  const state = { user: { id: 'user-1' }, phase: 'online', generation: 1, selectedPair: 'p', pairs: [] } as any;
  let live = state;
  const runtime = { snapshot: () => live } as any;
  const v = await draw(h(ShareContext.Provider, { value: share }, h(ShareCard, { state, runtime, newChat: () => {} })));
  try {
    const later = deferred<void>();
    share.discard = () => later.promise;
    await click('Discard');
    live = { ...state, user: { id: 'different' } };
    await act(async () => later.reject(new Error('disk')));
    assert.doesNotMatch(v.host.textContent!, /Couldn't remove/);
    live = state;
    share.discard = () => Promise.reject(new Error('disk'));
    await click('Discard');
    assert.match(v.host.textContent!, /Couldn't remove this shared item/);
  } finally {
    await v.close();
  }
});
