// Whether a failed start of Codex means it isn't installed: the one rule the interface (src/harness/codexState.ts) and main (electron/harness/codexApi.cjs) both read, so they never disagree.

/**
 * The spawn's own failure for a binary that can't be found or run: ENOENT, EACCES, or EFTYPE (Windows' file that is no
 * program), as the spawn tells it ("spawn <path> ENOENT", "spawn EFTYPE"), not a word in what a process that ran printed
 * ("Codex app-server exited (1).\n… ENOENT …").
 */
const CANT_RUN = /^(?:spawn(?: .*)? )?(?:ENOENT|EACCES|EFTYPE)$/;

/** A binary that can't be found or run means Codex isn't installed, not that it broke. */
export const codexNotInstalled = (/** @type {string | null | undefined} */ startError) => CANT_RUN.test(startError ?? '');
