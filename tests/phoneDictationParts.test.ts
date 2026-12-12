// On-device dictation's parts (#6151 G5): the recognizer's restarted transcripts joined into one, and the native module reached only by a build with the flag, with its events checked.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import './support/phone/component-kit';

const segmentsPath = '../mobile/src/presentation/speechSegments';
const dictationPath = '../mobile/src/platform/dictation';
const { speechSegments, joinSpoken } = await import(segmentsPath);
const { dictator, nativeDictation } = await import(dictationPath);

const load = nativeDictation.load;
afterEach(() => {
  nativeDictation.load = load;
  delete process.env.EXPO_PUBLIC_MOPILOT_DICTATION;
  delete (globalThis as any).expo;
});

test('words go after the words before with one space between', () => {
  assert.equal(joinSpoken('', 'hello'), 'hello');
  assert.equal(joinSpoken('  ', 'hello'), 'hello');
  assert.equal(joinSpoken('fix', ''), 'fix');
  assert.equal(joinSpoken('fix', 'it'), 'fix it');
  assert.equal(joinSpoken('fix\n', 'it'), 'fix\nit');
});

test('a revision replaces the segment, a restart after a pause or a closed segment goes after it', () => {
  const heard = speechSegments();
  assert.equal(heard('Fix the', false, 0), 'Fix the');
  assert.equal(heard('Fix the login', false, 100), 'Fix the login');
  // a short pause with other words is still a revision
  assert.equal(heard('Six', false, 200), 'Six');
  assert.equal(heard('Fix the login test', false, 300), 'Fix the login test');
  // other words after a long pause: a new segment
  assert.equal(heard('and then', false, 2000), 'Fix the login test and then');
  // a result that closes the segment is its last revision
  assert.equal(heard('and ran it', true, 5000), 'Fix the login test and ran it');
  // after a closed segment other words are the next one, even at once
  assert.equal(heard('again', false, 5001), 'Fix the login test and ran it again');
  // an empty result after words keeps them
  assert.equal(heard('', false, 5002), 'Fix the login test and ran it again');
  const closed = speechSegments();
  closed('hello', true, 0);
  assert.equal(closed('Hello there', false, 10), 'Hello there');
});

function raw(answer = 'ok') {
  const calls: unknown[] = [];
  let emit: (event: Record<string, unknown>) => void = () => {};
  return {
    calls,
    emit: (event: Record<string, unknown>) => emit(event),
    module: {
      start: async (run: number) => (calls.push(['start', run]), answer),
      finish: () => calls.push(['finish']),
      cancel: () => calls.push(['cancel']),
      addListener: (_name: string, listener: (event: Record<string, unknown>) => void) => {
        emit = listener;
        return { remove: () => calls.push(['removed']) };
      },
    },
  };
}

test('only a build with the flag and the module dictates on the phone', () => {
  const native = raw();
  nativeDictation.load = () => native.module;
  assert.equal(dictator(), null);
  process.env.EXPO_PUBLIC_MOPILOT_DICTATION = '1';
  assert.ok(dictator());
  nativeDictation.load = load;
  assert.equal(dictator(), null, 'no module on this build');
  (globalThis as any).expo = { modules: { MoPilotDictation: native.module } };
  assert.ok(dictator());
});

test('calls go to the module and only well formed events come back', async () => {
  process.env.EXPO_PUBLIC_MOPILOT_DICTATION = '1';
  const native = raw('mic-denied');
  nativeDictation.load = () => native.module;
  const one = dictator();
  assert.equal(await one.start(4), 'mic-denied');
  one.finish();
  one.cancel();
  const heard: unknown[] = [];
  const stop = one.listen((event: unknown) => heard.push(event));
  for (const event of [
    { type: 'words', text: 'x' },
    { run: 1, type: 'words' },
    { run: 1, type: 'words', text: 'a', ends: true },
    { run: 1, type: 'level', level: 'loud' },
    { run: 1, type: 'level', level: 7 },
    { run: 1, type: 'level', level: -1 },
    { run: 1, type: 'interrupted' },
    { run: 1, type: 'end', failed: true },
    { run: 1, type: 'end' },
    { run: 1, type: 'other' },
  ])
    native.emit(event);
  assert.deepEqual(heard, [
    { run: 1, type: 'words', text: 'a', ends: true },
    { run: 1, type: 'level', level: 1 },
    { run: 1, type: 'level', level: 0 },
    { run: 1, type: 'interrupted' },
    { run: 1, type: 'end', failed: true },
    { run: 1, type: 'end', failed: false },
  ]);
  stop();
  assert.deepEqual(native.calls, [['start', 4], ['finish'], ['cancel'], ['removed']]);
  nativeDictation.load = () => raw('???').module;
  assert.equal(await dictator().start(1), 'unavailable');
});
