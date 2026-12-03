// Shared pieces of the Chrome download-save tests (chromeDownloadSource, chromeDownloadHold, chromeDownloadSave): temporary folders, timers run by hand, base64 and a turn of the event loop.
import { after } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const roots: string[] = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

/** A new empty folder, deleted after the file's tests. */
export const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-chrome-dl-'));
  roots.push(d);
  return d;
};

/** Timers run by hand: `run()` fires every one queued so far. */
export function handTimers() {
  let queue: (() => void)[] = [];
  return {
    setTimeout: (fn: () => void) => (queue.push(fn), queue.length) as any,
    clearTimeout: () => undefined,
    run: async () => {
      const q = queue;
      queue = [];
      for (const fn of q) await fn();
    },
  };
}

export const b64 = (s: string) => Buffer.from(s).toString('base64');
export const flush = () => new Promise((r) => setImmediate(r));
