// New chat's one chip and setup sheet (words of the chip, rows of the sheet), the pasted-code and camera-off pages, and the pairing page's wait for the sheet to close.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ReactNode } from 'react';
import { act, createElement, createRoot, flush, click, sheetGone } from './support/phone/component-kit';
import { scripted, fakeMedia } from './support/phone/m3';
import { mount, chip, tap, setupChip, offers } from './support/phone/newchat-kit';

const setupPath = '../mobile/src/components/NewChatSetup';
const viewsPath = '../mobile/src/components/PairingViews';
const cardsPath = '../mobile/src/components/PairingCards';
const { computerState, setupLine, SetupChip, SetupSheet } = await import(setupPath);
const { PastedCode, CameraOff } = await import(viewsPath);
const { PairingCards } = await import(cardsPath);

async function show(node: ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await flush();
  return { host, done: async () => (await act(async () => root.unmount()), host.remove()) };
}
const labels = (host: HTMLElement) => [...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));

test('a computer is asleep by its own line or its cloud state, offline when it is not online, and well otherwise', () => {
  assert.equal(computerState(null, { online: true }), null);
  assert.equal(computerState(null, { online: false }), 'offline');
  assert.equal(computerState({ status: 'online', cloud: 'asleep' }, { online: true }), 'asleep');
  assert.equal(computerState({ status: 'offline', line: 'Asleep since 9' }, { online: true }), 'asleep');
  assert.equal(computerState({ status: 'offline', line: 'Last seen yesterday' }, { online: true }), 'offline');
  assert.equal(computerState({ status: 'online', line: 'Online · direct' }, { online: true }), null);
  assert.equal(computerState({ status: 'offline' }, { online: true }), 'offline', 'a machine without a line of its own');
});

test('the chip names agent and computer, then where the chat works; a computer that cannot answer or a Host with no folder says so instead', () => {
  const base = { agent: 'Claude Code', computer: 'Studio', place: 'app', state: null, needsFolder: false };
  assert.deepEqual(setupLine(base), { lead: 'Claude Code · Studio · app', tail: null });
  assert.deepEqual(setupLine({ ...base, agent: undefined, place: null }), { lead: 'Studio', tail: null });
  assert.deepEqual(setupLine({ ...base, state: 'asleep' }), { lead: 'Claude Code · Studio', tail: { key: 'asleep', ask: false } });
  assert.deepEqual(setupLine({ ...base, state: 'offline', needsFolder: true }).tail, { key: 'offline', ask: false });
  assert.deepEqual(setupLine({ ...base, place: null, needsFolder: true }), {
    lead: 'Claude Code · Studio',
    tail: { key: 'chooseFolder', ask: true },
  });
});

test('the chip says what it opens and what it holds; its sheet lists the rows and the draft line', async () => {
  const taps: string[] = [];
  const a = await show(
    createElement(SetupChip, {
      lead: 'Claude Code · Studio',
      tail: { text: 'Choose a folder', ask: true },
      onPress: () => taps.push('chip'),
    }),
  );
  assert.deepEqual(labels(a.host), ['New chat, Claude Code · Studio, Choose a folder']);
  await click('New chat, Claude Code · Studio, Choose a folder');
  const b = await show(createElement(SetupChip, { lead: 'Studio', tail: null, onPress: () => {} }));
  assert.ok(labels(b.host).includes('New chat, Studio'));
  const rows = ['agent', 'computer'].map((key) => ({ key, title: key, value: `${key} value`, open: () => taps.push(key) }));
  const c = await show(createElement(SetupSheet, { open: true, close: () => taps.push('close'), rows }));
  assert.match(document.body.textContent!, /Your draft stays if you close this\./);
  await click('computer, computer value');
  assert.deepEqual(taps, ['chip', 'computer']);
  for (const x of [a, b, c]) await x.done();
});

test('a picker opened from the setup sheet returns to it; every other way a sheet closes forgets that', async () => {
  const { runtime } = scripted(() => undefined);
  const v = await mount(runtime, fakeMedia().media);
  const sheetUp = () => document.body.textContent!.includes('Your draft stays');
  await tap(chip(v.host, 'Agent'));
  await click('Close');
  assert.equal(sheetUp(), true, 'the agent picker went back to the setup sheet');
  await click('Close');
  assert.equal(sheetUp(), false);
  // the model pill is not a row of the setup sheet: closing it must not bring the setup sheet back
  await click('Model, claude model Low');
  await click('Close');
  assert.equal(sheetUp(), false);
  assert.ok(setupChip());
  assert.equal(await offers('Agent'), true);
  assert.equal(sheetUp(), false);
});

test('a pasted code is never drawn: the row says it was pasted and its cross lets it go', async () => {
  let cleared = 0;
  const v = await show(createElement(PastedCode, { clear: () => cleared++ }));
  assert.match(v.host.textContent!, /Code pasted/);
  await click('Remove the pasted code');
  assert.equal(cleared, 1);
  await v.done();
});

test('the camera-off page offers Settings, the paste way and Back', async () => {
  const taps: string[] = [];
  const v = await show(
    createElement(CameraOff, { onBack: () => taps.push('back'), settings: () => taps.push('settings'), paste: () => taps.push('paste') }),
  );
  assert.match(v.host.textContent!, /Camera is off/);
  await click('Open Settings');
  await click('Paste code instead');
  await click('Back');
  assert.deepEqual(taps, ['settings', 'paste', 'back']);
  await v.done();
});

test('the pairing page opens half a second after a pairing shows, stays across confirm to finishing, and goes with the pairing', async () => {
  (globalThis as any).__phonePlatform = 'android';
  const listeners = () => ((globalThis as any).__phoneBackListeners as Array<() => boolean> | undefined) ?? [];
  const cancelled: string[] = [];
  const state = (extra: object) => ({ pendingPair: true, safetyNumber: '12345678901234567890', ...extra });
  const render = (s: object) =>
    createElement(PairingCards, { state: s, busy: false, cancel: () => cancelled.push('cancel'), again: () => {} });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(render(state({}))));
    assert.doesNotMatch(document.body.textContent!, /Waiting for your computer/, 'hidden while the sheet closes');
    assert.equal(listeners().length, 1, 'back already cancels while the page waits for the sheet');
    await sheetGone();
    assert.match(document.body.textContent!, /Waiting for your computer/);
    await act(async () => void listeners().at(-1)!());
    assert.deepEqual(cancelled, ['cancel'], 'back on the safety-number page cancels');
    await act(async () => root.render(render(state({ pairingCommit: true }))));
    assert.match(document.body.textContent!, /Finishing…/, 'no flicker from confirm to finishing');
    await act(async () => root.render(render(state({ pairCleanup: true }))));
    assert.match(document.body.textContent!, /Not connected/);
    await act(async () => void listeners().at(-1)!());
    assert.deepEqual(cancelled, ['cancel', 'cancel'], 'back on the page of a failed pairing is its Done');
    await act(async () => root.render(render({ pendingPair: false })));
    assert.doesNotMatch(document.body.textContent!, /Not connected|Waiting for your computer/);
  } finally {
    delete (globalThis as any).__phonePlatform;
    await act(async () => root.unmount());
    host.remove();
  }
});
