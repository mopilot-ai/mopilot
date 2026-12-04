// `pod install` for the native phone checks, tried again when it fails: React Native fetches its prebuilt libraries during it
// with one curl and no retry, from a server that drops or stalls connections from hosted runners (#6079). What did download
// is kept in its checksum-verified shared cache (~/Library/Caches/ReactNative), so another attempt fetches only the rest.
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

export const POD_ATTEMPTS = 3;
export const POD_PAUSE_MS = 30_000;

/** Why an attempt failed, from its log: CocoaPods' and curl's own lines, then where it stopped. Bounded: the log is public. */
export function podFailure(log) {
  const lines = log.split('\n').filter((line) => line.trim());
  const named = lines.filter((line) => /^curl: |^\[!\]|Failed to download/.test(line)).slice(0, 5);
  return [...named, 'Last lines:', ...lines.slice(-8)].map((line) => line.slice(0, 300)).join('\n');
}

/**
 * Runs `install` (one `pod install` writing to `file`, rejecting when it fails or outlives its limit) until it succeeds,
 * at most POD_ATTEMPTS times. Every failed attempt says why in the run's log; the last one fails the check with it.
 * @param {{ file: string, install: () => Promise<unknown>, read?: (file: string) => string,
 *   pause?: (ms: number) => Promise<unknown>, warn?: (line: string) => void }} o
 * @returns {Promise<number>} the attempt that succeeded
 */
export async function installPods({ file, install, read = (f) => readFileSync(f, 'utf8'), pause = delay, warn = console.warn }) {
  for (let attempt = 1; ; attempt++) {
    try {
      await install();
      return attempt;
    } catch (error) {
      const why = `pod install attempt ${attempt} of ${POD_ATTEMPTS} failed: ${String(error?.message ?? error).split('\n')[0]}\n${podFailure(read(file))}`;
      if (attempt === POD_ATTEMPTS) throw new Error(why, { cause: error });
      warn(why);
      await pause(POD_PAUSE_MS);
    }
  }
}
