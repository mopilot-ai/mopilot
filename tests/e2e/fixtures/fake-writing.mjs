// What both fake harnesses answer when the app asks them for words: the finish button's commit message (naming the files it was shown) or pull request text, and a tidied dictation.

/** @param {string} prompt @returns {string | null} null for any other message */
export function fakeWriting(prompt) {
  if (prompt.startsWith('Write a git commit message for the changes below.')) {
    const files = [...prompt.matchAll(/^--- (.+?) \(/gm)].map((m) => m[1]);
    return `Fake message for ${files.join(', ') || 'nothing'}`;
  }
  if (prompt.startsWith('Write a pull request title and description')) {
    const commits = /^Commits:\n((?:- .*\n)+)/m.exec(prompt)?.[1] ?? '';
    return `Fake pull request\n\n${commits.trim()}`;
  }
  // "Clean up dictation" (shared/dictationAfter.mjs cleanupPrompt): the spoken correction applied, capital and stop
  if (prompt.startsWith('Clean up this dictated text.')) {
    // a moment before the answer, so a spec can type first (the fake's process does nothing else meanwhile)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
    const said = prompt.slice(prompt.indexOf('TEXT:\n') + 6).replace(/(\S+) no i mean (\S+)/i, '$2');
    return `${said[0].toUpperCase()}${said.slice(1)}.`;
  }
  return null;
}
