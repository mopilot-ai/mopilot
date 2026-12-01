// A page of a Codex thread started outside MoPilot, read-only (#5576, Phase 4, `host.native.read`): its turns asked of this Host's own app-server (`thread/turns/list`, oldest first, whole items), only while that app-server runs (../codexNativeList.mjs never starts it), each item made into what a Host Codex chat shows through the same mapper its stream uses (../codexItems.mjs). Paged by whole turns with the app-server's own cursor; a page over its caps is asked again for the turns that fit, and a single turn over them is cut.
import { createItemMapper } from '../codexItems.mjs';
import { foldSummary } from '../../../shared/host/fold.mjs';
import { NATIVE_READ_BYTES, NATIVE_READ_LIMIT, finishItems, readFailure } from './nativeItems.mjs';

/** The most turns one page asks for. */
const TURNS_MAX = 10;
/** A place in a thread: `k` and the app-server's own cursor. */
const CURSOR = /^k([\x21-\x7e]{1,900})$/;
/** How Codex ends a turn, as a Host Codex chat's stream says it (../codexStream.mjs). @param {unknown} status */
const stopReasonOf = (status) => (status === 'completed' ? 'end_turn' : status === 'interrupted' ? 'cancelled' : 'error');

/** A turn's items as a Host chat's: the person's message, then what the mapper makes of each finished item, then how it ended. @param {any} turn */
function itemsOfTurn(turn) {
  const turnId = String(turn?.id ?? '');
  const mapper = createItemMapper();
  /** @type {any[]} */
  const items = [];
  for (const item of Array.isArray(turn?.items) ? turn.items : []) {
    if (item?.type === 'userMessage') {
      const content = Array.isArray(item.content) ? item.content : [];
      const text = content
        .filter((/** @type {any} */ c) => c?.type === 'text' && typeof c.text === 'string')
        .map((/** @type {any} */ c) => c.text)
        .join('\n');
      const images = content
        .filter((/** @type {any} */ c) => c?.type === 'image' || c?.type === 'localImage')
        .map(() => ({ type: 'image' }));
      foldSummary(items, { t: 'user', turnId, user: { content: [{ type: 'text', text }, ...images] } });
      continue;
    }
    for (const { update } of mapper.map('item/completed', { turnId, item })) foldSummary(items, { t: 'update', turnId, update });
  }
  if (turn?.status && turn.status !== 'inProgress')
    foldSummary(items, {
      t: 'end',
      turnId,
      stopReason: stopReasonOf(turn.status),
      ...(turn.error?.message ? { error: String(turn.error.message) } : {}),
    });
  return finishItems(items);
}

/** The bytes items take on the wire. @param {any[]} items */
const bytesOf = (items) => Buffer.byteLength(JSON.stringify(items));

/** What a failed request says: a thread the app-server does not know is gone; anything else (not started, a timeout) stays what it is. @param {any} error */
function gone(error) {
  if (!error?.reason && /not found|no rollout|unknown thread|does not exist/i.test(String(error?.message ?? '')))
    return readFailure('That thread is no longer on this machine.', 'gone');
  return error;
}

/**
 * The read of the Codex adapter's capability.
 * @param {(method: string, params: object, o?: { timeoutMs?: number }) => Promise<any>} request one request to the Host's own app-server, refused (`not_started`) while it is not running
 */
export const codexRead =
  (request) =>
  /** @param {string} id @param {{ cursor?: string, limit?: number, maxBytes?: number }} [o] @returns {Promise<{ items: any[], next?: string, cut?: number }>} */
  async (id, { cursor, limit = NATIVE_READ_LIMIT, maxBytes = NATIVE_READ_BYTES } = {}) => {
    const after = cursor === undefined ? undefined : CURSOR.exec(cursor)?.[1];
    if (cursor !== undefined && !after) throw readFailure('That is not a place in this thread.', 'bad_cursor');
    /** @param {number} turns */
    const ask = (turns) =>
      request('thread/turns/list', {
        threadId: id,
        ...(after ? { cursor: after } : {}),
        limit: turns,
        sortDirection: 'asc',
        itemsView: 'full',
      }).catch((error) => Promise.reject(gone(error)));
    let page = await ask(Math.min(TURNS_MAX, limit));
    let turns = (Array.isArray(page?.data) ? page.data : []).map(itemsOfTurn);
    // how many whole turns fit the page's caps (the first always does: one over them alone is cut below)
    let fit = 0;
    /** @type {any[]} */
    let all = [];
    while (fit < turns.length) {
      const grown = all.concat(turns[fit]);
      if (fit > 0 && (grown.length > limit || bytesOf(grown) > maxBytes)) break;
      all = grown;
      fit++;
    }
    // more turns came than fit: asked again for those that do, so the next page starts right after them
    if (fit < turns.length) {
      page = await ask(fit);
      turns = (Array.isArray(page?.data) ? page.data : []).map(itemsOfTurn).slice(0, fit);
    }
    /** @type {any[]} */
    let items = turns.flat();
    // one turn alone over the caps: what does not fit is cut, and the page says how many items it left out
    let cut = 0;
    if (items.length > limit) (cut += items.length - limit), (items = items.slice(0, limit));
    while (items.length > 1 && bytesOf(items) > maxBytes) cut++, items.pop();
    const next =
      typeof page?.nextCursor === 'string' && page.nextCursor && CURSOR.test(`k${page.nextCursor}`) ? `k${page.nextCursor}` : undefined;
    return { items, ...(next ? { next } : {}), ...(cut ? { cut } : {}) };
  };
