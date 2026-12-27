// The connection log holds what happened to the connection: each loss with its reason, each return with how long it took, and a computer that went to sleep.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const notesPath = '../mobile/src/connectionNotes.ts';
const logPath = '../mobile/src/ui/support/connectionLog.ts';
const { createConnectionNotes } = await import(notesPath);
const { connectionLog } = await import(logPath);

const link = (patch: object = {}) => ({ state: 'down', cause: null, upSince: null, downSince: null, epoch: 1, checking: false, ...patch });
function noted() {
  const lines: string[] = [];
  return { lines, notes: createConnectionNotes((level: string, text: string) => lines.push(`${level}: ${text}`)) };
}

test('a gap is one line when it begins, one per reason while it lasts, and one with its length when it ends', () => {
  const { lines, notes } = noted();
  notes.link(link({ downSince: 1000 }), 'wifi');
  notes.link(link({ state: 'up', upSince: 1200 }), 'wifi');
  notes.link(link({ state: 'up', upSince: 1200, checking: true }), 'wifi');
  notes.link(link({ cause: 'checkFailed', downSince: 5000 }), 'cellular');
  for (const epoch of [2, 3, 4]) notes.link(link({ cause: 'dialFailed', downSince: 5000, epoch }), 'cellular');
  notes.link(link({ state: 'up', upSince: 17_200, epoch: 5 }), 'cellular');
  assert.deepEqual(lines, [
    'ok: Connected on Wi-Fi',
    'warn: Connection lost: no answer in time',
    'warn: Not connected: the relay did not answer',
    'ok: Connected on mobile data after 12 s',
  ]);
});

test('a connection let go of is told as that, not as a loss, and the same reason is told again in the next gap', () => {
  const { lines, notes } = noted();
  notes.link(link({ state: 'idle' }), 'unknown');
  notes.link(link({ cause: 'offline', downSince: 1 }), 'unknown');
  notes.link(link({ state: 'up', upSince: 400 }), 'other');
  notes.link(link({ state: 'idle' }), 'other');
  notes.link(link({ cause: 'offline', downSince: 900 }), 'none');
  assert.deepEqual(lines, [
    'warn: Not connected: this phone has no internet',
    'ok: Connected',
    'info: Connection closed while it was not needed',
    'warn: Not connected: this phone has no internet',
  ]);
});

test('a connection this phone lets go to open another is told with its own reason, not as a loss', () => {
  const { lines, notes } = noted();
  const up = (epoch: number) => notes.link(link({ state: 'up', upSince: epoch * 1000, epoch }), 'other');
  up(1);
  for (const [i, reason] of ['network changed', 'late wake', 'another computer', 'token expired'].entries()) {
    notes.closing(reason);
    notes.link(link({ cause: 'closed', downSince: (i + 1) * 1000, epoch: i + 1 }), 'other');
    up(i + 2);
  }
  // an end this phone did not make says nothing first, and a reason of a change that is over is not said again
  notes.link(link({ cause: 'closed', downSince: 5000, epoch: 5 }), 'other');
  assert.deepEqual(
    lines.filter((line) => !line.includes(': Connected')),
    [
      'info: Reconnecting: this phone changed networks',
      'info: Reconnecting: the app was away',
      'info: Reconnecting: another computer was chosen',
      'info: Reconnecting: its sign-in ran out',
      // a relay that restarts, a network that is gone and a write that failed all end the socket alike
      'warn: Connection lost: the network or the relay ended it',
    ],
  );
});

test('without a network, and after a question nobody answered, the reason is the network or the silence, not the redial', () => {
  const { lines, notes } = noted();
  notes.link(link({ state: 'up', upSince: 1 }), 'other');
  notes.closing('network changed');
  notes.link(link({ cause: 'offline', downSince: 2 }), 'none');
  notes.link(link({ state: 'up', upSince: 3 }), 'other');
  notes.closing('ping unanswered');
  notes.link(link({ cause: 'checkFailed', downSince: 4 }), 'other');
  assert.deepEqual(lines, [
    'ok: Connected',
    'warn: Connection lost: this phone has no internet',
    'ok: Connected',
    'warn: Connection lost: no answer in time',
  ]);
});

test('an end the person has to act on says why, once, and is not called a connection nobody needed', () => {
  const { lines, notes } = noted();
  notes.link(link({ state: 'up', upSince: 1 }), 'other');
  notes.ended('disabled');
  notes.link(link({ state: 'idle' }), 'other');
  notes.link(link({ state: 'up', upSince: 2 }), 'other');
  notes.link(link({ state: 'idle' }), 'other');
  assert.deepEqual(lines, [
    'ok: Connected',
    'warn: Not connected: this account is switched off',
    'ok: Connected',
    'info: Connection closed while it was not needed',
  ]);
});

test('a computer is told when it comes, sleeps or goes, without its name; the one on the screens is "the computer"', () => {
  const { lines, notes } = noted();
  notes.computers({ a: { state: 'online', lastSeen: 1 }, b: { state: 'gone', lastSeen: null } }, 'a');
  notes.computers({ a: { state: 'online', lastSeen: 2 }, b: { state: 'gone', lastSeen: null } }, 'a');
  notes.computers({ a: { state: 'sleeping', lastSeen: 2 }, b: { state: 'online', lastSeen: 3 } }, 'a');
  assert.deepEqual(lines, [
    'ok: The computer is online',
    'info: Another computer is offline',
    'info: The computer went to sleep',
    'ok: Another computer is online',
  ]);
});

test('a changed network and an account switched off are told as what they are by the phone’s own connection', async (t) => {
  rig.reset();
  connectionLog.clear();
  const time = rig.timers(t);
  const runtime = await rig.online();
  await time.advance(5000, 500);
  rig.network('cellular');
  await time.advance(3000, 200);
  rig.close(4423);
  await time.advance(500);
  // newest first
  const texts = connectionLog.lines().map((line: { text: string }) => line.text);
  assert.equal(texts[0], 'Not connected: this account is switched off');
  assert.match(texts[1], /^Connected on mobile data/);
  assert.equal(texts[2], 'Reconnecting: this phone changed networks');
  assert.ok(!texts.some((text: string) => /^Connection (lost|closed)/.test(text)), texts.join(' | '));
  runtime.disconnect();
});

test('the phone’s own connection writes them: a silent socket, its replacement and a computer that sleeps are in the log', async (t) => {
  rig.reset();
  connectionLog.clear();
  const time = rig.timers(t);
  rig.state.ping = 'lose';
  const runtime = await rig.online();
  await time.advance(13_000, 500);
  rig.presence('p_first', 'sleeping');
  await time.advance(100);
  const texts = connectionLog.lines().map((line: { text: string }) => line.text);
  assert.equal(texts[0], 'The computer went to sleep');
  assert.ok(texts.includes('Connection lost: no answer in time'), texts.join(' | '));
  assert.ok(texts.filter((text: string) => text.startsWith('Connected')).length >= 2, texts.join(' | '));
  runtime.disconnect();
});
