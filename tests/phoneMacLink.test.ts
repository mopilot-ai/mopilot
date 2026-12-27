// The Mac link every phone screen reads (mobile/src/macLink.ts): Connected for as long as the connection's phase says online (the relay's last word on presence does not decide); the row word, and the one line that says whose side is away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
const linkPath = '../mobile/src/macLink';
const linkModule = await import(linkPath);
const { macLink, macState, macWord, MacLinkProvider, useMacLine, useMacLink, QUEUED_LINE, APPROVAL_OFFLINE_LINE } = linkModule;

const calm = (over: object = {}) => ({ line: null, chip: null, announce: null, accessibilityValue: 'Connected', ...over });
const reconnecting = calm({ line: { kind: 'reconnecting', text: 'Reconnecting…' } });
const base = {
  phase: 'online',
  generation: 1,
  user: { id: 'u' },
  pairs: [
    { pairId: 'p1', macId: 'm1', name: 'MacBook Pro' },
    { pairId: 'p2', macId: 'm2' },
  ],
  selectedPair: 'p1',
  safetyNumber: null,
  pendingPair: false,
  pairCleanup: false,
  error: null,
  presence: {},
  reconnect: null,
  outbox: [],
};

test('the selected Mac stays connected while the phase is online, whatever the relay last said of it, and is offline once the phase says so', () => {
  assert.deepEqual(macLink(base), {
    pairId: 'p1',
    name: 'MacBook Pro',
    state: 'connected',
    online: true,
    cutOff: false,
    away: null,
    line: null,
    word: 'Connected',
    several: true,
  });
  assert.equal(macLink({ ...base, pairs: base.pairs.slice(0, 1) }).several, false, 'one computer needs no name');
  for (const presence of ['sleeping', 'gone', 'online']) {
    const link = macLink({ ...base, presence: { p1: { state: presence, lastSeen: 1 } } });
    assert.equal(link.state, 'connected', `${presence}: a gap not yet told of changes nothing on screen`);
    assert.equal(link.online, true);
    assert.equal(link.line, null);
    assert.equal(link.word, 'Connected');
  }
  for (const presence of ['sleeping', 'gone']) {
    const link = macLink({ ...base, phase: 'offline', presence: { p1: { state: presence, lastSeen: 1 } } });
    assert.equal(link.state, 'offline');
    assert.equal(link.online, false);
    assert.equal(link.name, 'MacBook Pro', 'the real name stays');
    assert.equal(link.word, presence === 'sleeping' ? 'Asleep' : 'Offline');
  }
});

test('without a connection the Mac is offline, whatever the relay last said; another paired Mac the relay sees is available', () => {
  const offline = { ...base, phase: 'offline', presence: { p1: { state: 'online', lastSeen: 1 }, p2: { state: 'online', lastSeen: 1 } } };
  assert.equal(macState(offline, 'p1'), 'available', 'reachable, but this phone is not connected to it');
  assert.equal(macLink({ ...base, phase: 'offline' }).state, 'offline');
  assert.equal(macLink({ ...base, phase: 'error' }).online, false);
  // a second Mac while the first is the live one
  assert.equal(macState({ ...base, presence: { p2: { state: 'online', lastSeen: 1 } } }, 'p2'), 'available');
  assert.equal(macState(base, 'p2'), 'offline');
  assert.equal(macWord({ ...base, presence: { p2: { state: 'online', lastSeen: 1 } } }, 'p2'), 'Available');
});

test('the one line says whose side is away: the phone’s own way, or the computer by its name; nothing while all is well', () => {
  const away = (over: object) => macLink({ ...base, phase: 'offline', calm: calm(over) });
  assert.equal(macLink({ ...base, calm: calm() }).line, null);
  assert.equal(away({ line: { kind: 'noInternet', text: 'No internet connection' } }).line, 'No internet connection');
  assert.equal(away({ chip: { kind: 'asleep' } }).line, 'MacBook Pro · Asleep');
  assert.equal(away({ chip: { kind: 'macOffline' } }).line, 'MacBook Pro · Offline');
  const quiet = { ...base, calm: calm({ line: { kind: 'macNotAnswering', text: 'Your computer isn’t answering' } }) };
  assert.deepEqual([macLink(quiet).line, macLink(quiet).online], ['Your computer isn’t answering', true], 'it is there, only silent');
  assert.equal(macLink({ ...base, phase: 'offline', calm: reconnecting }, 'p2').line, null, 'the line is about the chosen computer');
});

test('without its own way to the relay the phone claims nothing about any computer', () => {
  const presence = { p1: { state: 'gone', lastSeen: 1 }, p2: { state: 'online', lastSeen: 1 } };
  const cut = { ...base, phase: 'offline', calm: reconnecting, presence };
  assert.deepEqual([macLink(cut).cutOff, macState(cut, 'p1'), macState(cut, 'p2')], [true, 'offline', 'offline']);
  assert.deepEqual([macWord(cut, 'p1'), macWord(cut, 'p2')], ['Not connected', 'Not connected'], 'neither offline nor there');
  assert.equal(macLink({ ...cut, calm: calm({ line: { kind: 'updating', text: 'Updating…' } }) }).cutOff, false);
});

test('the link names the selected Mac, else the first paired one, and says "Computer" only for a pair that never told its name', () => {
  assert.equal(macLink({ ...base, selectedPair: null, phase: 'offline' }).pairId, 'p1');
  assert.equal(macLink(base, 'p2').name, 'Computer');
  assert.equal(macLink({ ...base, pairs: [{ pairId: 'p1', macId: 'm1', name: '  ' }] }).name, 'Computer');
  const none = macLink({ ...base, pairs: [], selectedPair: null, phase: 'ready' });
  assert.deepEqual([none.pairId, none.state, none.name, none.line], [null, 'offline', 'Computer', null]);
});

test('the lines the transcript and the approval card show while the Mac is away', () => {
  assert.equal(QUEUED_LINE, 'Will send when your computer reconnects');
  assert.match(APPROVAL_OFFLINE_LINE, /^No connection to your computer\. /, 'whichever side is away');
});

test('every screen under the provider reads the same link, and a screen drawn alone counts the Mac as connected', async () => {
  const seen: any[] = [];
  const Probe = () => (seen.push({ ...useMacLink(), line: useMacLine() }), null);
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(createElement(Probe)));
  assert.equal(seen.at(-1).online, true, 'nothing is disabled outside the app');
  await act(async () =>
    root.render(createElement(MacLinkProvider, { state: { ...base, phase: 'offline', calm: reconnecting } }, createElement(Probe))),
  );
  await flush();
  assert.equal(seen.at(-1).line, 'Reconnecting…');
  await act(async () => root.render(createElement(MacLinkProvider, { state: base }, createElement(Probe))));
  assert.equal(seen.at(-1).online, true, 'the link follows the snapshot');
  await act(async () => root.unmount());
});

test('a Mac that said it is going to sleep reads Asleep; one simply gone reads Offline, since it may have quit or lost its network; one never heard of is not connected', () => {
  const away = (presence: any) => ({ ...base, phase: 'offline', selectedPair: null, presence });
  assert.equal(macWord(away({ p1: { state: 'sleeping', lastSeen: 1 } }), 'p1'), 'Asleep');
  assert.equal(macLink(away({ p1: { state: 'sleeping', lastSeen: 1 } }), 'p1').word, 'Asleep');
  assert.equal(macWord(away({ p1: { state: 'gone', lastSeen: 1 } }), 'p1'), 'Offline');
  assert.equal(macWord(away({}), 'p1'), 'Not connected');
  assert.equal(macWord({ ...base, presence: { p1: { state: 'online', lastSeen: 1 } } }, 'p1'), 'Connected');
  assert.equal(
    macWord({ ...base, presence: { p1: { state: 'sleeping', lastSeen: 1 } } }, 'p1'),
    'Connected',
    'online phase: the connection decides, not the relay',
  );
  assert.equal(macLink({ ...base, selectedPair: null, pairs: [] } as any).word, 'Not connected', 'no computer at all');
});

test('the computer is told to be away only once the person was told, and asleep is not offline', () => {
  const presence = { p1: { state: 'gone', lastSeen: 1 } };
  const away = (over: object, more: object = {}) => macLink({ ...base, phase: 'offline', presence, calm: calm(over), ...more }).away;
  assert.equal(away({}), null, 'gone a moment ago: nothing is said yet');
  assert.equal(away({ chip: { kind: 'asleep' } }), 'asleep');
  assert.equal(away({ chip: { kind: 'macOffline' } }), 'offline');
  assert.equal(away({ line: reconnecting.line }), null, 'the phone itself is cut off');
  assert.equal(macLink({ ...base, phase: 'offline', calm: calm({ chip: { kind: 'asleep' } }) }, 'p2').away, null, 'another computer');
});
