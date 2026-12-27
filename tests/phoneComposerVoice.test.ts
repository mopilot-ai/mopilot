// Speaking into the composer: its bar becomes the recording (a × that drops it, a meter, a ✓ that turns it into text), the words land in the draft, and every way it can fail says so and leaves the draft alone.
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, flush } from './support/phone/component-kit';
import { hears, mountComposer, styleOf, unmountComposers } from './support/phone/composer-kit';
import { fakeMedia } from './support/phone/m3';
import { deferred } from './support/async-scenarios';

const meterPath = '../mobile/src/remote/useMeter';
const deniedPath = '../mobile/src/platform/accessDenied';
const { clock, BARS, EVERY_MS } = await import(meterPath);
const { AccessDenied } = await import(deniedPath);
const g = globalThis as any;
afterEach(unmountComposers);

const said = (v: { host: HTMLElement }) => v.host.querySelector('[aria-live="polite"]')?.textContent ?? '';
const heights = (host: HTMLElement) =>
  [...host.querySelectorAll('[data-style]')]
    .map(styleOf)
    .filter((st) => st.width === 3)
    .map((st) => st.height);

test('a recording is timed in whole seconds', () => {
  for (const [ms, text] of [
    [0, '0:00'],
    [999, '0:00'],
    [7_400, '0:07'],
    [65_000, '1:05'],
    [600_000, '10:00'],
    [-5, '0:00'],
  ] as const)
    assert.equal(clock(ms), text, String(ms));
});

test('the mic turns the bar into a recording, and ✓ puts what was said into the draft, to be read before it is sent', async () => {
  const { media, log } = fakeMedia();
  const answer = deferred<unknown>();
  const v = await mountComposer({ media, request: hears(() => answer.promise) });
  await click('Dictate');
  assert.deepEqual(log, ['start']);
  assert.deepEqual(v.labels(), ['Cancel recording', 'Stop and transcribe'], 'the recording has the whole bar');
  assert.ok(v.host.querySelector('[aria-label="Recording, 0:00"]'));
  await click('Stop and transcribe');
  assert.equal(said(v), 'Transcribing…');
  assert.deepEqual(v.labels(), ['Cancel transcription']);
  await act(async () => answer.resolve({ text: 'run the tests' }));
  await flush();
  assert.equal(v.draft.value, 'run the tests');
  assert.deepEqual(v.sent, [], 'nothing is sent by itself');
  assert.ok(v.button('Send message'));
  await v.done();
  const typed = await mountComposer({ draft: 'Please ', media: fakeMedia().media, request: hears(() => ({ text: 'run the tests' })) });
  await click('Dictate');
  await click('Stop and transcribe');
  assert.equal(typed.draft.value, 'Please run the tests', 'after what was typed');
});

test('× drops a recording, and stops words that are being made; the draft is what it was', async () => {
  const { media, log } = fakeMedia();
  const answer = deferred<unknown>();
  const v = await mountComposer({ media, draft: 'as it was', request: hears(() => answer.promise) });
  await click('Dictate');
  await click('Cancel recording');
  assert.ok(log.includes('cancel'));
  assert.ok(v.button('Dictate'), 'the bar is back');
  await click('Dictate');
  await click('Stop and transcribe');
  await click('Cancel transcription');
  await act(async () => answer.resolve({ text: 'too late' }));
  await flush();
  assert.equal(v.draft.value, 'as it was');
  assert.equal(said(v), '', 'a cancel is not an error');
});

test('while the microphone opens the bar says so, and a second tap starts nothing', async () => {
  const gate = deferred<void>();
  const { media, log } = fakeMedia();
  media.startRecording = async () => (log.push('start'), gate.promise);
  const v = await mountComposer({ media });
  await click('Dictate');
  assert.equal(said(v), 'Starting the microphone…');
  await act(async () => v.voice().start());
  assert.deepEqual(log, ['start']);
  await act(async () => gate.resolve());
  await flush();
  assert.ok(v.button('Stop and transcribe'));
});

test('a refused microphone leads to Settings; another failure says why; both are put away by × or by the next try', async () => {
  const { media } = fakeMedia();
  let refuse = true;
  const open = media.startRecording;
  media.startRecording = async () => {
    if (refuse) throw new AccessDenied('microphone', 'Allow microphone access in Settings to dictate.');
    return open();
  };
  const v = await mountComposer({ media });
  await click('Dictate');
  assert.match(v.text(), /Allow microphone access in Settings to dictate\./);
  g.__phoneOpenedSettings = false;
  await click('Open Settings');
  assert.equal(g.__phoneOpenedSettings, true);
  await click('Dismiss');
  assert.doesNotMatch(v.text(), /Allow microphone/);
  await click('Dictate');
  refuse = false;
  await click('Dictate');
  assert.doesNotMatch(v.text(), /Allow microphone/);
  await v.done();

  const lost = await mountComposer({
    request: hears(() => {
      throw new Error('Your computer could not read it.');
    }),
  });
  await click('Dictate');
  await click('Stop and transcribe');
  assert.match(lost.text(), /Your computer could not read it\./);
  assert.equal(lost.button('Open Settings'), null);
  assert.ok(lost.button('Dictate'), 'and the mic is there for another try');
});

test('the meter rises with the voice and counts; a phone that gives no level draws it flat', async () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_800_000_000_000 });
  try {
    let level: number | null = 1;
    const { media } = fakeMedia();
    (media as any).level = () => level;
    const v = await mountComposer({ media });
    await click('Dictate');
    assert.deepEqual(heights(v.host), Array(BARS).fill(3), 'flat before the first moment');
    await act(async () => mock.timers.tick(EVERY_MS * 2));
    level = null;
    await act(async () => mock.timers.tick(EVERY_MS));
    assert.deepEqual(heights(v.host).slice(-3), [26, 26, 3], 'the newest at the right');
    await act(async () => mock.timers.tick(1000));
    assert.ok(v.host.querySelector('[aria-label="Recording, 0:01"]'));
    await act(async () => mock.timers.tick(EVERY_MS * (BARS + 10)));
    assert.equal(heights(v.host).length, BARS, 'a long one keeps the last moments only');
    await click('Cancel recording');
    await click('Dictate');
    assert.deepEqual(heights(v.host), Array(BARS).fill(3), 'a new one starts at nothing');
    assert.ok(v.host.querySelector('[aria-label="Recording, 0:00"]'));
  } finally {
    mock.timers.reset();
  }
});
