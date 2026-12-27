// A stand-in for src/lib/platform.ts, on a Mac or on Windows: the names components read from it, in one place, so a new one is added once.

export const platformStub = ({ isMac = true, isWin = false }: { isMac?: boolean; isWin?: boolean } = {}) => ({
  platform: isWin ? 'win32' : 'darwin',
  isMac,
  isWin,
  shellScript: () => '',
  shortcutLabel: (k: string) => `[${k}]`,
  modKey: (e: { metaKey: boolean }) => e.metaKey,
  revealLabel: () => (isWin ? 'Show in Explorer' : 'Show in Finder'),
  revealItem: () => (isWin ? 'Show in Explorer' : 'Reveal in Finder'),
  fileManager: () => (isWin ? 'Explorer' : 'Finder'),
});
