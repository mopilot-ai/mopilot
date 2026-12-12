// macOS's Siri & Dictation switch (electron/platform/dictationSwitch.cjs): a refused recognition is remembered, This Mac
// reads as blocked so Automatic dictation moves on, the user is offered the switch, and every helper caller sees it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { localSpeechReadiness, noSpeechReason, speechChain, SPEECH_DISABLED } from '../shared/speech.mjs';

const require = createRequire(import.meta.url);
const { createDictationSwitch, isDictationOff, DICTATION_SETTINGS, DICTATION_OFF_MS } = require('../electron/platform/dictationSwitch.cjs');
const { createSpeechStreams } = require('../electron/platform/speechStream.cjs');
const { createSpeech } = require('../electron/platform/speech.cjs');

const ready = { authorization: 'authorized', available: true, onDevice: true };

test("Apple's refusal for the switch is recognized by its reason, its code or its English words, and nothing else is", () => {
  assert.equal(isDictationOff({ reason: 'speech_disabled', message: 'Siri y Dictado están desactivados' }), true);
  assert.equal(isDictationOff(new Error('Siri and Dictation are disabled')), true);
  assert.equal(isDictationOff('Error Domain=kLSRErrorDomain Code=201 "…"'), true);
  assert.equal(isDictationOff({ message: undefined }), false);
  assert.equal(isDictationOff(new Error('kLSRErrorDomain Code=2010')), false);
  assert.equal(isDictationOff(new Error('No speech detected')), false);
  assert.equal(isDictationOff(null), false);
  assert.match(DICTATION_SETTINGS, /^x-apple\.systempreferences:com\.apple\.Keyboard-Settings/);
});

test('a refusal blocks This Mac until the user goes to the switch or the memory expires', () => {
  let now = 1_000;
  const s = createDictationSwitch({ now: () => now });
  assert.equal(s.off(), false);
  assert.equal(s.note(new Error('network down')), false, 'another failure is not the switch');
  assert.equal(s.off(), false);
  assert.deepEqual(s.status(ready), ready, 'nothing remembered: the status is the helper’s own');
  assert.equal(s.note(new Error('Siri and Dictation are disabled')), true);
  assert.deepEqual(s.status(ready), { ...ready, dictationOff: true });
  assert.equal(s.status(null), null, 'no status to add to');
  assert.equal(s.status('x'), 'x');
  now += DICTATION_OFF_MS - 1;
  assert.equal(s.off(), true);
  now += 1;
  assert.equal(s.off(), false, 'tried again once the memory expires');
  s.note({ reason: 'speech_disabled' });
  s.clear();
  assert.equal(s.off(), false, 'Open Settings clears it');
  assert.equal(createDictationSwitch().off(), false, 'defaults: Date.now and the ten-minute memory');
});

test('This Mac blocked by the switch: Automatic skips it, and the reason offers the switch rather than a generic line', () => {
  const blocked = localSpeechReadiness({ ...ready, dictationOff: true });
  assert.deepEqual(blocked, { state: 'blocked', reason: SPEECH_DISABLED });
  assert.match(String(localSpeechReadiness({ ...ready, authorization: 'denied', dictationOff: true }).reason), /Speech Recognition/);
  const choices: any[] = [
    { id: 'local', label: 'This Mac', ...blocked },
    { id: 'chatgpt', label: 'ChatGPT account', state: 'ready', reason: null },
    { id: 'credits', label: 'MoPilot credits', state: 'blocked', reason: 'Sign in' },
  ];
  assert.deepEqual(speechChain(null, choices), ['chatgpt'], 'the recording goes to the next service');
  const alone = [choices[0], { ...choices[1], state: 'blocked', reason: 'Sign in' }, choices[2]];
  assert.deepEqual(speechChain(null, alone), []);
  assert.equal(noSpeechReason(null, alone), `${SPEECH_DISABLED}. Turn it on, or sign in to a ChatGPT account or to MoPilot`);
  assert.equal(noSpeechReason('local', alone), SPEECH_DISABLED, 'a pinned This Mac keeps its own reason');
});

test("a live stream the switch stopped is remembered too, so the recording isn't sent to This Mac again", async () => {
  const started: any[] = [];
  const helper: any = Object.assign(new EventEmitter(), {
    start: async () => {},
    call: async (method: string, params: any) => (method === 'speech.stream.start' && started.push(params), { ok: true }),
  });
  const seen: unknown[] = [];
  const streams = createSpeechStreams({
    helper: () => helper,
    noteIgnored: () => {},
    dictationSwitch: { note: (e: unknown) => (seen.push(e), true) },
  });
  const sent: any[] = [];
  await streams.start('w', 'cap', 'en', (m: any) => sent.push(m));
  const { session } = started[0];
  helper.emit('speech', 'speech.stream.error', { session, message: 'Siri y Dictado están desactivados', reason: 'speech_disabled' });
  assert.deepEqual(sent, [{ error: 'On-device recognition stopped' }]);
  assert.equal((seen[0] as any).reason, 'speech_disabled');
  assert.equal((seen[0] as any).message, 'Siri y Dictado están desactivados');
});

test('the Dictate button stays when only the switch blocks This Mac, and hides when nothing could dictate', async () => {
  const f = { local: { ...ready, dictationOff: true } as any };
  const speech = createSpeech({
    prefs: () => ({ dictationLanguage: 'en' }),
    ref: () => null,
    identity: () => 'me',
    localStatus: async () => f.local,
    accounts: async () => ({ chatgpt: false, credits: false }),
    caps: async () => null,
  });
  assert.equal(await speech.available(), true, 'pressing it says how to turn Dictation on');
  f.local = { ...ready, authorization: 'denied' };
  assert.equal(await speech.available(), false);
});
