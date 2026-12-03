// Remembers the computer used last (or that the user left it), so the next start can pick up where this one was; a vault that cannot save leaves the app waiting for a tap.
export const pairRemembering = (vault: () => { setLastPair: (pairId: string | null) => unknown }) => (pairId: string | null) =>
  void Promise.resolve()
    .then(() => vault().setLastPair(pairId))
    .catch(() => undefined);
