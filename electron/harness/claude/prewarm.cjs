// Claude Code's prewarm hook (electron/session/contract/prewarm.cjs, #1664). While a new chat's composer is open, this starts the
// CLI that chat's first send would start, under a session id the chat then takes. It uses the settings that send would
// work out (ClaudeAdapter.settings), so the send only writes the prompt. The CLI writes no transcript before its first
// message.
const crypto = require('node:crypto');
const { withTimeout } = require('../../platform/timeout.cjs');
const { emptySnapshot, withClaudeBreakdown } = require('../../../shared/contextSnapshot.mjs');
const { noteAutoTurn } = require('./own.cjs');

/** A chat with no pick of its own yet: the defaults and the login a new chat runs on. */
const NEW_CHAT = 'claude:new-chat';
/** How long the warmed CLI may take to say what its context holds (a summary is counted locally). */
const CONTEXT_MS = 15_000;

/**
 * @param {object} o
 * @param {Pick<InstanceType<typeof import('./adapter.cjs').ClaudeAdapter>, 'settings' | 'live'> & { prefs?: () => any }} o.adapter
 * @param {{ prewarm: (key: string, opts: object) => Promise<void>, prewarmTaken: (key: string) => unknown,
 *           prewarmDrop: (key: string) => Promise<unknown>, billingSig: (plan?: boolean) => string, nativeChromeFor: (account: string) => boolean,
 *           artifactsOf: (key: string | null) => { on: boolean }, isLive: (key: string) => boolean,
 *           gatewayDenials?: () => object[],
 *           turnApi: { control: (key: string, method: string, arg?: any) => Promise<unknown> } }} o.api
 *   electron/harness/claude/index.cjs
 * @returns {import('../../session/contract/prewarm.cjs').PrewarmHook}
 */
function claudePrewarm({ adapter, api }) {
  const settingsNow = () => {
    // a new chat starts in the Auto mode new chats use, so its first send runs on the billing that mode gives (own.cjs)
    noteAutoTurn(adapter, NEW_CHAT, { autoMode: adapter.prefs?.()?.autoRouteNewChats });
    return adapter.settings(NEW_CHAT, {});
  };
  return {
    /** A CLI runs in its chat's folder on its login and billing, with its model, effort, permission and binary. */
    key(spec) {
      // a temporary chat writes nothing to disk and stays on the login it started on: it starts on send, as before
      if (typeof spec.cwd !== 'string' || !spec.cwd || spec.ephemeral) return null;
      const st = settingsNow();
      // (an absent value reads null in the key)
      // whether the CLI runs Claude in Chrome is fixed at its start, like its login (harness/claude/sessions.cjs nativeChrome)
      const chrome = api.nativeChromeFor(st.account);
      return JSON.stringify([
        spec.cwd,
        st.account,
        api.billingSig(!!st.plan),
        chrome,
        // and whether it has the Artifact tool (CLAUDE_CODE_ARTIFACT, electron/harness/claude/artifacts.cjs)
        api.artifactsOf(null).on,
        st.model,
        st.effort,
        st.permission,
        st.fast,
        st.prefs.claudeBin,
        // and the MCP gateway's servers it denies, fixed at its start (gatewayNative.cjs)
        api.gatewayDenials?.() ?? [],
      ]);
    },
    async warm(spec) {
      const id = crypto.randomUUID();
      const key = `claude:${id}`;
      const st = settingsNow();
      const want = { model: st.model, effort: st.effort, permission: st.permission, fast: st.fast, account: st.account, plan: st.plan };
      // what ClaudeAdapter.beginTurn and ChatController.claudeDeliver would hand send() for this chat's first message
      await api.prewarm(key, {
        bin: st.prefs.claudeBin,
        sessionId: id,
        resume: false,
        cwd: spec.cwd,
        forkFrom: undefined,
        ephemeral: false,
        ...want,
        basePermission: st.prefs.permission,
        chatId: key,
      });
      // a model, effort or permission picked before the send is applied to this CLI in place (liveControls)
      adapter.live.set(key, want);
      return { id, key };
    },
    // a CLI that quit meanwhile (a config change restarted it, it crashed) leaves the send to start one
    valid: (h) => api.isLive(h.key),
    claim(h) {
      api.prewarmTaken(h.key);
      return { id: h.id };
    },
    dispose(h) {
      adapter.live.delete(h.key);
      return api.prewarmDrop(h.key);
    },
    /**
     * What the warmed CLI's context holds before any message (system prompt, tools, memory files, MCP tools), as
     * Claude Code's /context counts it, so the new chat's composer shows it as Claude Code does. Null when it can't say.
     */
    async context(h) {
      const reply = await withTimeout(
        Promise.resolve(api.turnApi.control(h.key, 'contextUsage', { detail: 'summary' })),
        CONTEXT_MS,
        `no answer in ${CONTEXT_MS / 1000}s`,
        { unref: true },
      );
      // a breakdown always counts both what the context holds and its window: an answer without them is none
      const s = withClaudeBreakdown(emptySnapshot(h.key, 0), reply, 0);
      if (!s) return null;
      const used = /** @type {number} */ (s.used);
      const window = /** @type {number} */ (s.window);
      return { used, window, autoCompactAt: s.autoCompact?.enabled ? s.autoCompact.threshold : null };
    },
  };
}

module.exports = { claudePrewarm, NEW_CHAT };
