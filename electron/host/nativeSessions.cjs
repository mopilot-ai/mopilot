// The sessions people started outside MoPilot on each machine, as this Mac lists them (#5576, Phase 4; flag `hosts.nativeSessions`): a second chat index (chatIndex.cjs) that asks a Host for native rows only (`host.chats {origin: 'native'}` and `host.chats.watch {native: true}`, features `nativeList` and `nativeEvents`), and only for the machines some window shows now: a window says which of its "By machine" groups are expanded and visible, and a machine no window shows is closed like one turned off, its last list kept (an offline machine's rows are drawn greyed from it). With the flag off or Host access closed nothing is asked and nothing is kept. Reading one session goes through nativeSessionRead.cjs.
const { createChatIndex } = require('./chatIndex.cjs');
const { createNativeReader } = require('./nativeSessionRead.cjs');
const { nativeTurns } = require('./nativeTranscript.cjs');
const { NATIVE_LIST_FEATURE, NATIVE_EVENTS_FEATURE, parseNativeChatId } = require('../../shared/host/nativeChats.mjs');

/** Machines one window may say it shows. */
const MAX_SHOWN = 64;

/**
 * @param {object} o
 * @param {() => { list: () => { machines: { id: string, status: string, repositoryScope?: string }[] }, session: (id: string, onEvent?: (e: Record<string, any>) => void) => Promise<{ call: (method: string, params?: object) => Promise<any>, close: () => void }> }} o.service the machines service (electron/host/machines.cjs), asked only while the flag is on and Host access open
 * @param {() => boolean} o.allowed whether Host access is open
 * @param {() => boolean} o.flagOn whether `hosts.nativeSessions` is on
 * @param {() => void} o.onChange the windows hear of a change
 * @param {(error: unknown) => void} o.report
 * @param {(items: any[], chatId: string) => any[]} [o.turns] a session's turns from its items (default: nativeTranscript.cjs on the core)
 */
function createNativeSessions({ service, allowed, flagOn, onChange, report, turns = (items, chatId) => nativeTurns(items, chatId) }) {
  const on = () => flagOn() && allowed();
  /** @type {Map<unknown, Set<string>>} the machines each window shows */
  const shownBy = new Map();
  const shown = () => new Set([...shownBy.values()].flatMap((ids) => [...ids]));
  const index = createChatIndex({
    open: (record, onEvent) => service().session(record.id, onEvent),
    // a machine no window shows is closed and keeps its last list; with the flag off or Host closed there is none
    machines: () => {
      if (!on()) return [];
      const wanted = shown();
      return service()
        .list()
        .machines.map((m) => ({
          id: m.id,
          online: m.status === 'online',
          off: !wanted.has(m.id),
          pin: m.repositoryScope ?? '',
          record: { id: m.id },
        }));
    },
    onChange,
    report,
    listParams: { origin: 'native' },
    watchParams: { native: true },
    needs: [NATIVE_LIST_FEATURE, NATIVE_EVENTS_FEATURE],
    // a Host's own chats are the other index's
    keep: (row) => parseNativeChatId(row.chatId) !== null,
  });
  const reader = createNativeReader({ session: (id) => service().session(id), turns });
  const refused = () => Object.assign(new Error('Sessions started outside MoPilot are not shown.'), { code: 'not_allowed' });

  return {
    /** Follows what the registry and the flag say now (a machine came online, went away, the flag changed). */
    sync: () => index.sync(),
    /**
     * What one window shows now: the machines whose group is expanded while the window is visible (none when it is hidden or closed).
     * @param {unknown} owner the window @param {unknown} ids
     */
    show(owner, ids) {
      const next = new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && id).slice(0, MAX_SHOWN));
      if (next.size) shownBy.set(owner, next);
      else shownBy.delete(owner);
      index.sync();
    },
    /** Every machine's native rows, its state and its Host's notes; nothing while the flag is off or Host closed. */
    snapshot: () => (on() ? index.snapshot() : []),
    /** A person's Try again on a machine whose list failed. @param {unknown} machineId */
    again(machineId) {
      if (!on()) throw refused();
      index.again(String(machineId));
    },
    /** A session's turns as far as they are written (nativeSessionRead.cjs). @param {unknown} machineId @param {unknown} chatId */
    read(machineId, chatId) {
      if (!on()) return Promise.reject(refused());
      return reader.read(String(machineId), String(chatId));
    },
    dispose() {
      index.dispose();
      reader.dispose();
    },
  };
}

module.exports = { createNativeSessions, MAX_SHOWN };
