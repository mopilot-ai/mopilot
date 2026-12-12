// The widget file contract and what feeds it: tolerant reads, titles stripped, chats and usage reduced to what the widgets may keep, titles sealed as a push seals them, and the signals from the settings and the app's leaving.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNodePrimitives } from '../shared/remote/nodePrimitives.mjs';
import { contract, NOW, SECONDS } from './support/phone/widget-kit.ts';

const load = (path: string) => import(new URL(`../mobile/src/${path}`, import.meta.url).href);
const { sealTitle, openSealedTitle } = await load('push/sealedTitle.ts');
const { chatRef } = await load('push/chatRef.ts');
const { createTitleKeys } = await load('push/titleKeys.ts');
const { saveMacSettings } = await load('push/macSettings.ts');
const { onComputerTitles } = await load('widgets/signals.ts');
const { onLeaving } = await load('platform/lifecycle.ts');
const prim = createNodePrimitives();

const key = new Uint8Array(32).fill(7);
const seal = (title: string, ref = 'ref') => sealTitle({ key, ref, title, nonce: prim.randomBytes(24), seal: prim.aeadSeal });
const open = (sealed: string, ref = 'ref') => openSealedTitle({ sealed, ref, keys: [key], open: prim.aeadOpen });

test('a title sealed for the widgets opens as a push’s does, only for its own chat', () => {
  const sealed = seal('Fix\nlogin');
  assert.match(sealed, /^[A-Za-z0-9_-]+$/);
  assert.equal(open(sealed), 'Fix login');
  assert.equal(open(sealed, 'other'), null);
  // cut to what an opener takes, never through a character
  const long = seal('é'.repeat(99) + '😀😀');
  assert.equal(open(long), 'é'.repeat(99));
  assert.equal(open(seal('中'.repeat(100))), '中'.repeat(66));
});

test('the phone’s key for one computer is read alone; a missing, malformed or unreadable one is none', async () => {
  const held = new Map<string, string>([
    ['title-key.pair-1', '07'.repeat(32)],
    ['title-key.pair-2', 'zz'],
  ]);
  const keys = createTitleKeys({
    secrets: {
      get: async (name: string) => {
        if (name === 'title-key.pair-3') throw new Error('locked');
        return held.get(name) ?? null;
      },
      set: async () => {},
      remove: async () => {},
    },
    options: {},
  });
  assert.deepEqual(await keys.of('pair-1'), key);
  assert.equal(await keys.of('pair-2'), null);
  assert.equal(await keys.of('pair-3'), null);
  assert.equal(await keys.of('pair-4'), null);
});

test('files are read only when they are this version’s and whole', () => {
  for (const bad of [null, '', '[1]', '7', 'null', '{"v":2,"owner":"a"}']) {
    assert.equal(contract.parseGate(bad), null);
    assert.equal(contract.parseSnapshot(bad), null);
    assert.equal(contract.parsePush(bad), null);
  }
  assert.equal(contract.parseGate('{"v":1}'), null);
  assert.deepEqual(contract.parseGate('{"v":1,"owner":"a","pairs":["p",3]}'), { owner: 'a', titles: false, pairs: ['p'] });
  assert.deepEqual(contract.parseGate('{"v":1,"owner":"a","titles":true,"pairs":0}'), { owner: 'a', titles: true, pairs: [] });
  assert.equal(contract.parseSnapshot('{"v":1,"owner":"a","pair":"p","at":1,"needs":{},"usage":[]}'), null);
  assert.equal(contract.parseSnapshot('{"v":1,"owner":"a","pair":"p","at":1,"needs":[],"usage":{}}'), null);
  assert.equal(contract.parsePush('{"v":1,"owner":"a","ref":"r","needs":"yes","at":1}'), null);
  assert.deepEqual(contract.parsePush('{"v":1,"owner":"a","ref":"r","needs":false,"at":1,"pair":2,"st":3}'), {
    owner: 'a',
    ref: 'r',
    needs: false,
    at: 1,
  });
  assert.match(contract.computerFile('pair-1'), /^computers\/[0-9a-f]{32}\.json$/);
});

test('titles are stripped from computer and push files, and only where there were any', () => {
  const snapshot = { owner: 'a', pair: 'p', at: 1, needs: [{ ref: 'r', since: 1, st: 'x' }], seen: ['r'], usage: [] };
  const bare = contract.withoutTitles(contract.snapshotText(snapshot))!;
  assert.deepEqual(contract.parseSnapshot(bare).needs, [{ ref: 'r', since: 1 }]);
  assert.equal(contract.withoutTitles(bare), null);
  const push = contract.pushText({ owner: 'a', ref: 'r', needs: true, at: 1, pair: 'p', st: 'x' });
  assert.equal(contract.parsePush(contract.withoutTitles(push)).st, undefined);
  assert.equal(contract.withoutTitles(contract.withoutTitles(push)!), null);
  assert.equal(contract.withoutTitles('{'), null);
  assert.equal(contract.about(push, 'p', new Set(), 1), true);
  assert.equal(contract.about(push, 'q', new Set(['r']), 1), true);
  assert.equal(contract.about(push, 'q', new Set(), 1), false);
  assert.equal(contract.about(push, 'p', new Set(), 0), false);
  assert.equal(contract.about(bare, 'p', new Set(), 0), true);
  assert.equal(contract.about('{', 'p', new Set(), 0), false);
});

test('only chats that wait are listed, by handle; the title leaves only through the sealer', () => {
  const sealed: string[] = [];
  const { needs, seen } = contract.needsFrom(
    'p',
    [
      { id: 'a', state: 'waiting', title: '  ', at: 0 },
      { id: 'b', state: 'waiting', title: 'B', at: NOW },
      { id: 'c', state: 'waiting', title: 5, at: Number.NaN },
      { id: 'd', state: 'running', title: 'D' },
      { id: 'x'.repeat(301), state: 'waiting' },
    ],
    SECONDS - 5,
    (_: string, title: string) => (sealed.push(title), undefined),
  );
  assert.deepEqual(sealed, ['B']);
  assert.deepEqual(needs, [
    { ref: chatRef('p', 'b'), since: SECONDS },
    { ref: chatRef('p', 'a'), since: SECONDS - 5 },
    { ref: chatRef('p', 'c'), since: SECONDS - 5 },
  ]);
  assert.equal(seen.length, 4);
});

test('usage keeps Claude’s and Codex’s login in use, never another’s numbers in its place', () => {
  const window = { label: 'x'.repeat(60), usedPercent: 120, resetsAt: null, resetsText: null, at: NOW, stale: true };
  const account = (harness: string, extra: Record<string, unknown>) => ({
    harness,
    account: 'a',
    label: 'a',
    active: false,
    state: 'available',
    windows: Array.from({ length: 6 }, () => window),
    ...extra,
  });
  const accounts = [account('claude', {}), account('codex', { state: 'signin', active: true }), account('codex', {}), account('acp:x', {})];
  const out = contract.usageFrom(accounts, SECONDS + 10);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].harness, out[0].windows.length], ['claude', 4]);
  assert.deepEqual(out[0].windows[0], { label: 'x'.repeat(40), left: 0, resetsAt: null, at: SECONDS, stale: true });
  // a computer whose clock runs ahead: the reading is no newer than the read of it
  assert.equal(contract.usageFrom(accounts, SECONDS - 3600)[0].windows[0].at, SECONDS - 3600);
  assert.deepEqual(contract.usageFrom([account('claude', { state: 'unavailable' })], SECONDS), []);
});

test('saving the computer’s titles setting from the phone tells the widgets, and only for that setting', async () => {
  const heard: unknown[] = [];
  const off = onComputerTitles((pair: string | null, on: boolean) => heard.push([pair, on]));
  const request = Object.assign(async () => ({ titlesInPush: false, mode: 'always' }), { pair: 'pair-1' });
  await saveMacSettings(request, { titlesInPush: false });
  await saveMacSettings(request, { mode: 'always' });
  await saveMacSettings(async () => ({ titlesInPush: true, mode: 'always' }), { titlesInPush: true });
  off();
  await saveMacSettings(request, { titlesInPush: false });
  assert.deepEqual(heard, [
    ['pair-1', false],
    [null, true],
  ]);
});

test('leaving the screen is told once per leaving', () => {
  let left = 0;
  const off = onLeaving(() => left++);
  const state = (globalThis as any).__phoneAppState as (next: string) => void;
  for (const next of ['inactive', 'background', 'active', 'background']) state(next);
  off();
  assert.equal(left, 2);
  (globalThis as any).__phoneAppState = undefined;
});
