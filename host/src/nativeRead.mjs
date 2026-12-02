// `host.native.read` (#5576, Phase 4, feature `nativeRead`): one page of a native session's transcript, read-only, for a client that may see native rows and only for a session the native index lists now (in a folder this Host shares, not archived, not one it runs). It reads only because it was asked: nothing is kept between pages but the cursor the client holds, and nothing is started (Codex is asked only while this Host's app-server runs). Each failure is a typed refusal with words (shared/host/refusalWordsNative.mjs).
import { createHash } from 'node:crypto';
import { HostRefusal } from './hostFs.mjs';
import { NATIVE_READ_BYTES } from './native/nativeItems.mjs';

/** How long one page may take: a transcript on a dead mount, or an app-server that does not answer, ends the request, not the connection, and the read is told to stop. */
export const READ_MS = 10_000;

/** The refusal a listed id that cannot be read now is: the same words as a chat this machine never had, so nothing is told of what it holds. */
const unknown = () => new HostRefusal('chat_unknown', 'This machine has no such chat.');

/** What binds a cursor to its session: the first 8 hex of a hash of the row's family and id, before the reader's own place (`<binding>.<place>`), so a place one session gave is refused on another. Not a secret: a session is read only when listed and shared. @param {{ family: string, id: string }} row */
const bindingOf = (row) => createHash('sha256').update(`${row.family}:${row.id}`).digest('hex').slice(0, 8);

/**
 * @param {object} o
 * @param {{ family: string, read?: (id: string, o: { cursor?: string, limit: number, maxBytes: number, signal: AbortSignal }) => Promise<{ items: any[], next?: string, end?: string, cut?: number }> }[]} o.caps the families' capabilities (`signal` is aborted when the read's time is up: a reader stops reading then)
 * @param {(folder: string) => Promise<boolean>} [o.inRoots] whether this Host shares a folder now (a row listed before a folder stopped being shared is not read)
 * @param {(message: string) => void} [o.report]
 * @param {number} [o.readMs]
 * @param {number} [o.maxBytes]
 */
export function createNativeRead({ caps, inRoots, report, readMs = READ_MS, maxBytes = NATIVE_READ_BYTES }) {
  /** The read of each session still out (`<family>:<id>`): one at a time, so requests on a hung mount open no file each. `stop` is the read's own, aborted once every request waiting on it (`users`) is out of time. @type {Map<string, { ask: string, page: Promise<any>, stop: AbortController, users: number }>} */
  const out = new Map();
  /**
   * A page of a session: the read still out for the same page is shared while it is not told to stop; any other read waits for it, and is not started once every request that asked for it is out of time. Each request is bounded by its own time: it gives up its share then (`leave`), and the read is told to stop only when no request waits on it any more.
   * @param {(id: string, o: any) => Promise<any>} read @param {{ family: string, id: string }} row @param {{ cursor?: string, limit: number }} p
   */
  const pageOf = (read, row, { cursor, limit }) => {
    const session = `${row.family}:${row.id}`;
    const ask = `${limit} ${cursor ?? ''}`;
    const held = out.get(session);
    // a read told to stop is never shared: it may end as stopped at once, before this request's own time is up
    if (held?.ask === ask && !held.stop.signal.aborted) {
      held.users++;
      return held;
    }
    const stop = new AbortController();
    const page = (held ? held.page.catch(() => undefined) : Promise.resolve()).then(() => {
      stop.signal.throwIfAborted();
      return read(row.id, { ...(cursor === undefined ? {} : { cursor }), limit, maxBytes, signal: stop.signal });
    });
    const entry = { ask, page, stop, users: 1 };
    out.set(session, entry);
    const done = () => {
      if (out.get(session) === entry) out.delete(session);
    };
    page.then(done, done);
    return entry;
  };
  /** A request out of time gives up its share of a read: the last one tells it to stop. @param {{ stop: AbortController, users: number }} entry */
  const leave = (entry) => {
    if (--entry.users === 0) entry.stop.abort();
  };
  /**
   * @param {{ family: string, id: string, folder?: string }} row the listed row
   * @param {{ cursor?: string, limit: number }} p
   */
  return async (row, { cursor, limit }) => {
    const read = caps.find((c) => c.family === row.family)?.read;
    if (!read) throw new HostRefusal('native_unreadable', "This machine can't read that session.");
    // the folder rule is asked again: a folder no longer shared hides its sessions at once, not at the next scan
    if (inRoots && !(row.folder && (await inRoots(row.folder).catch(() => false)))) throw unknown();
    const bound = bindingOf(row);
    if (cursor !== undefined && !cursor.startsWith(`${bound}.`))
      throw new HostRefusal('bad_cursor', 'That is not a place in this session.');
    const place = cursor === undefined ? undefined : cursor.slice(bound.length + 1);
    const entry = pageOf(read, row, { cursor: place, limit });
    /** @type {any} */
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => {
        // this request gives up its share of the read; the read is told to stop once no request waits on it
        leave(entry);
        reject(new HostRefusal('read_timed_out', 'This machine took too long to read that session.'));
      }, readMs);
      timer.unref?.();
    });
    return Promise.race([entry.page, late]).then(
      (answer) => (
        clearTimeout(timer),
        {
          ...answer,
          ...(answer.next ? { next: `${bound}.${answer.next}` } : {}),
          ...(answer.end ? { end: `${bound}.${answer.end}` } : {}),
        }
      ),
      (error) => {
        clearTimeout(timer);
        throw refusalOf(error, row.family, report);
      },
    );
  };
}

/** A reader's failure as the refusal a client is told. @param {any} error @param {string} family @param {((message: string) => void) | undefined} report */
function refusalOf(error, family, report) {
  if (error instanceof HostRefusal) return error;
  if (error?.code === 'bad_cursor') return new HostRefusal('bad_cursor', 'That is not a place in this session.');
  if (error?.reason === 'gone') return new HostRefusal('native_gone', 'That session is no longer on this machine.');
  if (error?.reason === 'not_started')
    return new HostRefusal('native_not_started', String(error.words ?? error.message), error.action ? { action: error.action } : undefined);
  report?.(`A native ${family} session could not be read: ${error instanceof Error ? error.message : error}`);
  return new HostRefusal('native_unreadable', "This machine couldn't read that session.");
}
