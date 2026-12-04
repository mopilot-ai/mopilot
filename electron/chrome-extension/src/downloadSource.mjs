// Reads the bytes of a download an agent's tab began, through that tab's debugger, so MoPilot can save it without Chrome's Save dialog (downloads.mjs).
//
// - http(s): Network.loadNetworkResource fetches the same address for the frame that began the download, with that
//   frame's cookies (so a signed-in file comes back as the page would get it), and IO.read streams it.
// - blob: and data: (a file the page made itself): the page's own fetch, in an isolated world of that frame, keeps
//   the Blob there; each read takes one slice as base64.
// Any other address, a refused fetch, a failed status, or an answer of another type than Chrome got opens nothing
// (null): Chrome's own download goes on instead.

/**
 * Bytes per read. IO.read answers a text stream's UTF-8 as text, not base64, and a read of fewer bytes than a character
 * drops it; at this size a character across two reads comes whole in the next, and bytes that are not UTF-8 come as
 * base64 (probed: a UTF-8 file with a character across the 1 MiB mark, and a Shift_JIS CSV, rebuilt byte for byte).
 */
export const CHUNK = 1 << 20;
/** How long opening the source (the response headers, or the page's fetch) may take. */
export const OPEN_MS = 15_000;
/** How long one read may wait for its bytes. */
export const READ_MS = 60_000;
const WORLD = 'mopilot-download';
const STORE = '__mopilotDownloads';

/**
 * @typedef {{ size: number, read: () => Promise<{ data: string, base64: boolean, eof: boolean }>, close: () => Promise<void> }} Source
 * @param {{ cdp: (tabId: number, method: string, params?: object) => Promise<any>,
 *           timers?: { setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout } }} o
 * @param {{ tabId: number, frameId: string, url: string, mime?: string }} at  mime: the type Chrome found for the download
 * @returns {Promise<Source | null>}
 */
export async function openSource(o, { tabId, frameId, url, mime = '' }) {
  const timers = o.timers ?? globalThis;
  const within = (ms, p) =>
    new Promise((resolve, reject) => {
      const t = timers.setTimeout(() => reject(new Error('timed out')), ms);
      p.then(
        (v) => (timers.clearTimeout(t), resolve(v)),
        (e) => (timers.clearTimeout(t), reject(e)),
      );
    });
  const cdp = (method, params) => o.cdp(tabId, method, params);
  if (/^https?:/i.test(url)) {
    const r = await within(
      OPEN_MS,
      cdp('Network.loadNetworkResource', { frameId, url, options: { disableCache: false, includeCredentials: true } }),
    );
    const res = r?.resource;
    const header = (name) => String(Object.entries(res?.headers ?? {}).find(([k]) => k.toLowerCase() === name)?.[1] ?? '');
    // the address answered with another kind of file than Chrome got (a one-time link's error page, say): not the download
    const type = header('content-type').split(';')[0].trim().toLowerCase();
    const otherKind = !!mime && !!type && type !== String(mime).toLowerCase();
    if (!res?.success || typeof res.stream !== 'string' || otherKind) {
      // a refused answer's stream: nothing to keep (a failed close rejects, and the caller logs it)
      if (typeof res?.stream === 'string') await cdp('IO.close', { handle: res.stream });
      return null;
    }
    const handle = res.stream;
    const size = Number(header('content-length')) || 0;
    return {
      size,
      read: async () => {
        const c = await within(READ_MS, cdp('IO.read', { handle, size: CHUNK }));
        return { data: String(c?.data ?? ''), base64: !!c?.base64Encoded, eof: !!c?.eof };
      },
      close: () => cdp('IO.close', { handle }).then(() => undefined),
    };
  }
  if (!/^(blob|data):/i.test(url)) return null;
  const world = await within(OPEN_MS, cdp('Page.createIsolatedWorld', { frameId, worldName: WORLD }));
  const contextId = world?.executionContextId;
  if (!Number.isInteger(contextId)) return null;
  const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const run = async (expression, ms) => {
    const r = await within(ms, cdp('Runtime.evaluate', { contextId, expression, awaitPromise: true, returnByValue: true }));
    if (r?.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
    return r?.result?.value;
  };
  const K = JSON.stringify(key);
  const size = await run(
    `(async () => { const r = await fetch(${JSON.stringify(url)}); if (!r.ok) throw new Error('status ' + r.status);
      const b = await r.blob(); (globalThis.${STORE} ??= new Map()).set(${K}, b); return b.size; })()`,
    OPEN_MS,
  );
  if (!Number.isSafeInteger(size) || size < 0) return null;
  let at = 0;
  return {
    size,
    read: async () => {
      const end = Math.min(size, at + CHUNK);
      const data = await run(
        `(async () => { const u = new Uint8Array(await globalThis.${STORE}.get(${K}).slice(${at}, ${end}).arrayBuffer());
          let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
          return btoa(s); })()`,
        READ_MS,
      );
      at = end;
      return { data: String(data ?? ''), base64: true, eof: at >= size };
    },
    close: () => run(`void globalThis.${STORE}?.delete(${K})`, OPEN_MS).then(() => undefined),
  };
}
