// The on-device recognizer's results as one transcript: after a pause it starts its transcript over with only the new words, so the words before are kept and the new ones go after them.
// Adapted from Codync (https://github.com/leepokai/Codync) apps/ios/Kit/Sources/CodyncUI/Call/OnDeviceSpeech.swift (SpeechSegments) at v2.56.0, Apache-2.0; ported to TypeScript by MoPilot.

/** A result this long after the one before follows a pause; revisions come while the words are still being said (ms). */
const PAUSE = 1000;

/** `said` after `before`, with one space between. */
export function joinSpoken(before: string, said: string): string {
  if (!before.trim()) return said;
  if (!said) return before;
  return /\s$/.test(before) ? before + said : `${before} ${said}`;
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** `text` starts with at least `share` of `current`, ignoring case, spaces and punctuation: the same words, revised or going on. */
function continues(current: string, text: string, share: number): boolean {
  const before = letters(current);
  const after = letters(text);
  let same = 0;
  while (same < before.length && before[same] === after[same]) same++;
  return same >= before.length * share;
}

export function speechSegments() {
  // the segments before the current one, the current one, whether the recognizer closed it, and when it came
  let done = '';
  let current = '';
  let ended = false;
  let last = 0;
  const startsOver = (text: string, ends: boolean, gap: number) => {
    // after a closed segment, only all of its words going on are the same segment
    if (ended) return !continues(current, text, 1);
    if (continues(current, text, 0.5)) return false;
    // an empty result keeps the words before it
    if (!text) return true;
    // a result that closes the segment is its last revision
    if (ends) return false;
    return gap >= PAUSE;
  };
  /** Everything heard so far, given the recognizer's latest result. */
  return (text: string, ends: boolean, now: number): string => {
    if (current && startsOver(text, ends, now - last)) done = joinSpoken(done, current);
    current = text;
    ended = ends;
    last = now;
    return joinSpoken(done, text);
  };
}
