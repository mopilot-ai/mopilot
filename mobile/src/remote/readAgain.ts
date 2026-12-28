// How long what was read again without success waits before it is read once more. No imports: modules that know nothing of React read it too.

/** The waits (ms); after the last one the screen keeps what it has. */
export const READ_AGAIN_MS = [2000, 4000, 8000];
