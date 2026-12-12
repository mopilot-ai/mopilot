// The widget files following the app (mobile/src/widgets/controller.ts): the connected computer's snapshot, what survives another computer's read, and what goes at sign-out, another account, a removed computer or a titles switch turned off.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contract, NOW, OWNER, SECONDS, tick, widgetRig } from './support/phone/widget-kit.ts';

const { chatRef } = await import(new URL('../mobile/src/push/chatRef.ts', import.meta.url).href);
const REF1: string = chatRef('pair-1', 'claude:abc');
const REF2: string = chatRef('pair-1', 'thread-2');

test('connected, the app writes who may be shown and the computer’s chats, with titles only sealed', async () => {
  const r = widgetRig();
  const stop = r.widgets.start();
  await r.settle();
  assert.deepEqual(r.gate(), { owner: OWNER, titles: true, pairs: ['pair-1', 'pair-2'] });
  const snapshot = r.snapshot('pair-1');
  assert.deepEqual(snapshot.needs, [
    { ref: REF2, since: SECONDS - 30, st: `sealed(pair-1,${REF2},7)` },
    { ref: REF1, since: SECONDS - 60, st: `sealed(pair-1,${REF1},9)` },
  ]);
  assert.equal(snapshot.seen.length, 3);
  assert.equal(snapshot.at, SECONDS);
  assert.deepEqual(snapshot.usage, [
    { harness: 'claude', windows: [{ label: 'Weekly', left: 60, resetsAt: SECONDS + 100, at: SECONDS, stale: false }] },
  ]);
  for (const text of r.files.values()) assert.doesNotMatch(text, /Fix login|Ship it|claude:abc|thread-2|user-1/);
  assert.ok(r.log.includes('reload'));
  stop();
  assert.deepEqual(r.offs.sort(), ['computer', 'front', 'leaving', 'titles']);
  assert.equal(r.listeners.size + r.events.size, 0);
});

test('no title is kept unless this phone and the computer both have titles on and a key is held', async () => {
  for (const [options, theirs] of [
    [{ titles: false }, true],
    [{ titles: null }, true],
    [{ key: false }, true],
    [{}, false],
  ] as const) {
    const r = widgetRig(options);
    r.replies['push.settings.get'] = () => ({ titlesInPush: theirs });
    r.widgets.start();
    await r.settle();
    assert.equal(r.snapshot('pair-1').needs.length, 2);
    assert.ok(r.snapshot('pair-1').needs.every((row: any) => row.st === undefined));
  }
  // an older computer that cannot say, and a keychain that fails
  const old = widgetRig();
  old.replies['push.settings.get'] = () => {
    throw new Error('unknown method');
  };
  old.widgets.start();
  await old.settle();
  assert.equal(old.snapshot('pair-1').needs[0].st, undefined);
});

test('one computer’s read never erases another’s, a failed read changes nothing, and a clock set back does not hold a file', async () => {
  const r = widgetRig();
  r.widgets.start();
  await r.settle();
  r.replies['chats.recent'] = () => ({ chats: [{ id: 'claude:z', title: 'Other', state: 'waiting' }] });
  await r.change({ selectedPair: 'pair-2', generation: 2 });
  assert.equal(r.snapshot('pair-1').needs.length, 2);
  assert.deepEqual(
    r.snapshot('pair-2').needs.map((row: any) => row.since),
    [SECONDS],
  );
  const before = r.snapshot('pair-2');
  r.replies['chats.recent'] = () => {
    throw new Error('Request timed out');
  };
  await r.widgets.refresh();
  await r.settle();
  assert.deepEqual(r.snapshot('pair-2'), before);
  // a file stamped ahead (the phone's clock was set back since) is replaced like any other
  r.files.set(contract.computerFile('pair-2'), contract.snapshotText({ ...before, at: SECONDS + 5000 }));
  r.replies['chats.recent'] = () => ({ chats: [] });
  await r.widgets.refresh();
  await r.settle();
  assert.deepEqual([r.snapshot('pair-2').at, r.snapshot('pair-2').needs.length], [SECONDS, 0]);
});

test('a usage read that fails keeps the one read before, only of the same account', async () => {
  const r = widgetRig();
  r.widgets.start();
  await r.settle();
  r.replies['usage.get'] = () => ({ nonsense: true });
  await r.widgets.refresh();
  await r.settle();
  assert.equal(r.snapshot('pair-1').usage.length, 1);
  r.files.set(contract.computerFile('pair-1'), contract.snapshotText({ ...r.snapshot('pair-1'), owner: 'someone' }));
  await r.widgets.refresh();
  await r.settle();
  assert.deepEqual(r.snapshot('pair-1').usage, []);
});

test('sign-out wipes at once and again after a write under way; a read begun before writes nothing', async () => {
  const r = widgetRig();
  let release: (v: unknown) => void = () => {};
  r.replies['usage.get'] = () => new Promise((resolve) => (release = resolve));
  r.widgets.start();
  for (let i = 0; i < 20; i++) await tick();
  // told without waiting: the read under way has not answered
  Object.assign(r.state, { phase: 'signedOut', user: null, pairs: [], selectedPair: null });
  for (const fn of r.listeners) fn();
  for (let i = 0; i < 20; i++) await tick();
  assert.equal(r.files.size, 0);
  release({ scope: 'local', accounts: [] });
  await r.settle();
  assert.equal(r.files.size, 0);
  const wipes = r.log.filter((entry) => entry === 'wipe').length;
  assert.ok(wipes >= 2);
  // told again, nothing more happens
  await r.change({});
  assert.equal(r.log.filter((entry) => entry === 'wipe').length, wipes);
});

test('at a launch nobody is signed in to, what was left behind goes; loading and a nameless state decide nothing', async () => {
  const r = widgetRig();
  r.files.set('gate.json', 'left over');
  Object.assign(r.state, { phase: 'loading', user: null });
  r.widgets.start();
  await r.settle();
  await r.change({ phase: 'error' });
  assert.equal(r.files.get('gate.json'), 'left over');
  await r.change({ phase: 'signedOut' });
  assert.equal(r.files.size, 0);
});

test('another account finds nothing of the one before', async () => {
  const r = widgetRig();
  r.widgets.start();
  await r.settle();
  r.replies['chats.recent'] = () => ({ chats: [] });
  await r.change({ user: { id: 'user-2' }, pairs: [{ pairId: 'pair-1' }], generation: 2 });
  assert.notEqual(r.gate().owner, OWNER);
  assert.equal(r.snapshot('pair-1').needs.length, 0);
  assert.equal(r.snapshot('pair-1').owner, r.gate().owner);
});

test('a gate another account left, found at launch, takes its files with it', async () => {
  const r = widgetRig();
  r.files.set('gate.json', contract.gateText({ owner: 'someone', titles: true, pairs: ['pair-9'] }));
  r.files.set('computers/old.json', 'x');
  Object.assign(r.state, { phase: 'ready', selectedPair: null });
  r.widgets.start();
  await r.settle();
  assert.deepEqual([...r.files.keys()], ['gate.json']);
});

test('a removed computer’s data goes, with every push that may be its own; the others stay', async () => {
  const r = widgetRig();
  r.widgets.start();
  await r.settle();
  await r.change({ selectedPair: 'pair-2', generation: 2 });
  const kept = r.snapshot('pair-1').seen[0];
  r.push('mine', { pair: 'pair-1' });
  r.push('gone', { pair: 'pair-2' });
  r.push(kept);
  r.push('unknown');
  r.push('stale', { pair: 'pair-1', at: SECONDS - 90_000 });
  r.push('other', { owner: 'someone' });
  r.files.set('pushes/broken.json', '{');
  await r.change({ pairs: [{ pairId: 'pair-1' }], selectedPair: null, phase: 'ready' });
  assert.equal(r.snapshot('pair-2'), null);
  assert.deepEqual(
    [...r.files.keys()].filter((name) => name.startsWith('pushes/')).sort(),
    ['pushes/mine.json', `pushes/${kept}.json`].sort(),
  );
  assert.deepEqual(r.gate().pairs, ['pair-1']);
});

test('with no computer removed, a push nobody can place yet stays', async () => {
  const r = widgetRig();
  r.widgets.start();
  await r.settle();
  r.push('unknown');
  await r.change({ pairs: [{ pairId: 'pair-1' }, { pairId: 'pair-2' }, { pairId: 'pair-3' }] });
  assert.ok(r.files.has('pushes/unknown.json'));
});

test('turning titles off on this phone takes every sealed title out, and on again reads anew', async () => {
  const r = widgetRig({ soonMs: 0 });
  r.widgets.start();
  await r.settle();
  r.push('abc', { pair: 'pair-1', st: 'sealed' });
  r.push('bare');
  r.choice.titles = false;
  r.fired.titles();
  await r.settle();
  assert.equal(r.gate().titles, false);
  for (const text of r.files.values()) assert.doesNotMatch(text, /sealed/);
  // told again with nothing changed: no work
  const writes = r.log.length;
  r.fired.titles();
  await r.settle();
  assert.equal(r.log.length, writes);
  r.choice.titles = true;
  r.fired.titles();
  await new Promise((resolve) => setTimeout(resolve, 5));
  await r.settle();
  assert.equal(r.gate().titles, true);
  assert.ok(r.snapshot('pair-1').needs[0].st);
});

test('titles turned off on the computer leave at the next read, its pushes’ too, but not another computer’s', async () => {
  const r = widgetRig();
  r.widgets.start();
  await r.settle();
  r.push('abc', { pair: 'pair-1', st: 'sealed-a' });
  r.push('new', { pair: 'pair-1', st: 'sealed-later', at: SECONDS + 5 });
  r.push('def', { pair: 'pair-2', st: 'sealed-b' });
  r.replies['push.settings.get'] = () => ({ titlesInPush: false });
  r.fired.leaving();
  await r.settle();
  assert.equal(r.snapshot('pair-1').needs[0].st, undefined);
  assert.doesNotMatch(r.files.get('pushes/abc.json')!, /sealed/);
  assert.match(r.files.get('pushes/new.json')!, /sealed-later/);
  assert.match(r.files.get('pushes/def.json')!, /sealed-b/);
});

test('titles saved off for a computer from this phone leave at once, with the computer unreachable', async () => {
  const r = widgetRig();
  r.widgets.start();
  await r.settle();
  r.push('abc', { pair: 'pair-1', st: 'sealed-a', at: SECONDS + 5 });
  r.push('def', { pair: 'pair-2', st: 'sealed-b' });
  r.replies['chats.recent'] = () => {
    throw new Error('Connection closed');
  };
  r.fired.computer('pair-1', false);
  await r.settle();
  assert.equal(r.snapshot('pair-1').needs[0].st, undefined);
  assert.doesNotMatch(r.files.get('pushes/abc.json')!, /sealed/);
  assert.match(r.files.get('pushes/def.json')!, /sealed-b/);
  // turned on, or a computer nobody named: only a read
  const reads = r.calls.length;
  r.fired.computer('pair-1', true);
  r.fired.computer(null, false);
  await r.settle();
  assert.ok(r.calls.length > reads);
  assert.match(r.files.get('pushes/def.json')!, /sealed-b/);
});

test('titles turned off while the computer answers are not written', async () => {
  const r = widgetRig();
  let release: (v: unknown) => void = () => {};
  r.replies['usage.get'] = () => new Promise((resolve) => (release = resolve));
  r.widgets.start();
  for (let i = 0; i < 20; i++) await tick();
  r.choice.titles = false;
  release({ scope: 'local', accounts: [] });
  await r.settle();
  assert.equal(r.snapshot('pair-1').needs[0].st, undefined);
});

test('chat and key events share one read; foreground and leaving read again; reads asked for during one follow it', async () => {
  const r = widgetRig({ soonMs: 1 });
  const stop = r.widgets.start();
  await r.settle();
  const reads = () => r.calls.filter((method) => method === 'chats.recent').length;
  const first = reads();
  for (const fn of r.events) {
    fn({ kind: 'event', ev: 'chats.changed' });
    fn({ kind: 'event', ev: 'push.titleKey' });
    fn({ kind: 'event', ev: 'chat.delta' });
    fn({ kind: 'reply', ev: 'chats.changed' });
  }
  await new Promise((resolve) => setTimeout(resolve, 10));
  await r.settle();
  assert.equal(reads(), first + 1);
  r.fired.front();
  r.fired.leaving();
  await r.settle();
  assert.equal(reads(), first + 3);
  // offline, nothing is asked of the computer
  await r.change({ phase: 'offline' });
  await r.widgets.refresh();
  assert.equal(reads(), first + 3);
  for (const fn of r.events) fn({ kind: 'event', ev: 'chats.changed' });
  stop();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(reads(), first + 3);
});

test('a computer removed while it was being read is not written; a store that fails is survived', async () => {
  const r = widgetRig();
  let release: (v: unknown) => void = () => {};
  r.replies['usage.get'] = () => new Promise((resolve) => (release = resolve));
  r.widgets.start();
  for (let i = 0; i < 20; i++) await tick();
  r.state.pairs = [{ pairId: 'pair-2' }];
  release({ scope: 'local', accounts: [] });
  await r.settle();
  assert.equal(r.snapshot('pair-1'), null);
  const broken = widgetRig({ clock: false });
  broken.store.wipe = async () => {
    throw new Error('disk');
  };
  broken.store.reload = async () => {
    throw new Error('no widgets');
  };
  broken.widgets.start();
  await broken.settle();
  assert.ok(broken.snapshot('pair-1').at > NOW / 1000 - 1e9);
  await broken.change({ phase: 'signedOut', user: null });
  assert.ok(broken.gate());
});

test('a wipe that overtakes a gate being written leaves nothing', async () => {
  const r = widgetRig();
  Object.assign(r.state, { phase: 'ready', selectedPair: null });
  r.widgets.start();
  Object.assign(r.state, { phase: 'signedOut', user: null });
  for (const fn of r.listeners) fn();
  await r.settle();
  assert.equal(r.files.size, 0);
});

test('a read under way when a computer’s titles are saved off keeps none, whatever it was told before', async () => {
  const r = widgetRig();
  let release: (v: unknown) => void = () => {};
  r.replies['usage.get'] = () => new Promise((resolve) => (release = resolve));
  r.widgets.start();
  for (let i = 0; i < 20; i++) await tick();
  r.fired.computer('pair-1', false);
  r.replies['push.settings.get'] = () => ({ titlesInPush: false });
  r.replies['usage.get'] = () => ({ scope: 'local', accounts: [] });
  const writes: string[] = [];
  const write = r.store.write;
  r.store.write = async (name: string, text: string) => (writes.push(text), write(name, text));
  release({ scope: 'local', accounts: [] });
  await r.settle();
  for (const text of writes) assert.doesNotMatch(text, /sealed/);
  assert.equal(r.snapshot('pair-1').needs.length, 2);
});

test('stopping drops a read still waiting for its moment', async () => {
  const r = widgetRig();
  const stop = r.widgets.start();
  await r.settle();
  const reads = r.calls.length;
  for (const fn of r.events) fn({ kind: 'event', ev: 'chats.changed' });
  stop();
  await r.settle();
  assert.equal(r.calls.length, reads);
});

test('a push the extension replaces while the app tidies is neither rewritten with the old words nor removed', async () => {
  const r = widgetRig();
  r.widgets.start();
  await r.settle();
  r.push('abc', { pair: 'pair-1', st: 'sealed-a' });
  r.push('old', { pair: 'pair-1', at: SECONDS - 90_000 });
  const list = r.store.list;
  const done = contract.pushText({ owner: r.gate().owner, ref: 'abc', needs: false, at: SECONDS });
  const fresh = contract.pushText({ owner: r.gate().owner, ref: 'old', needs: true, at: SECONDS });
  r.store.list = async (folder: string) => {
    const found = await list(folder);
    if (folder === 'pushes') {
      r.files.set('pushes/abc.json', done);
      r.files.set('pushes/old.json', fresh);
    }
    return found;
  };
  r.choice.titles = false;
  r.fired.titles();
  await r.settle();
  assert.equal(r.files.get('pushes/abc.json'), done);
  assert.equal(r.files.get('pushes/old.json'), fresh);
});
