// External transcript watching: per-thread Codex rollout subscriptions and Codex/Claude reconciliation using current session services.
const path = require('node:path');
const { clock } = require('../platform/ports/clock.cjs');
const { fs } = require('../platform/ports/fs.cjs');
const { claudeTailRunning, claudeTailPrompt, mtimeOf, tailLines } = require('../session/contract/reconcile.cjs');
const { cutOffHere } = require('../session/contract/cutOff.cjs');
const { byFamily } = require('../session/contract/route.cjs');

/**
 * @param {{ broadcast: (channel: string, ...args: any[]) => void, claude: Pick<ReturnType<typeof import('../harness/claude/index.cjs').createClaudeHarness>, 'ownWrites' | 'turnApi'>,
 *   live: { readonly external: InstanceType<typeof import('../session/contract/reconcile.cjs').ExternalWrites> | null,
 *           readonly controller: InstanceType<typeof import('../session/controller.cjs').ChatController>,
 *           readonly codex: InstanceType<typeof import('../harness/codex.cjs').CodexAdapter> } }} o
 *   live getters retain startup/replacement binding rather than capturing services before they are assigned.
 */
function createTranscriptWatchers({ broadcast, claude, live }) {
  const startedAt = clock.now();
  /* A Codex thread another client is writing only changes on disk: watch its rollout file. */
  const rolloutWatchers = new Map();
  function watchRollout(threadId, file) {
    if (rolloutWatchers.has(threadId)) return true;
    // only Codex session logs
    if (typeof file !== 'string' || !file.endsWith('.jsonl') || !file.includes(`${path.sep}sessions${path.sep}`)) return false;
    try {
      /** @type {import('node:fs').FSWatcher & { timer?: NodeJS.Timeout }} */
      const w = fs.watch(file, () => {
        if (rolloutWatchers.get(threadId) !== w) return;
        clearTimeout(w.timer);
        w.timer = setTimeout(() => {
          broadcast('codex:rollout', threadId);
          reconcileCodex(threadId, file);
        }, 250);
      });
      // a failed watcher (the file went away) is let go, so the thread can be watched again
      w.on('error', () => rolloutWatchers.get(threadId) === w && unwatchRollout(threadId));
      rolloutWatchers.set(threadId, w);
      reconcileCodex(threadId, file);
      return true;
    } catch {
      return false;
    }
  }
  function unwatchRollout(threadId) {
    const w = rolloutWatchers.get(threadId);
    clearTimeout(w?.timer);
    w?.close();
    rolloutWatchers.delete(threadId);
    live.external?.forget(live.controller.chatOf(threadId), { kind: 'codex', key: threadId });
  }
  /** Another Codex client wrote the thread: is it running a turn on it? */
  const reconcileCodex = (threadId, file) =>
    live.external?.reconcile(live.controller.chatOf(threadId), file, () => live.codex.runningElsewhere(threadId), {
      kind: 'codex',
      key: threadId,
    });
  /** Another app wrote a Claude transcript: is its tail mid-turn? */
  const reconcileClaude = (key, file) =>
    live.external?.reconcile(
      live.controller.chatOf(key),
      file,
      () => !claude.ownWrites(key) && claudeTailRunning(tailLines(file)) && !cutOffTail(key, file),
      { kind: 'claude', key },
    );
  /**
   * The tail is the turn this app's own quit or crash cut off, which nobody runs: only what is asked after it is another app's. One still
   * written since this app started has a program that outlived a crash: it is not cut off, and that program runs it as another app would.
   */
  function cutOffTail(key, file) {
    const { state } = live.controller;
    const chatId = live.controller.chatOf(key);
    if (!state?.get(chatId).cutOffTurn || !cutOffHere(state, chatId, claudeTailPrompt(file))) return false;
    if (mtimeOf(file) <= startedAt) return true;
    state.patch(chatId, { cutOffTurn: null });
    return false;
  }
  const forgetClaude = (key) => live.external?.forget(live.controller.chatOf(key), { kind: 'claude', key });

  /**
   * What reads whether another program is on a session's turn, by harness. None for Codex, which locks a thread another
   * client writes, so the send itself finds it (harness/codexTurns.cjs ThreadLocked), nor for ACP, whose agents don't
   * tell, or a terminal agent, which runs in MoPilot's own terminal.
   */
  const SESSION_IN_USE = {
    codex: null,
    claude: async ({ id, key }) => {
      const file = await claude.turnApi.findTranscript(id);
      return !!file && !!(await reconcileClaude(key, file));
    },
    acp: null,
    terminal: null,
  };
  /**
   * Whether another program is on a turn of the chat, read now: for a message no window sends (the side panel, a phone, the
   * command line, another chat), as the chat's state says so only while a window follows the chat.
   * @param {string} chatId
   * @returns {Promise<boolean>}
   */
  async function runsElsewhere(chatId) {
    const ref = live.controller.ref(chatId);
    const inUse = byFamily(SESSION_IN_USE, ref.kind);
    return inUse ? inUse(ref) : live.controller.state.get(chatId).runningElsewhere;
  }

  return { watchRollout, unwatchRollout, reconcileClaude, forgetClaude, runsElsewhere, rolloutWatchers };
}

module.exports = { createTranscriptWatchers };
