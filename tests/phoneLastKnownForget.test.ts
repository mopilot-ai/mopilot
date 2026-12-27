// Last-known values leave with what they belong to (sign-out, a removed computer, a chat gone), and the usage ring's remembered figure serves only the first reading of a screen.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';

const lastKnownPath = '../mobile/src/remote/lastKnown';
const { forgetKnown, known, learn } = await import(lastKnownPath);
const threadCachePath = '../mobile/src/presentation/threadCache';
const { forgetRow, forgetPairRows } = await import(threadCachePath);
const accountLeavePath = '../mobile/src/accountLeave';
const { forgetComputer, leaveAccount } = await import(accountLeavePath);
const growingParsePath = '../mobile/src/presentation/growingParse';
const { parseWhole } = await import(growingParsePath);
const useUsageRingPath = '../mobile/src/components/useUsageRing';
const { useUsageRing } = await import(useUsageRingPath);
const clientPath = '../mobile/src/remote/client';
const { ownedRequest } = await import(clientPath);

afterEach(() => forgetKnown());

const key = (pair: string, chat: string) => JSON.stringify(['u1', pair, chat]);
const secret = { agent: 'Claude Code', tasks: { count: 1, title: 'npm run secret-deploy', ahead: 0, at: 1 } };

test('A: signing out, removing a computer and a chat that is gone each forget what the header last showed', async () => {
  learn(key('p', 'c1'), secret);
  learn(key('p', 'c2'), secret);
  learn(key('q', 'c3'), secret);
  forgetRow(key('p', 'c1'));
  assert.equal(known(key('p', 'c1')), undefined);
  forgetPairRows('p');
  assert.equal(known(key('p', 'c2')), undefined);
  assert.ok(known(key('q', 'c3')), 'another computer keeps its own');
  await leaveAccount({ runtime: { signOut: async () => undefined } });
  assert.equal(known(key('q', 'c3')), undefined);
});

test('A: the replies kept as they were parsed go with the account, and with a computer that is removed', async () => {
  const reply = 'the build is **red**';
  const kept = parseWhole(reply);
  assert.equal(parseWhole(reply), kept);
  await forgetComputer('p', { drafts: { forget: async () => undefined }, caches: [] });
  const again = parseWhole(reply);
  assert.notEqual(again, kept);
  await leaveAccount({ runtime: { signOut: async () => undefined } });
  assert.notEqual(parseWhole(reply), again);
});

const now = Date.now();
const win = (used: number) => ({ label: 'w', usedPercent: used, resetsAt: null, at: now, stale: false });
const memory = { windows: [{ usedPercent: 88, resetsAt: null, at: now, stale: false }] };
const state = { phase: 'online', selectedPair: 'p', generation: 1, pairs: [{ pairId: 'p', name: 'Mac' }], presence: {}, user: null };
function Ring(props: Record<string, unknown>) {
  const r = useUsageRing(props as never);
  return createElement('div', null, r.button, r.sheet);
}

test('B: the remembered figure is drawn until the first answer, and never again after a pick', async () => {
  let n = 0;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  const s = scripted(
    async (m: string) =>
      m === 'machine.hello'
        ? { capabilities: { methods: ['usage.glance'] } }
        : m === 'usage.glance'
          ? n++ === 0
            ? (await gate, { glance: { harness: 'codex', label: 'C', account: 'W', computer: null, windows: [win(10)] } })
            : await new Promise(() => undefined)
          : undefined,
    state,
  );
  const request = ownedRequest(s.runtime, state);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const label = () => host.querySelector('button')?.getAttribute('aria-label') ?? null;
  const props = { request, online: true, target: { chatId: 'c' }, macName: 'Mac', learned: () => undefined, last: memory };
  await act(async () => root.render(createElement(Ring, { ...props, identity: 'codex' })));
  assert.match(label() ?? '', /88/, 'the first frame draws what the chat last showed');
  await act(async () => release());
  for (let i = 0; i < 8; i++) await flush();
  assert.match(label() ?? '', /10/, 'the Mac answered');
  await act(async () => root.render(createElement(Ring, { ...props, identity: 'claude' })));
  for (let i = 0; i < 8; i++) await flush();
  assert.equal(label(), null, 'another agent draws nothing until its own reading is in');
  await act(async () => root.unmount());
});
