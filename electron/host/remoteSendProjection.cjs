// Owns the remote-send queue projection and the sent inputs retained until a transcript turn has been applied.
const { waitingFor } = require('./outbox.cjs');

/** @param {{ outbox: any, state: () => any, ownerOf: (chatId: string) => { hostId: string, epoch: number }, rowOf: (hostId: string) => any, connected: (hostId: string) => boolean, signin: Set<string>, refused: Map<string, any>, describe: (chatId: string, entry: any) => { line: string, action: string | null, retry: boolean, mode?: string, named?: true, agent?: string, machine: string, hostId: string }, moved: Set<string>, moving: Map<string, string | null>, sideStart?: (chatId: string) => unknown, accepted?: (chatId: string, entry?: any) => void }} o */
function createSendProjection({ outbox, state, ownerOf, rowOf, connected, signin, refused, describe, moved, moving, sideStart, accepted }) {
  /** @type {Map<string, { key: string, text: string, item: any, shown: boolean }[]>} */
  const sentLog = new Map();
  const has = (/** @type {string} */ chatId, /** @type {string} */ key) => (sentLog.get(chatId) ?? []).some((m) => m.key === key);
  const pendingStart = (/** @type {string} */ chatId, /** @type {string} */ key) => Boolean(sideStart?.(chatId)) && has(chatId, key);
  /** @type {Map<string, Set<string>>} */
  const shown = new Map();
  /** Drains running now per chat (one joined by another counts twice): their messages are on their way to the Host. @type {Map<string, number>} */
  const sendingChats = new Map();
  /** A message the Host took behind its running turn (remoteSend.cjs drainChat). @param {any} e */
  const queuedOnHost = (e) => e.state === 'sent' && e.options?.hostQueued === true;
  /**
   * One the machine that owns the chat holds: only its turn start retires it. One kept by an owner the chat has left (a move, the continue
   * dialog) is held nowhere the chat runs now, and waits for the person. @param {string} chatId @param {any} e
   */
  const heldOnHost = (chatId, e) => {
    const owner = ownerOf(chatId);
    return queuedOnHost(e) && e.options.queuedOn === owner.hostId && e.epoch === owner.epoch;
  };
  /** @param {string} chatId @param {any} entry */
  function refusalOf(chatId, entry) {
    const { line, action, retry, agent, machine, hostId, mode, named } = describe(chatId, entry);
    // `own`: this app refused it before the Host saw it, so the row does not say the Host did
    return {
      error: line,
      refusal: {
        code: entry.code,
        action,
        retry,
        hostId,
        machine,
        ...(entry.own === true ? { own: true } : {}),
        ...(named ? { named: true } : {}),
        ...(agent ? { agent } : {}),
        ...(mode ? { mode } : {}),
        ...(named ? { named: true } : {}),
      },
    };
  }
  /** Keys of messages the Host took into its running turn: nothing starts a turn for them, so they leave the queue when that turn ends. @type {Set<string>} */
  const steeredKeys = new Set();
  /** The chat's queue: what the controller put there, then the messages kept for the Host. @param {string} chatId */
  function project(chatId) {
    const store = state();
    const own = shown.get(chatId) ?? new Set();
    // one the sending window draws in the transcript (a chat idle at send) is not waiting while the chat's drain runs (it sends
    // that one or one before it): a projection meanwhile (a heartbeat) does not flash it into the queue; a row the queue already
    // shows, and a side chat's unconfirmed start, stay; one that does not go shows once the drain settles (remoteSend.cjs drainChat)
    const going = sendingChats.has(chatId);
    const drawn = (/** @type {any} */ e) => going && e.options?.shown === true && !own.has(e.key) && !pendingStart(chatId, e.key);
    // a message the Host took behind its running turn waits on the machine: shown until that turn starts (hostQueued)
    const entries = outbox.pending(chatId).filter((e) => e.state === 'queued' || queuedOnHost(e));
    const waiting = entries.filter((e) => e.state === 'sent' || !drawn(e));
    const { hostId } = ownerOf(chatId);
    // away until both the registry and the connection say the machine answers
    const online = waitingFor(rowOf(hostId)) === null && connected(hostId);
    const items = waiting.map((e) => ({
      .../** @type {any} */ (e.options).item,
      id: e.key,
      waitingFor: heldOnHost(chatId, e)
        ? 'hostQueued'
        : e.state === 'sent'
          ? 'hostMoved'
          : moving.has(chatId)
            ? 'hostMoving'
            : signin.has(e.key)
              ? 'orgSignin'
              : refused.has(e.key)
                ? 'hostRefused'
                : moved.has(e.key)
                  ? 'hostMoved'
                  : online
                    ? undefined
                    : 'host',
      // the machine the move is going to, for the row's cause
      ...(moving.get(chatId) ? { movingTo: moving.get(chatId) } : {}),
      // why the Host refused it, as the row says it: the cause, the one action that fixes it and whether Retry can succeed
      ...(refused.has(e.key) ? refusalOf(chatId, refused.get(e.key)) : {}),
      ...(pendingStart(chatId, e.key) ? { pendingStart: true } : {}),
    }));
    // a message the Host has but the transcript does not yet shows as it was sent, with no waiting state
    // the window that sent it already draws it in the transcript (a chat idle at send): the queue only has what is really waiting
    const taken = (sentLog.get(chatId) ?? []).filter((m) => !m.shown && !entries.some((e) => e.key === m.key));
    items.unshift(
      ...taken.map((m) => ({ ...m.item, id: m.key, waitingFor: undefined, ...(steeredKeys.has(m.key) ? { steered: true } : {}) })),
    );
    shown.set(chatId, new Set(items.map((i) => i.id)));
    const rest = store.get(chatId).queue.filter((q) => !own.has(q.id));
    store.patch(chatId, { queue: [...rest, ...items] });
  }

  return {
    project,
    has,
    /**
     * The outbox's drain of the chat (outbox.cjs), its messages going to the Host: until it settles, between its sends too, a drawn
     * message is not flashed into the queue. The caller projects once it settles.
     * @param {string} chatId @param {any} o the outbox drain's options @returns {Promise<any>}
     */
    async drain(chatId, o) {
      sendingChats.set(chatId, (sendingChats.get(chatId) ?? 0) + 1);
      try {
        return await outbox.drain(chatId, o);
      } finally {
        const left = /** @type {number} */ (sendingChats.get(chatId)) - 1;
        if (left) sendingChats.set(chatId, left);
        else sendingChats.delete(chatId);
      }
    },
    pendingStart,
    /** Whether the machine that owns the chat holds this message behind its running turn. @param {string} chatId @param {string} key */
    heldOnHost: (chatId, key) => outbox.pending(chatId).some((/** @type {any} */ e) => e.key === key && heldOnHost(chatId, e)),
    /**
     * "Send now" on a kept message: false when the machine that owns the chat holds it (its turn start sends it). One a machine the chat has left
     * held goes back to the queue, for the chat's owner now. @param {string} chatId @param {string} key
     */
    takeBack(chatId, key) {
      const e = outbox.pending(chatId).find((/** @type {any} */ x) => x.key === key);
      if (heldOnHost(chatId, e)) return false;
      if (e.state !== 'sent') return true;
      outbox.requeue(chatId, [key]);
      outbox.rebase(chatId, ownerOf(chatId).epoch, (/** @type {any} */ x) => x.key === key);
      // its sent row goes with it: a machine it goes to remembers it again, and this Mac's controller shows its own
      sentLog.set(
        chatId,
        (sentLog.get(chatId) ?? []).filter((m) => m.key !== key),
      );
      return true;
    },
    /** @param {string} chatId @param {string} key @param {string} text @param {any} item @param {boolean} [shown] the sending window draws it in the transcript at once */
    remember(chatId, key, text, item, shown = false) {
      const log = sentLog.get(chatId) ?? [];
      if (!log.some((m) => m.key === key)) sentLog.set(chatId, [...log, { key, text, item: { ...item, id: key }, shown }]);
    },
    /** The Host took this message into its running turn: shown as sent, without Send, until the turn ends. @param {string} chatId @param {string} key */
    steered(chatId, key) {
      if (!(sentLog.get(chatId) ?? []).some((m) => m.key === key)) return;
      steeredKeys.add(key);
      project(chatId);
    },
    /** @param {string} chatId @param {string} key */
    forget(chatId, key) {
      sentLog.set(
        chatId,
        (sentLog.get(chatId) ?? []).filter((m) => m.key !== key),
      );
    },
    /** @param {string} chatId @param {string} key */
    remove(chatId, key) {
      const log = sentLog.get(chatId);
      // one a machine the chat has left held (the caller refuses one its owner holds) is kept nowhere else: it goes too, after a restart as well
      const leftBehind = outbox.pending(chatId).some((/** @type {any} */ e) => e.key === key && queuedOnHost(e));
      if (!leftBehind && !log?.some((m) => m.key === key)) return false;
      if (leftBehind) outbox.ack(chatId, [key]);
      sentLog.set(
        chatId,
        (log ?? []).filter((m) => m.key !== key),
      );
      project(chatId);
      return true;
    },
    sent: {
      /** Read without retiring the bubble; the transcript settles it after applying the turn start. @param {string} chatId @param {string} [key] @returns {string | undefined} */
      take(chatId, key) {
        const log = sentLog.get(chatId) ?? [];
        return ((key ? log.find((m) => m.key === key) : undefined) ?? log[0])?.text;
      },
      /** The attachments of a message this Mac sent and the transcript does not have yet. @param {string} chatId @param {string} [key] @returns {any[] | undefined} */
      attached(chatId, key) {
        return key ? (sentLog.get(chatId) ?? []).find((m) => m.key === key)?.item.attachments : undefined;
      },
      /** The turn the Host took steered messages into has ended: they leave the queue. @param {string} chatId */
      settleSteered(chatId) {
        const log = sentLog.get(chatId) ?? [];
        const done = log.filter((m) => steeredKeys.has(m.key));
        if (!done.length) return;
        for (const m of done) {
          outbox.ack(chatId, [m.key]);
          steeredKeys.delete(m.key);
        }
        sentLog.set(
          chatId,
          log.filter((m) => !done.includes(m)),
        );
        project(chatId);
      },
      /**
       * A turn start or a recorded input names a message: what this Mac sent is settled. `unnamed`: the start names no message (Codex's own turn id,
       * an older Host), so the text it carries, or (`empty`) its having only an image or file, is what ties it to a message held on the machine.
       * @param {string} chatId @param {string | undefined} text @param {string} [key] @param {{ unnamed?: boolean, empty?: boolean }} [how]
       */
      seen(chatId, text, key, how = {}) {
        const log = sentLog.get(chatId);
        const pending = outbox.pending(chatId);
        const exact = key ? (log?.findIndex((m) => m.key === key) ?? -1) : -1;
        // a row the machine holds is settled only by its own start, never by another message's text
        const held = (/** @type {string} */ k) => pending.some((e) => e.key === k && queuedOnHost(e));
        const at = exact >= 0 || text === undefined ? exact : (log?.findIndex((m) => m.text === text && !held(m.key)) ?? -1);
        const keptEntry = key !== undefined ? pending.find((e) => e.key === key) : undefined;
        /** What the Host was given for a message it holds, selected text included (remoteSendDelivery.cjs). @param {any} e */
        const givenText = (e) => /** @type {string} */ (e.options.sentText);
        const holding = how.unnamed ? pending.filter((e) => heldOnHost(chatId, e)) : [];
        // Codex names its own turn: after a restart the in-memory log is gone, so the text the Host was given is what names it
        const byText = text === undefined ? undefined : holding.find((e) => givenText(e).trim() === text.trim());
        // an image or file only has no text to match: the oldest held message with none is the one this start began
        const byEmpty = how.empty ? holding.find((e) => givenText(e).trim() === '') : undefined;
        const entry = keptEntry ?? byText ?? byEmpty;
        if (!entry && at < 0) return;
        const settled = entry?.key ?? log?.[at]?.key;
        outbox.ack(chatId, [/** @type {string} */ (settled)]);
        accepted?.(chatId, entry);
        // a key or an empty-text start may settle an entry without matching the log's text: retire that row by its key too
        const removeAt = at >= 0 ? at : (log?.findIndex((m) => m.key === settled) ?? -1);
        if (log && removeAt >= 0)
          sentLog.set(
            chatId,
            log.filter((_, i) => i !== removeAt),
          );
        project(chatId);
      },
    },
  };
}
module.exports = { createSendProjection };
