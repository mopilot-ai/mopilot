// Watches an Electron app's own process: how it ended (exit code or signal, and when) and the last lines it wrote, for a close that hangs (#6362).
import type { ElectronApplication } from '@playwright/test';

/** How many of the app's last output lines a failure message carries. */
export const KEEP_LINES = 60;
const LINE_CAP = 300;

type Stream = { on(event: 'data', fn: (chunk: Buffer | string) => void): unknown } | null | undefined;
type Watchable = {
  stdout?: Stream;
  stderr?: Stream;
  once(event: 'exit', fn: (code: number | null, signal: string | null) => void): unknown;
};
export type Watched = {
  /** The last output lines, oldest first. */
  lines(): string[];
  /** How the process ended, or null while it runs. */
  ended(): { code: number | null; signal: string | null; at: number } | null;
};

/** Follows `child` from now on; `now` is injectable for tests. */
export function watchProcess(child: Watchable, now: () => number = Date.now): Watched {
  const lines: string[] = [];
  let partial = '';
  let end: ReturnType<Watched['ended']> = null;
  const feed = (chunk: Buffer | string) => {
    const parts = (partial + String(chunk)).split('\n');
    partial = parts.pop() ?? '';
    for (const line of parts) lines.push(line.slice(0, LINE_CAP));
    if (lines.length > KEEP_LINES) lines.splice(0, lines.length - KEEP_LINES);
  };
  child.stdout?.on('data', feed);
  child.stderr?.on('data', feed);
  child.once('exit', (code, signal) => {
    end = { code, signal, at: now() };
  });
  return { lines: () => (partial ? [...lines, partial.slice(0, LINE_CAP)] : [...lines]).slice(-KEEP_LINES), ended: () => end };
}

const watched = new WeakMap<ElectronApplication, Watched>();

/** Starts watching a launched app (each launch and relaunch). */
export function watchApp(app: ElectronApplication): Watched {
  const w = watchProcess(app.process());
  watched.set(app, w);
  return w;
}

/** What the failure message says of the app's own process and output. @param {number} asked when the close was asked, in the watcher's clock */
export function describeApp(w: Watched | undefined, asked: number): string {
  if (!w) return 'the app was not watched';
  const end = w.ended();
  const how = end
    ? `the app's process ended with ${end.signal ? `signal ${end.signal}` : `exit code ${end.code}`}, ${end.at - asked} ms after the close was asked`
    : "the app's own process had not ended";
  const out = w.lines();
  return `${how}\nThe app's last ${out.length} lines:\n${out.join('\n')}`;
}

export const watchedApp = (app: ElectronApplication): Watched | undefined => watched.get(app);
