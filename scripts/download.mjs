// Downloads a pinned file for a build or a release: what no server answered is asked again, a refusal is not.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Seconds before each further try, about a minute in all: the outages that cost a release a package were shorter (#6682). */
export const WAITS = [2, 5, 15, 30];

/** A status that answers nothing about the file: the server was busy, timed out or failed. */
const unanswered = (/** @type {number} */ status) => status === 408 || status === 429 || status >= 500;

const pause = (/** @type {number} */ seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/**
 * The bytes at `url`, redirects followed. A failed connection, a body cut short and an unanswered status are tried again
 * after each of `waits`' seconds; any other status ends at once. The caller checks the bytes against its pin.
 * @param {string} url
 * @param {{ fetchImpl?: (url: string, init: { redirect: 'follow' }) => Promise<{ ok: boolean, status: number, arrayBuffer: () => Promise<ArrayBuffer | Uint8Array> }>,
 *   waits?: number[], wait?: (seconds: number) => Promise<unknown>, log?: (line: string) => void }} [deps]
 */
export async function download(url, { fetchImpl = fetch, waits = WAITS, wait = pause, log = console.log } = {}) {
  let problem;
  for (const seconds of [0, ...waits]) {
    if (seconds) {
      log(`${url}: ${problem}, trying again in ${seconds} s`);
      await wait(seconds);
    }
    try {
      const res = await fetchImpl(url, { redirect: 'follow' });
      if (res.ok) return Buffer.from(new Uint8Array(await res.arrayBuffer()));
      problem = `HTTP ${res.status}`;
      if (!unanswered(res.status)) break;
    } catch (/** @type {any} */ e) {
      // fetch says only "fetch failed" itself
      problem = e.cause?.message || e.message;
    }
  }
  throw new Error(`${url}: ${problem}`);
}

/** `download` into `file`: @electron/packager's `downloader` for Electron's own zip and checksums, since its default asks once. */
export async function downloadTo(/** @type {string} */ url, /** @type {string} */ file) {
  const bytes = await download(url);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}
