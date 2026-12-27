// What every browser tab buffers from CDP (electron/capabilities/browser/tab.cjs), empty: for a fake tab the real tools run on.
export const tabBuffers = () => ({
  openedAt: 0,
  console: [] as any[],
  network: new Map<string, any>(),
  netOrder: [] as string[],
});
