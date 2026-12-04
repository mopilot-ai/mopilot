// The rebuilt composer's voice note (plan R6): recording, transcribing, refusals and the words going to the field, through today's VoiceNote props.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, flush } from './support/phone/component-kit';
import { scripted, fakeMedia } from './support/phone/m3';
import { deferred } from './support/async-scenarios';

const voicePath = '../mobile/src/components/VoiceNote';
const clientPath = '../mobile/src/remote/client';
const deniedPath = '../mobile/src/platform/accessDenied';
const phone = mockPhoneUi();
const { VoiceNote } = await import(voicePath);
const { ownedRequest } = await import(clientPath);
const { AccessDenied } = await import(deniedPath);
import { mount, named, tap } from './support/phone/composerV2Kit';
import { mockPhoneUi } from './support/phone/phoneUiMock';

phone.set('v2');
after(() => phone.set('classic'));

function voice(over: Record<string, any> = {}, mediaOver: Record<string, any> = {}) {
  const used: string[] = [];
  const busy: boolean[] = [];
  const { runtime } = scripted((m) => (m === 'chat.transcribe' ? (over.transcribe ?? { text: ' dictated words ' }) : undefined));
  const { media, log } = fakeMedia(mediaOver);
  const props = {
    media,
    request: ownedRequest(runtime),
    caps: null,
    use: (t: string) => used.push(t),
    onBusy: (b: boolean) => void busy.push(b),
  };
  return { used, busy, log, media, props, element: createElement(VoiceNote, props) };
}

test('a voice note: Record voice note, the meter with Stop and Close dictation, Transcribing…, then the words go to the field', async () => {
  const v = voice();
  const m = await mount(v.element);
  assert.ok(named(m.host, 'Record voice note'));
  await tap(named(m.host, 'Record voice note'));
  assert.equal(named(m.host, 'Record voice note'), null, 'one recording at a time');
  assert.ok(m.host.querySelector('[aria-label^="Recording"]'), 'the meter is live');
  assert.ok(named(m.host, 'Close dictation'));
  assert.deepEqual(v.busy.slice(-1), [true]);
  await tap(named(m.host, 'Stop and transcribe'));
  assert.deepEqual(v.used, ['dictated words'], 'the transcript is handed over for editing, nothing is sent');
  assert.deepEqual(v.log.slice(0, 2), ['start', 'stop']);
  assert.ok(named(m.host, 'Record voice note'), 'ready for the next one');
  assert.deepEqual(v.busy.slice(-1), [false]);
  assert.equal(m.host.querySelector('[role="alert"]'), null);
});

test('while transcribing it says so and can be cancelled; Close dictation drops the recording', async () => {
  const slow = deferred<unknown>();
  const v = voice({ transcribe: slow.promise });
  const m = await mount(v.element);
  await tap(named(m.host, 'Record voice note'));
  await tap(named(m.host, 'Stop and transcribe'));
  assert.match(m.host.textContent!, /Transcribing…/);
  assert.equal(named(m.host, 'Stop and transcribe'), null);
  await tap(named(m.host, 'Cancel transcription'));
  await flush();
  assert.deepEqual(v.used, []);
  assert.equal(m.host.querySelector('[role="alert"]'), null, 'a cancel is not an error');
  assert.ok(named(m.host, 'Record voice note'));
  await tap(named(m.host, 'Record voice note'));
  await tap(named(m.host, 'Close dictation'));
  assert.ok(v.log.includes('cancel'));
  assert.ok(named(m.host, 'Record voice note'));
  assert.deepEqual(v.used, []);
});

test('a recording that cannot start, a refusal that needs Settings, a failed discard and a failed transcript each say why', async () => {
  const broken = voice({}, { startError: 'The microphone is busy.' });
  const a = await mount(broken.element);
  await tap(named(a.host, 'Record voice note'));
  assert.match(a.host.textContent!, /The microphone is busy\./);
  assert.ok(named(a.host, 'Record voice note'), 'it can be tried again');

  let refuse = true;
  const media: any = {
    ...fakeMedia().media,
    startRecording: async () => {
      if (refuse) throw new AccessDenied('microphone', 'Allow microphone access in Settings to dictate.');
    },
  };
  const { runtime } = scripted(() => undefined);
  const b = await mount(createElement(VoiceNote, { media, request: ownedRequest(runtime), caps: null, use: () => {} }));
  await tap(named(b.host, 'Record voice note'));
  assert.match(b.host.textContent!, /Allow microphone access in Settings/);
  assert.ok(named(b.host, 'Open Settings'));
  refuse = false;
  await tap(named(b.host, 'Record voice note'));
  assert.equal(named(b.host, 'Open Settings'), null, 'trying again clears it');

  const stuck = voice({}, { cancelError: true });
  const c = await mount(stuck.element);
  await tap(named(c.host, 'Record voice note'));
  await tap(named(c.host, 'Close dictation'));
  assert.ok(c.host.querySelector('[role="alert"]'));

  const unheard = voice({ transcribe: { text: '   ' } });
  const d = await mount(unheard.element);
  await tap(named(d.host, 'Record voice note'));
  await tap(named(d.host, 'Stop and transcribe'));
  assert.match(d.host.textContent!, /No speech was heard/);
  assert.deepEqual(unheard.used, []);
});

test('a second tap while the recorder is still opening starts nothing more, and the note says to answer the prompt', async () => {
  const opening = deferred<void>();
  const v = voice();
  let starts = 0;
  (v.media as any).startRecording = () => (starts++, opening.promise);
  const m = await mount(v.element);
  // two taps before the screen has drawn the first one: the second starts nothing
  const record = named(m.host, 'Record voice note')!;
  await act(async () => {
    record.click();
    record.click();
  });
  assert.equal(starts, 1);
  assert.match(m.host.textContent!, /answer the microphone prompt/);
  assert.equal(named(m.host, 'Record voice note')!.disabled, true);
  await act(async () => opening.resolve());
  await flush();
  assert.ok(named(m.host, 'Close dictation'));
  // leaving while recording drops the recording
  await m.render(createElement('div'));
  assert.ok(v.log.includes('cancel'));
});

test('a transcript that arrives after the view is gone is dropped, and a recorder that will not cancel on the way out is ignored', async () => {
  const slow = deferred<unknown>();
  const v = voice({ transcribe: slow.promise }, { cancelError: true });
  const m = await mount(v.element);
  await tap(named(m.host, 'Record voice note'));
  await tap(named(m.host, 'Stop and transcribe'));
  await m.render(createElement('div'));
  await act(async () => slow.resolve({ text: 'late' }));
  await flush();
  assert.deepEqual(v.used, []);
  // and one that fails late says nothing to a view that is gone
  const failing = deferred<unknown>();
  const w = voice({ transcribe: failing.promise });
  const n = await mount(w.element);
  await tap(named(n.host, 'Record voice note'));
  await tap(named(n.host, 'Stop and transcribe'));
  await n.render(createElement('div'));
  await act(async () => failing.reject(new Error('late')));
  await flush();
  assert.deepEqual(w.used, []);
});

test('classic mode keeps today’s voice note with its editable transcript', async () => {
  phone.set('classic');
  try {
    const v = voice();
    const m = await mount(v.element);
    await tap(named(m.host, 'Record voice note'));
    await tap(named(m.host, 'Stop and transcribe'));
    assert.deepEqual(v.used, [], 'the words wait for Use text');
    assert.ok(named(m.host, 'Use text'));
  } finally {
    phone.set('v2');
  }
});
