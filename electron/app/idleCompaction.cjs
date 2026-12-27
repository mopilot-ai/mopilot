// Idle compaction's composition in the app: its setting, the Claude Code chats' context snapshots, what each chat's composer and account say, and the compaction itself as the chat controller sends it (electron/session/idleCompaction.cjs).
const { IdleCompaction } = require('../session/idleCompaction.cjs');
const { idleCompactEnabled } = require('../../shared/cacheIdle.mjs');
const { busy } = require('../session/controllerEvents.cjs');
const { addHook } = require('../session/hookChain.cjs');
const { appContext } = require('../context/index.cjs');
const path = require('node:path');
const os = require('node:os');
const { listedChat } = require('./ipc/attention.cjs');
const { voiceWriter } = require('../session/voice.cjs');
const { folderMutation } = require('../session/folderMutation.cjs');
const { authoredInput } = require('../session/authoredInput.cjs');
const { managedSettingsFile } = require('../plugins/delivery.cjs');
const { readJsonRecord } = require('../platform/fsutil.cjs');

/** Whether a login pays per use or not at all, as the registry says (identity/contract/registry.cjs): a plan's usage is what a compaction spends. */
const PLAN = new Set(['subscription', 'harness']);

/**
 * How the chat is paid for, from the account it runs on (not any other login of the harness): a key or the user's own
 * provider runs every login and bills per use, so such a chat is never compacted on its own; a plan login has the usage left
 * its own windows say, as a fraction. A login that is not known is not spent on either.
 * @param {{ live: any, claude: any }} o
 * @param {string} chatId
 */
function accountOf({ live, claude }, chatId) {
  const never = { perUse: true, left: null };
  if (!claude?.turnApi || claude.turnApi.keyMode() || claude.turnApi.metered()) return never;
  const login = live.controller.adapterOf?.(chatId)?.accountOf?.(chatId) ?? null;
  const own = (live.identity?.instances('claude') ?? []).find((i) => (login === null ? i.active : i.account === login));
  if (!own || !PLAN.has(own.billing)) return never;
  if (own.limited) return { perUse: false, left: 0 };
  return { perUse: false, left: typeof own.left === 'number' ? own.left / 100 : null };
}

/** What the controller itself would hold, refuse or queue a message for: its own checks, read the way its sends read them. */
const CONTROLLER_PROBES = { listedChat, voiceWriter, folderMutation };

/**
 * Whether the controller would hold, refuse or queue what is sent to the chat: it is not listed (archived, deleted), it is
 * being moved or a machine owns it, Voice is writing it or its folder is being changed.
 * @param {any} live @param {string} chatId @param {typeof CONTROLLER_PROBES} [probes]
 */
function heldByController(live, chatId, probes = CONTROLLER_PROBES) {
  const { controller } = live;
  return (
    probes.listedChat(live, chatId) === false ||
    !!controller.remote?.moving?.(chatId) ||
    !!controller.remote?.owns?.(chatId) ||
    !!probes.voiceWriter(controller, chatId) ||
    !!probes.folderMutation(controller, chatId)
  );
}

/**
 * Whether Claude Code's own setting for compacting a long session while it sits idle is on (`idleCompaction` in its user
 * settings, or the managed ones over them): it does the same, so this holds. Off or unset: not on.
 * @param {{ home?: string, env?: Record<string, string | undefined>, managed?: string }} [o]
 */
function claudeOwnIdleCompaction({ home = os.homedir(), env = process.env, managed = managedSettingsFile() } = {}) {
  let on = false;
  for (const file of [path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json'), managed]) {
    const v = readJsonRecord(file)?.idleCompaction;
    if (typeof v === 'boolean') on = v;
  }
  return on;
}

/**
 * Whether the chat's next turn runs on the model, effort, speed and login of its last, which is the cache a compaction
 * builds on; a chat whose session is not running has no last turn to compare with.
 * @param {any} live @param {string} chatId
 */
function sameCache(live, chatId) {
  const adapter = live.controller.adapterOf?.(chatId);
  const key = live.controller.ref?.(chatId)?.key;
  const last = key ? adapter?.live?.get(key) : undefined;
  if (!last) return true;
  const next = adapter.settings(chatId, {});
  return ['model', 'effort', 'fast', 'account'].every((k) => (last[k] ?? null) === (next[k] ?? null));
}

/**
 * @param {{ live: any, readState: () => any, claude: any, broadcastAll: (channel: string, payload: unknown) => void }} o
 */
function createIdleCompaction({ live, readState, claude, broadcastAll }) {
  const service = new IdleCompaction({
    enabled: () => idleCompactEnabled(readState()?.prefs),
    // one snapshot per chat: the one of the session the chat is on now
    snapshots: () => {
      const newest = new Map();
      for (const { chatId, nativeId, snapshot, at } of appContext()?.service.cached() ?? []) {
        if (live.controller.nativeOf(chatId) === nativeId) newest.set(chatId, { chatId, snapshot, at });
      }
      return newest.values();
    },
    get state() {
      return live.controller.state;
    },
    busy,
    // the windows' own answer: a service that is not there yet, or a window that has not answered, counts as someone typing
    typing: (chatId) => live.composerActivity?.typing(chatId) ?? true,
    account: (chatId) => accountOf({ live, claude }, chatId),
    // what the controller would hold, refuse or queue: a chat not listed, being moved, a machine's, Voice's, or whose folder is changing
    held: (chatId) => heldByController(live, chatId),
    claudeOwns: () => claudeOwnIdleCompaction(),
    sameCache: (chatId) => sameCache(live, chatId),
    // the command is the app's, not a message of the person's: it is not shown in the chat. Every window reads the chat's
    // meta again before the input reaches its transcript, or an open one draws the command as the person's message
    make: (chatId, text) => {
      const item = authoredInput(live.chats, chatId, text, { by: 'mopilot', title: 'Compacted while idle', hidden: true });
      broadcastAll('chats:changed', { id: chatId, chat: live.chats.get(chatId) });
      return item;
    },
    send: (chatId, item) => live.controller.send(chatId, item, null, true),
  });
  if (live.chatDeletion) addHook(live.chatDeletion, 'onDeleted', (receipt) => service.forget(receipt.chatId));
  return service;
}

module.exports = { createIdleCompaction, claudeOwnIdleCompaction, heldByController, sameCache };
