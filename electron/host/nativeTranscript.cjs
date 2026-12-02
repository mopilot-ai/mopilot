// A native session's transcript as the chat view draws it (#5576, Phase 4; flag `hosts.nativeSessions`): the finished items `host.native.read` serves (`{ t: 'user' | 'assistant', turnId, text }`, a tool call as `{ t: 'event', family: 'acp', event }`, the shape shared/host/fold.mjs `foldSummary` makes) turned back into the transcript records a MoPilot chat keeps, then into turns by the same translator a chat's history is read with (electron/harness/items/acpTranslator.cjs), so a session started outside MoPilot reads like any chat.
const { RECORDED, recordOf } = require('../../shared/host/fold.mjs');

const isObject = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const turnOf = (/** @type {any} */ item) => (item?.t === 'event' ? item.event?.turnId : item?.turnId);

/**
 * The transcript records of a native session's items, oldest first: each turn opens with its prompt (or with an empty one when the agent began it unasked) and ends where the next begins, and the last ends too (a read-only view draws no running turn). An item that is none of the three is left out.
 * @param {unknown[]} items @param {number} at the time the records are stamped with
 * @returns {any[]}
 */
function recordsOf(items, at) {
  /** @type {any[]} */
  const out = [];
  /** @type {string | null} */
  let open = null;
  /** how the open turn ended, as its reply said */
  let ending = { stopReason: 'end_turn', error: null };
  const end = () => {
    if (open !== null) out.push({ t: 'end', turnId: open, stopReason: ending.stopReason, error: ending.error, at });
    open = null;
  };
  const begin = (/** @type {string} */ turnId, /** @type {string} */ text) => {
    end();
    open = turnId;
    ending = { stopReason: 'end_turn', error: null };
    out.push(
      recordOf(
        { kind: 'turnStart', turnId, user: { id: `${turnId}:user`, clientId: null, content: text ? [{ type: 'text', text }] : [] } },
        at,
      ),
    );
  };
  for (const item of /** @type {any[]} */ (items)) {
    const turnId = turnOf(item);
    if (!isObject(item) || typeof turnId !== 'string' || !turnId) continue;
    if (item.t === 'user') {
      begin(turnId, typeof item.text === 'string' ? item.text : '');
      continue;
    }
    const event =
      item.t === 'assistant' && typeof item.text === 'string'
        ? { kind: 'update', turnId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: item.text } } }
        : item.t === 'event' && isObject(item.event) && RECORDED.has(item.event.kind) && item.event.kind !== 'turnStart'
          ? item.event
          : null;
    if (!event || event.kind === 'turnEnd') continue;
    if (open !== turnId) begin(turnId, '');
    if (item.t === 'assistant') {
      if (typeof item.stopReason === 'string' && item.stopReason) ending.stopReason = item.stopReason;
      if (typeof item.error === 'string' && item.error) ending.error = /** @type {any} */ (item.error);
    }
    out.push(recordOf(event, at));
  }
  end();
  return out;
}

/**
 * The turns of a native session's items, as the chat view's TurnState.
 * @param {unknown[]} items @param {string} chatId the row's id, which the translator names the thread by
 * @param {{ at?: number, build?: (records: any[], threadId: string, cwd: string) => any[] }} [o] `build`: the translator (the core's; a test's own)
 */
function nativeTurns(items, chatId, { at = Date.now(), build = require('../harness/items/acpTranslator.cjs').buildAcpTurns } = {}) {
  const records = recordsOf(items, at);
  return records.length ? build(records, chatId, '') : [];
}

module.exports = { recordsOf, nativeTurns };
