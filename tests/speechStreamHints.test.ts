// The Swift stream is not compiled by these tests: this holds that every recognition request it makes carries the session's hints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (path: string) => readFileSync(new URL(`../native/helper/Sources/${path}`, import.meta.url), 'utf8');

test("this Mac's stream gives every request, restarted ones too, the words to expect", () => {
  const stream = source('ComputerUseHelper/SpeechStream.swift');
  assert.match(source('HelperCore/SpeechStreamCore.swift'), /r\.contextualStrings = hints/);
  assert.doesNotMatch(stream, /SFSpeechAudioBufferRecognitionRequest\(\)/, 'requests come from speechStreamRequest');
  assert.equal(stream.match(/speechStreamRequest\(hints: (s\.)?hints\)/g)?.length, 2, 'the first request and the restarted one');
  assert.match(stream, /Session\(recognizer, hints: hints\)/);
});
