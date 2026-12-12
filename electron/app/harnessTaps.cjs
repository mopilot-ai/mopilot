// What reads every harness's events in main besides the controller, with or without a window: the request ledger (electron/ledger), the context snapshots (electron/context), Codex's failed hook lines (session/hookNotes.cjs) and the line a goal leaves when it ends (session/goalOutcomeNotes.cjs), each on its own so one that throws costs neither the others nor the caller.
const { openRequestLedger } = require('../ledger/index.cjs');
const { openContextService } = require('../context/index.cjs');
const { HookNotes } = require('../session/hookNotes.cjs');
const { GoalOutcomeNotes } = require('../session/goalOutcomeNotes.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** One reader of an event; a throw is noted, never passed on. */
function hear(what, fn) {
  try {
    fn();
  } catch (error) {
    noteIgnored(what, error);
  }
}

/**
 * Every service that follows the sessions hears each patch main publishes; one not made yet is skipped.
 * @param {Record<string, any>} live @param {{ onSessionPatch(p: object): void }} taps @param {object} p
 */
function tellSessionPatch(live, taps, p) {
  for (const o of [live.computerUse, live.computerAccess, live.chromeRelay, live.chromePanel?.service, live.attention, taps])
    o?.onSessionPatch(p);
}

/**
 * The taps electron/app/sessions.cjs feeds: Codex's emitted events and raw messages, the ACP host's events; Claude Code's
 * events reach both through claude.observe, and a quit writes what each holds.
 * @param {Parameters<typeof openRequestLedger>[0] & Parameters<typeof openContextService>[0] & { live: { chats: any, lastTurnOf?: (chatId: string) => string | null }, broadcastAll: (channel: string, payload: any) => void }} o
 */
function openHarnessTaps(o) {
  const ledger = openRequestLedger(o);
  const context = openContextService(o);
  // a hook line thread/read can't give back is kept in the chat's own file, and every window shown the change (#2066)
  const chats = { record: (id) => o.live.chats.record(id), patchMeta: (id, patch) => o.live.chats.patchMeta(id, patch) };
  const changed = (id) => o.broadcastAll('chats:changed', { id, chat: o.live.chats.get(id) });
  const hookNotes = new HookNotes({ chats, chatOf: o.chatOf, changed });
  // a goal's end on any harness is a line in its chat (achieved, impossible, stopped, paused at a limit), only in a chat
  // this app keeps: record() would make one for any id
  const kept = { ...chats, record: (id) => (o.live.chats.get(id) ? o.live.chats.record(id) : undefined) };
  const goalOutcomes = new GoalOutcomeNotes({ chats: kept, changed });
  const lastTurnOf = (/** @type {string} */ chatId) => goalOutcomes.lastTurnOf(chatId);
  // sessions.cjs has no line of its own for this (its file-size ceiling is already spent): a routine's note (momoBackground.cjs)
  // needs the chat's last turn id after activeTurn already cleared to null, so this sets it on live directly
  o.live.lastTurnOf = lastTurnOf;
  return {
    ledger,
    context,
    lastTurnOf,
    /** @param {any} e */
    codexEmitted: (e) => hear('record an emitted event in the request ledger', () => ledger.codex.emitted(e)),
    /** @param {any} msg */
    codexMessage: (msg) => {
      hear('record an app-server message in the request ledger', () => ledger.codex.message(msg));
      hear("update a chat's context snapshot from an app-server message", () => context.service.codexMessage(msg));
      hear("keep a failed hook's line in its chat", () => hookNotes.observe(msg));
      // Codex's own goal reports reach main with or without a window (a window's report is the session patch)
      hear("keep the line a goal's end leaves in its chat", () => goalOutcomes.codexMessage(msg, o.chatOf));
    },
    /** @param {{ chatId: string, patch: Record<string, any> }} p a session patch main published */
    onSessionPatch: (p) => hear("keep the line a goal's end leaves in its chat", () => goalOutcomes.observe(p.chatId, p.patch)),
    /** @param {any} e */
    acpEvent: (e) => {
      hear('record a basic harness event in the request ledger', () => ledger.acp.event(e));
      hear("update a basic chat's context snapshot", () => context.service.acpEvent(e));
    },
    flush: () => {
      ledger.store.flushSync();
      context.store.flush();
    },
  };
}

module.exports = { openHarnessTaps, tellSessionPatch };
