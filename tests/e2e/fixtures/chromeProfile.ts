// The scratch Google Chrome profile an E2E run points the app at (its native host goes there only), and the DevTools port that Chrome writes; no Playwright, so unit tests load it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomInt, randomUUID } from 'node:crypto';
import { firstPublishedLine } from '../../../scripts/fixture-json-log.mjs';
import { waitFor } from '../../support/waitFor.ts';

/**
 * Google Chrome as a GitHub runner (and a Mac) has it: the app bundle on macOS, the package's launcher on Linux (it runs
 * /opt/google/chrome/chrome, the browser process the app's native host check accepts), chrome.exe under Program Files on
 * Windows; CHROME_BIN points at another build.
 */
export function chromeBin(platform: string = process.platform, env: Record<string, string | undefined> = process.env) {
  if (env.CHROME_BIN) return env.CHROME_BIN;
  if (platform === 'win32')
    return path.win32.join(env.ProgramFiles ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe');
  return platform === 'linux' ? '/usr/bin/google-chrome' : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
}
export const CHROME_BIN = chromeBin();

/** Chrome's own process among those Windows lists with the folder's name in their command line; its others say what they are (--type=). */
function chromeOnWindows(dir: string): number | null {
  const own = `$_.CommandLine -like '*${path.basename(dir)}*' -and $_.CommandLine -notlike '*--type=*'`;
  const script = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { ${own} } | ForEach-Object { $_.ProcessId }`;
  const o = { encoding: 'utf8', timeout: 30_000, windowsHide: true } as const;
  return Number.parseInt(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], o), 10) || null;
}

/**
 * The Chrome that runs on the folder `dir`, by the lock it keeps there (<host>-<pid>). A Chrome that crashed leaves its
 * lock behind, so the process must have been started on that folder; null when there is none.
 */
function chromeOn(dir: string): number | null {
  if (process.platform === 'win32') return chromeOnWindows(dir);
  try {
    const pid = fs.readlinkSync(path.join(dir, 'SingletonLock')).split('-').at(-1)!;
    return execFileSync('ps', ['-ww', '-o', 'command=', '-p', pid], { encoding: 'utf8' }).includes(dir) ? Number(pid) : null;
  } catch {
    return null;
  }
}

/**
 * A scratch Chrome profile folder, and the app environment that points MoPilot at it: its native host is written
 * into that folder only (MOPILOT_CHROME_NATIVE_HOST, electron/app/chromeRelay.cjs nativeHostIds), and a page MoPilot opens in "the user's Chrome" goes to this Chrome. The folder must exist before the app starts (hostFolders).
 * Its port is its own: two journeys run side by side, and every MoPilot tries the same one first, so while one was closed for a moment the other's took its port and it had to pair again.
 */
export function scratchChromeProfile() {
  const dir = path.join(os.tmpdir(), `mopilot-e2e-chrome-${randomUUID().slice(0, 8)}`);
  return {
    dir,
    env: {
      MOPILOT_CHROME_NATIVE_HOST: '1',
      MOPILOT_CHROME_RELAY_USER_DATA_DIR: dir,
      MOPILOT_CHROME_RELAY_EXECUTABLE: CHROME_BIN,
      // below the ports a system gives out by itself
      MOPILOT_CHROME_PORT: String(randomInt(20_000, 30_000)),
    },
    create: () => fs.mkdirSync(dir, { recursive: true }),
    /** Ends the Chrome still running on the folder: one the app started itself, which nothing else closes. */
    quit: async () => {
      const pid = chromeOn(dir);
      if (pid === null) return;
      process.kill(pid);
      await waitFor(() => chromeOn(dir) === null, `Chrome ${pid} to quit`, { timeoutMs: 15_000 }).catch(() => process.kill(pid, 'SIGKILL'));
    },
    remove: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }),
  };
}

/** The port Chrome wrote to DevToolsActivePort (its first line) once it listens; null until then. */
export function devToolsPort(text: string | null): number | null {
  const port = Number(firstPublishedLine(text));
  return Number.isSafeInteger(port) && port > 0 && port <= 65535 ? port : null;
}
