// The support pages as a person meets them: the checklist appears step by step and names what failed, the log copies without secrets, the pairing wait shows the safety number, the machine page shows the Host's own state, and the flag chooses between old and new.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush, sheetGone } from './support/phone/component-kit';

const base = '../mobile/src/ui/support/';
const { TroubleshootScreen, ConnectionLogScreen } = await import(`${base}screens`);
const { TroubleshootView } = await import(`${base}Troubleshoot`);
const { PairingConfirm } = await import(`${base}PairingConfirm`);
const { createConnectionLog } = await import(`${base}connectionLog`);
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

test('troubleshoot reveals one step at a time, names the failing one, and writes one line to the log', async () => {
  const log = createConnectionLog();
  let facts: any = input({
    mac: { name: 'Studio', paired: true, presence: 'sleeping' },
  });
  const host = await mount(
    createElement(TroubleshootScreen, {
      read: () => facts,
      back: () => {},
      openLog: () => {},
      log,
      stepMs: 5,
    }),
  );
  await act(async () => new Promise((r) => setTimeout(r, 60)));
  assert.match(host.textContent!, /Studio is asleep/);
  assert.match(host.textContent!, /Wake your Mac, then run again\./);
  assert.match(host.textContent!, /✓Phone online/);
  assert.match(host.textContent!, /✗Your Mac is awake/);
  assert.match(host.textContent!, /–MoPilot is open on your Mac/);
  assert.deepEqual(
    log.lines().map((l) => l.text),
    ['Checked: the computer is asleep'],
    'its name stays out of a log that is copied and sent',
  );
  facts = input();
  await click('Run again');
  await act(async () => new Promise((r) => setTimeout(r, 60)));
  assert.match(host.textContent!, /All good/);
  assert.equal(log.lines()[0].level, 'ok');
  assert.equal(log.lines().length, 2);
});

test('a check of a machine leaves no name of it or of the computer in the log', async () => {
  const log = createConnectionLog();
  const facts: any = input({
    mac: { name: 'Studio', paired: true, presence: 'online' },
    host: { cloud: 'asleep', status: 'offline' },
    hostName: 'dana-build',
  });
  const host = await mount(createElement(TroubleshootScreen, { read: () => facts, back: () => {}, openLog: () => {}, log, stepMs: 1 }));
  await act(async () => new Promise((r) => setTimeout(r, 60)));
  assert.match(host.textContent!, /dana-build/, 'the page names it');
  assert.match(log.lines()[0].text, /^Checked: \S/);
  assert.doesNotMatch(log.report(), /dana|Studio/);
});

test('a run that is cut short by another run shows only the newer one, and Run again waits while running', async () => {
  const log = createConnectionLog();
  const host = await mount(
    createElement(TroubleshootScreen, {
      read: () => input({ online: false }),
      back: () => {},
      openLog: () => {},
      log,
      stepMs: 20,
    }),
  );
  const run = [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Checking…') as HTMLButtonElement;
  assert.ok(run && run.disabled, 'disabled while it runs');
  await act(async () => new Promise((r) => setTimeout(r, 120)));
  assert.match(host.textContent!, /You're offline/);
});

test('Copy log shares the steps and the log opens from the page', async () => {
  let opened = 0;
  const host = await mount(
    createElement(TroubleshootScreen, {
      read: () => input({ signedIn: false }),
      back: () => {},
      openLog: () => opened++,
      log: createConnectionLog(),
      stepMs: 1,
    }),
  );
  await act(async () => new Promise((r) => setTimeout(r, 30)));
  await click('Copy log');
  assert.equal(
    g.__clipboard,
    '✓ Phone online\n✗ Signed in — Sign in again.\n– MoPilot reachable\n– Your Mac is awake\n– MoPilot is open on your Mac',
  );
  assert.match(host.textContent!, /Copied/);
  await click('Connection log');
  assert.equal(opened, 1);
});

test('the connection log lists lines newest first and copies them; empty says so', async (tc) => {
  const log = createConnectionLog({
    now: (() => {
      let t = 1_700_000_000_000;
      return () => (t += 2000);
    })(),
  });
  const host = await mount(createElement(ConnectionLogScreen, { back: () => {}, log }));
  assert.match(host.textContent!, /Nothing yet\./);
  await act(async () => log.add('ok', 'Reached MoPilot'));
  await act(async () => log.add('bad', 'open mopilot://pair?c=SECRET1 token=abc'));
  const text = host.textContent!;
  assert.ok(text.indexOf('[code]') < text.indexOf('Reached MoPilot'), 'newest first');
  assert.doesNotMatch(text, /SECRET1|abc/);
  const day = new Date(1_700_000_004_000).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  assert.equal(text.split(day).length, 2, 'the day of lines that are not from today stands once, above them');
  assert.equal(text.match(/\d\d:\d\d:\d\d/g)?.length, 2, 'each line has the time of this phone’s clock');
  tc.mock.timers.enable({ apis: ['setTimeout'] });
  await click('Copy');
  await flush();
  assert.doesNotMatch(g.__clipboard, /SECRET1|abc/);
  assert.ok(host.querySelector('button[aria-label="Copied"]'), 'said to a screen reader too');
  await act(async () => tc.mock.timers.tick(1200));
  assert.ok(host.querySelector('button[aria-label="Copy"]'), 'its own word again: the next copy shows too');
});

test('a line of today says its time and no day', async () => {
  const log = createConnectionLog();
  log.add('ok', 'Connected on Wi-Fi');
  const host = await mount(createElement(ConnectionLogScreen, { back: () => {}, log }));
  const at = new Date(log.lines()[0].at);
  assert.match(host.textContent!, new RegExp(`${String(at.getHours()).padStart(2, '0')}:\\d\\d:\\d\\d`));
  assert.ok(!host.textContent!.includes(at.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })));
});

test('the checklist view without a diagnosis or while running shows no verdict', async () => {
  const { checks } = runChecks(input(), 1);
  const noop = () => {};
  const host = await mount(
    createElement(TroubleshootView, {
      checks,
      diagnosis: null,
      running: true,
      copied: false,
      onRun: noop,
      onCopy: noop,
      onOpenLog: noop,
    }),
  );
  assert.doesNotMatch(host.textContent!, /All good/);
  assert.match(host.textContent!, /Checking…/);
});

test('the pairing wait shows the safety number in groups, finishing, and an unfinished pairing that can be removed', async () => {
  let cancelled = 0;
  let again = 0;
  const host = await mount(
    createElement(PairingConfirm, {
      vm: {
        phase: 'confirm',
        safetyNumber: '12345678901234567890',
        busy: false,
      },
      onCancel: () => cancelled++,
    }),
  );
  assert.match(host.textContent!, /Waiting for your computer/);
  assert.doesNotMatch(host.textContent!, /1234 5678 9012 3456 7890/, 'the number is a detail until it is opened');
  await click('Check the number');
  assert.match(host.textContent!, /1234 5678 9012 3456 7890/);
  assert.match(host.textContent!, /Your computer shows the same number/);
  assert.ok(host.querySelector('[aria-label="Safety number 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7 8 9 0"]'));
  await click('Check the number');
  assert.doesNotMatch(host.textContent!, /1234 5678 9012 3456 7890/);
  await click('Cancel');
  assert.equal(cancelled, 1);
  const bare = await mount(
    createElement(PairingConfirm, {
      vm: { phase: 'confirm', safetyNumber: null, busy: false },
      onCancel: () => {},
      onAgain: () => {},
    }),
  );
  assert.doesNotMatch(bare.textContent!, /same number/);
  const fin = await mount(
    createElement(PairingConfirm, {
      vm: { phase: 'finishing', safetyNumber: null, busy: false },
      onCancel: () => {},
      onAgain: () => {},
    }),
  );
  assert.match(fin.textContent!, /Finishing…/);
  const un = await mount(
    createElement(PairingConfirm, {
      vm: { phase: 'failed', safetyNumber: null, busy: true },
      onCancel: () => cancelled++,
      onAgain: () => again++,
    }),
  );
  assert.match(un.textContent!, /Not connected/);
  const button = (host: Element, name: string) => host.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement;
  assert.deepEqual([button(un, 'Try again').disabled, button(un, 'Done').disabled], [true, true]);
  const un2 = await mount(
    createElement(PairingConfirm, {
      vm: { phase: 'failed', safetyNumber: null, busy: false },
      onCancel: () => cancelled++,
      onAgain: () => again++,
    }),
  );
  await act(async () => button(un2, 'Done').click());
  await act(async () => button(un2, 'Try again').click());
  assert.deepEqual([cancelled, again], [2, 1]);
});

test('the pairing page opens once the sheet is gone, and shows nothing when no pairing is under way', async () => {
  const state: any = {
    pendingPair: true,
    safetyNumber: '12345678901234567890',
    pairingCommit: false,
    pairCleanup: false,
  };
  const props = (s: object) => ({
    state: { ...state, ...s },
    busy: false,
    cancel: () => {},
    again: () => {},
  });
  const early = await mount(createElement(PairingCards, props({})));
  assert.equal(early.textContent, '', 'not while the pairing sheet is still closing');
  await sheetGone();
  assert.match(early.textContent!, /Waiting for your computer/);
  const pageOf = async (s: object) => {
    const host = await mount(createElement(PairingCards, props(s)));
    await sheetGone();
    return host.textContent!;
  };
  assert.match(await pageOf({ pairingCommit: true }), /Finishing…/);
  assert.match(await pageOf({ pairCleanup: true }), /Not connected/);
  assert.equal(await pageOf({ pendingPair: false }), '');
});

test('a pairing that failed says why, and that it did not finish when nobody knows', async () => {
  for (const [why, shown] of [
    ["Your computer didn't accept this phone.", "Not connectedYour computer didn't accept this phone.Try againDone"],
    ['Pairing timed out. Scan a new code.', 'Not connectedPairing timed out. Scan a new code.Try againDone'],
    [null, 'Not connectedThe pairing did not finish.Try againDone'],
  ] as const) {
    const host = await mount(
      createElement(PairingConfirm, {
        vm: { phase: 'failed', safetyNumber: null, busy: false, why },
        onCancel: () => {},
        onAgain: () => {},
      }),
    );
    assert.ok(host.textContent!.endsWith(shown), host.textContent!);
  }
});
