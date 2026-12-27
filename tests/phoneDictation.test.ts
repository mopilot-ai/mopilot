// Dictating on the phone (#6151 G5): the mic listens at once and the words appear in the draft as they are said; typing, sending, another app or leaving ends it without losing text; refusals lead to Settings; the computer's ear is one tap away.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { mountComposer, unmountComposers } from './support/phone/composer-kit';
import { fakeMedia } from './support/phone/m3';

const hookPath = '../mobile/src/remote/useDictation';
const voicePath = '../mobile/src/remote/useComposerVoice';
const dictationPath = '../mobile/src/platform/dictation';
const { finishing, useDictation } = await import(hookPath);
const { pickedEar } = await import(voicePath);
const { nativeDictation } = await import(dictationPath);
const g = globalThis as any;
const load = nativeDictation.load;
const WAIT = finishing.wait;

afterEach(async () => {
  await unmountComposers();
  nativeDictation.load = load;
  finishing.wait = WAIT;
  pickedEar.on = 'phone';
  delete process.env.EXPO_PUBLIC_MOPILOT_DICTATION;
  g.__phoneOpenedSettings = undefined;
});

function fake(answers: (string | Error | Promise<string>)[] = []) {
  const calls: string[] = [];
  let run = 0;
  let listener: (heard: any) => void = () => {};
  return {
    calls,
    hear: async (event: object, of = run) => {
      await act(async () => listener({ run: of, ...event }));
    },
    get run() {
      return run;
    },
    native: {
      start: async (next: number) => {
        run = next;
        calls.push('start');
        const answer = answers.shift() ?? 'ok';
        if (answer instanceof Error) throw answer;
        return answer;
      },
      finish: () => calls.push('finish'),
      cancel: () => calls.push('cancel'),
      listen: (next: (heard: any) => void) => ((listener = next), () => {}),
    },
  };
}

/** A composer on a build whose phone listens itself. */
async function dictating(f: ReturnType<typeof fake>, over: Parameters<typeof mountComposer>[0] = {}) {
  process.env.EXPO_PUBLIC_MOPILOT_DICTATION = '1';
  nativeDictation.load = () => ({
    start: f.native.start,
    finish: f.native.finish,
    cancel: f.native.cancel,
    addListener: (_name: string, listener: any) => (f.native.listen(listener), { remove: () => {} }),
  });
  const v = await mountComposer(over);
  return {
    ...v,
    type: async (text: string) => {
      await act(async () => v.draft.set(text));
      await flush();
    },
    phase: () => v.voice().phase,
  };
}

test('the mic listens at once, and the words go after what was typed, restarts included', async () => {
  const f = fake();
  const v = await dictating(f, { draft: 'Please' });
  await click('Dictate');
  assert.deepEqual(f.calls, ['start']);
  assert.equal(v.phase(), 'recording');
  assert.ok(v.host.querySelector('[aria-label="Recording, 0:00"]'));
  await f.hear({ type: 'words', text: 'fix the', ends: false });
  await f.hear({ type: 'words', text: 'fix the test', ends: true });
  await f.hear({ type: 'words', text: 'then push', ends: false });
  assert.equal(v.draft.value, 'Please fix the test then push', 'seen while they are said');
  await f.hear({ type: 'level', level: 0.5 });
  await f.hear({ type: 'level', level: 1 }, f.run + 100);
  await click('Stop and transcribe');
  assert.equal(v.phase(), 'working');
  assert.equal(f.calls.at(-1), 'finish');
  await f.hear({ type: 'words', text: 'then push it', ends: true });
  await f.hear({ type: 'end', failed: false });
  assert.equal(v.draft.value, 'Please fix the test then push it');
  assert.equal(v.phase(), 'idle');
  await click('Dictate');
  assert.equal(v.phase(), 'recording');
});

test('the meter draws how loud the phone itself hears the voice', async () => {
  const f = fake();
  const v = await dictating(f);
  await click('Dictate');
  await f.hear({ type: 'level', level: 0.5 });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 130)));
  assert.equal(v.voice().meter.levels.at(-1)?.level, 0.5);
  await click('Cancel recording');
});

test('× puts back what stood there before a word was said', async () => {
  const f = fake();
  const v = await dictating(f, { draft: 'Please' });
  await click('Dictate');
  await f.hear({ type: 'words', text: 'no, wait', ends: false });
  assert.equal(v.draft.value, 'Please no, wait');
  await click('Cancel recording');
  assert.equal(v.draft.value, 'Please');
  assert.equal(f.calls.at(-1), 'cancel');
  assert.equal(v.phase(), 'idle');
});

test('a stop that gets no last words gives up after a moment, keeping what it has', async () => {
  finishing.wait = 1;
  const f = fake();
  const v = await dictating(f);
  await click('Dictate');
  await f.hear({ type: 'words', text: 'hello', ends: false });
  await click('Stop and transcribe');
  await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  assert.equal(v.phase(), 'idle');
  assert.equal(v.draft.value, 'hello');
  assert.equal(f.calls.at(-1), 'cancel');
});

test('typing, sending or leaving ends it, and nothing heard later changes the field', async () => {
  const f = fake();
  const v = await dictating(f);
  await click('Dictate');
  await f.hear({ type: 'words', text: 'one', ends: false });
  await v.type('one two typed');
  assert.equal(v.phase(), 'idle');
  await f.hear({ type: 'words', text: 'late', ends: false });
  assert.equal(v.draft.value, 'one two typed');
  await click('Dictate');
  await f.hear({ type: 'words', text: 'three', ends: false });
  // a send clears the field
  await v.type('');
  assert.equal(v.phase(), 'idle');
  await click('Dictate');
  await v.done();
  assert.equal(f.calls.at(-1), 'cancel');
});

test('another app taking the microphone, or leaving the app, ends it and says why; the next try goes on after the words so far', async () => {
  const f = fake(['ok', 'ok', 'busy']);
  const v = await dictating(f);
  await click('Dictate');
  await f.hear({ type: 'words', text: 'first', ends: false });
  await f.hear({ type: 'interrupted' });
  assert.match(v.text(), /Paused: another app is using the microphone\./);
  await click('Dictate');
  await f.hear({ type: 'words', text: 'second', ends: false });
  assert.equal(v.draft.value, 'first second');
  await act(async () => g.__phoneAppState('inactive'));
  assert.equal(v.phase(), 'recording', 'a look at the notifications is not leaving');
  await act(async () => g.__phoneAppState('background'));
  assert.equal(v.phase(), 'idle');
  await act(async () => g.__phoneAppState('background'));
  await click('Dictate');
  assert.match(v.text(), /Paused/, 'the microphone is still taken');
  await click('Dismiss');
  assert.doesNotMatch(v.text(), /Paused/);
});

test('a refused permission leads to Settings; no offline language, a failure and a recognizer error say so', async () => {
  const mic = await dictating(fake(['mic-denied']));
  await click('Dictate');
  assert.match(mic.text(), /Allow microphone access for MoPilot to dictate\./);
  await click('Open Settings');
  assert.equal(g.__phoneOpenedSettings, true);
  await mic.done();
  const cases: [Parameters<typeof fake>[0], RegExp, boolean][] = [
    [['speech-denied'], /Allow Speech Recognition for MoPilot to dictate\./, true],
    [['unavailable'], /cannot recognize speech offline/, false],
    [[new Error('The audio system is busy.')], /The audio system is busy\./, false],
  ];
  for (const [answers, says, settings] of cases) {
    const v = await dictating(fake(answers));
    await click('Dictate');
    assert.match(v.text(), says);
    assert.equal(!!v.button('Open Settings'), settings, String(says));
    await v.done();
  }
  const f = fake();
  const heard = await dictating(f);
  await click('Dictate');
  await f.hear({ type: 'end', failed: true });
  assert.match(heard.text(), /Couldn’t hear you\. Try again\./);
  await heard.done();
  const gone = await dictating(fake(['cancelled']));
  await click('Dictate');
  assert.equal(gone.phase(), 'idle');
  assert.equal(gone.host.querySelector('[aria-live="polite"]'), null);
});

test('an answer that comes after it was dropped changes nothing, granted or failed', async () => {
  for (const settle of ['resolve', 'reject'] as const) {
    let done: (value: any) => void = () => {};
    const waiting = new Promise<string>((resolve, reject) => {
      done = settle === 'resolve' ? resolve : reject;
    });
    const v = await dictating(fake([waiting]));
    await click('Dictate');
    assert.match(v.text(), /Starting the microphone…/);
    await click('Cancel recording');
    await act(async () => done(settle === 'resolve' ? 'ok' : new Error('late')));
    await flush();
    assert.equal(v.phase(), 'idle');
    assert.doesNotMatch(v.text(), /late/);
    await v.done();
  }
});

test('while it listens the other ear is one tap away: it goes on listening there, and the choice is remembered', async () => {
  const f = fake();
  const { media, log } = fakeMedia();
  const v = await dictating(f, { media });
  await click('Dictate');
  assert.match(v.text(), /Listening/);
  await click('Use your computer');
  assert.equal(f.calls.at(-1), 'cancel');
  assert.deepEqual(log, ['start']);
  assert.equal(v.phase(), 'recording');
  await click('Stop and transcribe');
  assert.equal(v.draft.value, 'what was said', 'the computer made the words');
  await v.done();
  // the next composer starts with the ear picked last
  const again = fakeMedia();
  const next = fake();
  const w = await dictating(next, { media: again.media });
  await click('Dictate');
  assert.deepEqual([again.log, next.calls], [['start'], []]);
  await click('Use this iPhone');
  assert.ok(again.log.includes('cancel'));
  assert.deepEqual(next.calls, ['start']);
  assert.equal(w.phase(), 'recording');
});

test('a build without it asks the computer, and offers no other ear', async () => {
  const f = fake();
  const v = await dictating(f);
  await v.done();
  delete process.env.EXPO_PUBLIC_MOPILOT_DICTATION;
  const { media, log } = fakeMedia();
  const plain = await mountComposer({ media });
  await click('Dictate');
  assert.deepEqual([log, f.calls], [['start'], []]);
  assert.equal(plain.voice().other, undefined);
  assert.equal(plain.button('Use this iPhone'), null);
});

test('a second start while one is under way, and a stop with nothing listening, do nothing', async () => {
  const f = fake();
  let held: any;
  function Owner() {
    held = useDictation(f.native, '', () => {});
    return null;
  }
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Owner)));
  await act(async () => held.finish());
  assert.deepEqual(f.calls, []);
  await act(async () => {
    void held.start();
    void held.start();
  });
  assert.deepEqual(f.calls, ['start']);
  await act(async () => root.unmount());
});
