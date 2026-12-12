// A stand-in for the share queue in the production entry tests: none, unless a test says the build carries the share extension.
export const createProductionShare = () => {
  const shares = (globalThis as any).__phoneShares;
  if (!shares) return null;
  const share = { started: 0, stopped: 0, start: () => (share.started++, () => void share.stopped++) };
  shares.push(share);
  return share;
};
