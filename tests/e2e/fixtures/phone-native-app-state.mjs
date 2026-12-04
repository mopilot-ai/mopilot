// What the app under test was doing when a native phone check ended: a UI run that goes silent until its limit does not
// say whether the app froze or the test runner did (#6079). The app holds only fake data, and the report is bounded
// because the run's log is public.

/** How much of the sample's call graph is kept: it starts at the main thread, which a frozen app is stuck on. */
export const STACK_LINES = 60;

/**
 * The CPU use, state and main-thread stack of the app still running in simulator `udid`, or why there is none to report.
 * Never throws: it runs while a check is ending, and must not replace the check's own failure.
 * @param {{ udid: string, run: (bin: string, args: string[]) => string }} o
 */
export function appState({ udid, run }) {
  try {
    const pid = run('pgrep', ['-n', '-f', `Devices/${udid}/data/Containers/Bundle/Application/.*/MoPilot\\.app/`]).trim();
    const usage = run('ps', ['-o', '%cpu=,state=', '-p', pid]).trim();
    const sample = run('sample', [pid, '3', '-mayDie']).split('\n');
    const graph = sample.findIndex((line) => line.startsWith('Call graph:'));
    // the lines before the call graph are paths and versions, never what the app was doing
    const stack = graph < 0 ? ['no call graph in the sample'] : sample.slice(graph, graph + STACK_LINES).map((line) => line.slice(0, 200));
    return [`PHONE_APP_STATE cpu and state: ${usage}`, ...stack].join('\n');
  } catch (error) {
    return `PHONE_APP_STATE not available: ${String(error?.message ?? error)
      .split('\n')[0]
      .slice(0, 200)}`;
  }
}
