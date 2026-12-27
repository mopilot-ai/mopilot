// The composer tests' stand-in for main's stashed-prompt files (native.fs.stashKeep and friends): each call is recorded, and a test sets `fx.stashKeep` or `fx.stashRelease` to answer; by default the attachments come back as they went.
export function stashFileFakes(events: unknown[][], fx: () => Record<string, any>) {
  const both = (name: string) => async (id: string, atts: unknown[]) => (events.push([name, id]), fx()[name] ? fx()[name](id, atts) : atts);
  const one = (name: string) => async (arg: unknown) => void events.push([name, arg]);
  return { stashKeep: both('stashKeep'), stashRelease: both('stashRelease'), stashDrop: one('stashDrop'), stashSweep: one('stashSweep') };
}
