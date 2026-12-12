// The continue methods of a Host's protocol: they go to the continue Host directly, since the epoch guard would refuse the retry of a commit whose reply was lost.
/** @param {{ prepare: (p: any) => unknown, commit: (p: any) => unknown, release: (p: any) => unknown } | null | undefined} continueHost @returns {Record<string, (p: any) => unknown>} */
export const continueMethods = (continueHost) => ({
  'chat.prepareContinue': (p) => continueHost?.prepare(p),
  'chat.commitContinue': (p) => continueHost?.commit(p),
  'chat.release': (p) => continueHost?.release(p),
});
