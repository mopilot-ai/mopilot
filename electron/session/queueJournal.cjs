// Durable copy of each chat's queued messages, restored after a restart as held rows the user reviews before anything sends.
const path = require('node:path');
const { fs } = require('../platform/ports/fs.cjs');
const { writePrivate, readStoreFile } = require('../platform/fsutil.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { inputIsGuarded } = require('./contract/inputGuard.cjs');

const VERSION = 1;
/** A restored row waits for the user: the session store never drains a first row that waits (core takeNext), and the controller moves a ready row ahead of it (promoteReady). */
const RESTORED = 'restartRecovery';

/** Rows a Host's outbox holds while a chat moves or runs there (host/remoteSendProjection.cjs): the outbox delivers them itself. */
const HOST_WAITS = new Set(['host', 'hostMoving', 'hostMoved', 'hostRefused', 'orgSignin']);

/**
 * Whether only this journal would keep the row: one the user wrote and nothing else owns. A peer delivery keeps its own
 * record (peer-messages.json) and audio its own (audio-pending.json, restored as 'audioRecovery'); a Host's outbox
 * delivers what it holds; and an automatic input (a Continue after a limit, a side session's brief or wake-up, an
 * authored or plan-approval input) is only right while its owner's check holds, which a restart cannot carry.
 * @param {any} q @param {(q: any) => boolean} automatic
 */
const userOwned = (q, automatic) =>
  !!q &&
  !q.peer &&
  !q.sideSession &&
  !q.authored &&
  !q.planApproval &&
  !HOST_WAITS.has(q.waitingFor) &&
  !q.attachments?.some((a) => a?.kind === 'audio') &&
  !automatic(q);

/** A row as written: an inline image preview is dropped (the tray shows the attachment by name). */
const savedRow = (q) => ({
  ...q,
  attachments: (q.attachments ?? []).map((a) => {
    if (!a?.previewUrl?.startsWith?.('data:')) return a;
    const { previewUrl: _inline, ...rest } = a;
    return rest;
  }),
});

/**
 * A queue whose head is a restored row the user has not reviewed, with the first ready row moved ahead of the held
 * ones; null when nothing should move. A held row never stops what the user queues after the restart.
 * @param {any[]} queue
 */
function promoteReady(queue) {
  if (queue[0]?.waitingFor !== RESTORED) return null;
  const i = queue.findIndex((q) => !q.waitingFor);
  return i === -1 ? null : [queue[i], ...queue.slice(0, i), ...queue.slice(i + 1)];
}

/**
 * @param {string} file the journal file (<userData>/queued-messages.json)
 * @param {{ local?: (chatId: string) => boolean | null, automatic?: (q: any) => boolean }} [opts] whether a chat's queue is
 * this app's (a chat a Host runs keeps its queue there; null while that is not known yet), and whether a row is an automatic input
 */
function createQueueJournal(file, { local = () => true, automatic = () => false } = {}) {
  const { data, error: readError } = readStoreFile(file, 'queued messages');
  const error =
    readError ?? (data?.version != null && data.version !== VERSION ? new Error('Queued messages need a newer version of MoPilot') : null);
  /** @type {Record<string, any[]>} */
  let chats = data?.version === VERSION && data.chats && typeof data.chats === 'object' ? data.chats : {};
  const save = (next) => {
    if (error) throw error;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writePrivate(file, JSON.stringify({ version: VERSION, chats: next }), fs, { durable: true });
    chats = next;
  };
  const without = (chatId) => {
    const { [chatId]: _gone, ...rest } = chats;
    return rest;
  };
  return {
    /** The chat's queue changed to `queue`: what only this journal would keep is written. */
    note(chatId, queue) {
      const mine = local(chatId);
      // not known yet whose the chat is: what was saved stays as it is
      if (mine === null) return;
      const kept = mine && Array.isArray(queue) ? queue.filter((q) => userOwned(q, automatic)).map(savedRow) : [];
      if (JSON.stringify(kept) === JSON.stringify(chats[chatId] ?? [])) return;
      save(kept.length ? { ...chats, [chatId]: kept } : without(chatId));
    },
    /**
     * Puts each saved row back behind what its chat already queues, held for review. A chat that is gone (deleted, or
     * no longer known) loses its rows.
     * @param {{ state: { get(chatId: string): { queue: any[] }, patch(chatId: string, p: object): void } }} controller
     * @param {(chatId: string) => boolean} known
     */
    restore(controller, known) {
      if (error) throw error;
      const gone = [];
      // patching a queue publishes it, and note() then writes the held rows: read the saved rows before that
      for (const [chatId, rows] of Object.entries(chats)) {
        if (!known(chatId) || local(chatId) === false) {
          gone.push(chatId);
          continue;
        }
        const { queue } = controller.state.get(chatId);
        const missing = rows.filter((r) => !queue.some((q) => q.id === r.id));
        if (missing.length) controller.state.patch(chatId, { queue: [...queue, ...missing.map((r) => ({ ...r, waitingFor: RESTORED }))] });
      }
      if (gone.length) save(Object.fromEntries(Object.entries(chats).filter(([id]) => !gone.includes(id))));
    },
    /** The chat was deleted: its rows go with it. */
    delete(chatId) {
      if (chatId in chats) save(without(chatId));
    },
  };
}

/**
 * Main's journal (electron/app/sessions.cjs): a chat this app runs and keeps on disk has its queue kept, not one a
 * Host runs, not a temporary one. A failed write never stops the queue showing or sending; only a restart would lose it.
 * @param {string} userData the folder that holds queued-messages.json
 * @param {{ chats: { records: Map<string, unknown> }, chatDeletion?: { isDeleted(id: string): boolean }, queueJournal?: unknown }} live
 * @param {() => any} controller the ChatController, once it exists
 * @param {(ref: any) => boolean} temporary whether a chat's native session is a temporary one
 */
function mainQueueJournal(userData, live, controller, temporary) {
  const journal = createQueueJournal(path.join(userData, 'queued-messages.json'), {
    local: (chatId) => {
      const c = controller();
      if (!c) return null;
      return live.chats.records.has(chatId) && c.remote.owns?.(chatId) !== true && !temporary(c.ref(chatId));
    },
    automatic: inputIsGuarded,
  });
  live.queueJournal = journal;
  const guarded = (what, fn) => {
    try {
      fn();
    } catch (error) {
      noteIgnored(what, error);
    }
  };
  return {
    /** A session patch: one that changes a queue is written. */
    sessionPatch(p) {
      if (!('queue' in p.patch)) return;
      // main's own copy of the queue: the published patch is a clone without the rows' owner checks
      const queue = controller()?.state.get(p.chatId).queue ?? p.patch.queue;
      guarded('save the queued messages for after a restart', () => journal.note(p.chatId, queue));
    },
    /** At startup, once the controller exists: the last run's queued messages come back held. */
    restoreInto(c) {
      guarded('restore the messages queued before the restart', () =>
        journal.restore(c, (chatId) => live.chats.records.has(chatId) && !live.chatDeletion?.isDeleted(chatId)),
      );
    },
  };
}

module.exports = { createQueueJournal, mainQueueJournal, promoteReady, RESTORED };
