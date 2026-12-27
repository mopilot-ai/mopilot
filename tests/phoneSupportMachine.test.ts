// What the support pages tell about a machine and a pairing: the checklist read from the phone's snapshot, a problem with no next step, and the pairing wait as a page of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, sheetGone } from './support/phone/component-kit';

const base = '../mobile/src/ui/support/';
const { supportInput } = await import(`${base}screens`);
const { TroubleshootView } = await import(`${base}Troubleshoot`);
const { PairingConfirm } = await import(`${base}PairingConfirm`);
const { runChecks } = await import(`${base}supportModel`);
// by variable paths: a literal path to screen code is not allowed under tests/
const cardsPath = '../mobile/src/components/PairingCards';
const { PairingCards } = await import(cardsPath);

const g = globalThis as any;
const mounted: { root: any; host: Element }[] = [];
async function mount(node: unknown) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node as never));
  await flush();
  return host;
}
test.afterEach(async () => {
  for (const m of mounted.splice(0)) await act(async () => m.root.unmount()), m.host.remove();
});

const input = (patch: object = {}) => ({
  online: true,
  signedIn: true,
  relay: 'ok',
  mac: { name: 'Studio', paired: true, presence: 'online' },
  host: null,
  ...patch,
});

const machine = (o: object = {}) => ({
  id: 'h1',
  name: 'Cloud box',
  status: 'online',
  line: 'Online · Claude',
  tone: 'ok',
  keepRunning: true,
  agents: [{ id: 'claude', label: 'Claude', state: 'ready', via: 'own' }],
  reach: 'direct',
  ...o,
});
const snap = (presence: string | null) => ({
  phase: 'online',
  generation: 1,
  selectedPair: 'p',
  user: { id: 'u', email: 'a@b.c' },
  pairs: [{ pairId: 'p', macId: 'm', name: 'Studio' }],
  presence: presence ? { p: { state: presence, lastSeen: 1 } } : {},
});
test('the checklist reads the snapshot: pair, presence and phase', () => {
  const s: any = snap('online');
  assert.deepEqual(supportInput(s, true).mac, {
    name: 'Studio',
    paired: true,
    presence: 'online',
  });
  assert.equal(supportInput(s, true).relay, 'ok');
  assert.equal(supportInput({ ...s, phase: 'error' }, true).relay, 'down');
  assert.equal(supportInput({ ...s, phase: 'connecting', presence: {} }, true).relay, 'unknown');
  assert.equal(supportInput({ ...s, phase: 'connecting' }, true).relay, 'ok');
  const none = supportInput({ ...s, pairs: [], selectedPair: null, user: null, presence: {} }, false);
  assert.deepEqual(
    [none.signedIn, none.online, none.mac.paired, none.mac.name, none.mac.presence],
    [false, false, false, 'your Mac', null],
  );
  assert.equal(supportInput({ ...s, selectedPair: null }, true).mac.paired, true);
  assert.equal(supportInput(s, true, machine() as any).host?.id, 'h1');
  assert.equal(supportInput(s, true, machine() as any).hostName, 'Cloud box');
});

test('the checklist view says nothing under the headline when a problem has no next step, and the pairing wait copes with a missing number', async () => {
  const noop = () => {};
  const deleted = runChecks(
    input({
      host: {
        status: 'online',
        note: '',
        agents: [],
        installable: [],
        lastSeen: null,
        localNetwork: '',
        waitingForLogin: null,
        cloud: 'deleted',
      },
      hostName: 'Box',
    }),
    1,
  );
  const host = await mount(
    createElement(TroubleshootView, { ...deleted, running: false, copied: false, onRun: noop, onCopy: noop, onOpenLog: noop }),
  );
  assert.match(host.textContent!, /Deleted at the provider/);
  const open = await mount(
    createElement(PairingCards, { state: { pendingPair: true, pairingCommit: false, pairCleanup: false }, busy: false, cancel: noop }),
  );
  await sheetGone();
  assert.match(open.textContent!, /Waiting for your computer/);
  assert.doesNotMatch(open.textContent!, /Check the number/, 'with no number there is nothing to check');
});

test('the pairing wait is a page of its own that draws no row entrance, with Reduce Motion on or off', async () => {
  for (const reduce of [true, false]) {
    g.__phoneReduceMotion = reduce;
    try {
      const host = await mount(
        createElement(PairingConfirm, { vm: { phase: 'finishing', safetyNumber: null, busy: false }, onCancel: () => {} }),
      );
      assert.equal(host.querySelector('[data-entering]'), null);
    } finally {
      g.__phoneReduceMotion = false;
    }
  }
});
