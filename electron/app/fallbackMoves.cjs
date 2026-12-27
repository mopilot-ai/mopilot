// The fallback order's composition (session/fallbackMoves.cjs) over main's services: the flag and the saved order, the account pools and the registry's usage, which steps "Automatic switching may use" lets a chat take, and what windows ask of it (the order's choices, "Switch back").
const path = require('node:path');
const { fs } = require('../platform/ports/fs.cjs');
const { FallbackMoves } = require('../session/fallbackMoves.cjs');
const { HarnessRests } = require('../session/harnessRests.cjs');
const { chooseHarness, quotaResetOf, billingWords } = require('../session/orchestration/autoHarness.cjs');
const { switchesInPlace } = require('../session/switch.cjs');
const { switchAccount } = require('../session/switchAccount.cjs');
const { switchLabel } = require('../session/switchAdapters.cjs');
const acpQuirks = require('../harness/quirks/index.cjs');
const { isEnabled } = require('../platform/flags.cjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { fallbackSteps, loginKey } = require('../../shared/fallbackChain.mjs');
const { autoSwitchBilling } = require('../../shared/limitPolicy.mjs');
const { isMomoMeta } = require('../../shared/momoChat.mjs');
const { noteIgnored } = require('../ignored.cjs');
const { accountMetaFor } = require('../identity/accountMeta.cjs');

const FLAG = 'shared.fallback.chain';
/** The registry's billing of a plan login (shared/remainingCapacity.mjs). */
const PLANS = new Set(['subscription', 'harness']);

/**
 * @param {object} o
 * @param {any} o.live main's late-bound services: the controller, chats, account pools and identity registry
 * @param {any} o.orchestrator what chooseHarness reads
 * @param {() => any} o.prefs
 * @param {(channel: string, payload: unknown) => void} o.broadcastAll
 * @param {string} o.userData where the resting logins are saved
 * @param {() => boolean} [o.enabled] the flag
 * @param {(chatId: string) => Promise<string | null>} [o.projectOf] the folder a chat works in
 */
function fallbackFor({ live, orchestrator, prefs, broadcastAll, userData, enabled = () => isEnabled(FLAG), projectOf }) {
  const controller = live.controller;
  /** The logins of a harness that has accounts of its own (Codex, Claude Code); a basic harness signs in by itself. */
  const logins = (/** @type {string} */ harness) => {
    if (parseKind(harness)?.basic) return [];
    return (live.identity?.instances(harness) ?? []).filter((/** @type {any} */ i) => i.status === 'ok' && i.kind !== 'sageKey');
  };
  const activeAccount = (/** @type {string} */ harness) => logins(harness).find((/** @type {any} */ i) => i.active)?.account ?? null;
  /**
   * Each harness with accounts per chat: the login that serves the chat now, and the one the user (or a move) pinned it to.
   * A login the pool or an ordinary turn merely placed it on is served, not pinned.
   * @type {Record<string, { served: (chatId: string, id: string) => string | null | undefined,
   *   pinned: (chatId: string, id: string) => string | null | undefined, unpinned?: (id: string) => void }>}
   */
  const ACCOUNTS = {
    codex: {
      served: (_chatId, threadId) => live.accounts?.pins?.get(threadId)?.id ?? live.accounts?.state?.chatPins?.[threadId],
      pinned: (_chatId, threadId) => live.accounts?.state?.chatPins?.[threadId],
      // clearing a pin leaves the relay's placement on that account: the pool places the chat afresh
      unpinned: (threadId) => void live.accounts?.pins?.delete(threadId),
    },
    claude: {
      served: (chatId) => live.chats.record(chatId)?.meta?.account?.id,
      pinned: (chatId) => {
        const account = live.chats.record(chatId)?.meta?.account;
        return account?.pinned ? account.id : null;
      },
    },
  };
  /** @param {string} chatId @param {'served' | 'pinned'} which @returns {string | null} */
  const accountOf = (chatId, which) => {
    const ref = controller.ref(chatId);
    return ACCOUNTS[ref.kind]?.[which](chatId, ref.id) ?? null;
  };
  /**
   * Where a harness bills a chat's logins in lanes: whether the chat's lane takes that login. A harness not here has none.
   * @type {Record<string, (threadId: string, id: string | null) => boolean>}
   */
  const LANE = {
    codex: (threadId, id) => live.accounts?.inChatLane?.(threadId, live.accounts.get(id)) !== false,
  };
  /** Whether a chat can really be put on that login: its harness routes by chat now, and the chat's lane takes it. */
  const pinnable = (/** @type {string} */ chatId, /** @type {{ harness: string, account: string | null }} */ step) => {
    if (live.identity?.driver?.(parseKind(step.harness)?.family)?.perChat === false) return false;
    const ref = controller.ref(chatId);
    // a login picked with a switch to another harness starts that harness's lane
    return step.harness !== ref.kind || LANE[ref.kind]?.(ref.id, step.account) !== false;
  };
  const label = (/** @type {{ harness: string, account: string | null }} */ step) => {
    const name = switchLabel(step.harness, acpQuirks);
    const all = logins(step.harness);
    const login = all.length > 1 ? all.find((/** @type {any} */ i) => i.account === step.account) : null;
    return login ? `${name} (${login.label ?? login.account})` : name;
  };
  const chain = new FallbackMoves({
    controller,
    chats: live.chats,
    rests: new HarnessRests({ file: path.join(userData, 'harness-rests.json') }),
    steps: () => (enabled() ? fallbackSteps(prefs()) : []),
    // a login the user paused from automatic switching is skipped by the order too
    paused: (key) => accountMetaFor(userData).pausedKey(key),
    // MoMo's brain moves its own chat; a machine's chats are its Host's to move
    eligible: (chatId) => !isMomoMeta(live.chats?.records?.get(chatId)?.meta) && !controller.remote?.owns?.(chatId),
    pinnedOf: (chatId) => accountOf(chatId, 'pinned'),
    loginOf: (chatId) => accountOf(chatId, 'served') ?? activeAccount(controller.ref(chatId).kind),
    poolMoves: (harness) => live.identity?.driver?.(parseKind(harness)?.family)?.poolPolicy?.autoSwitch !== false,
    activeAccount,
    pin: (chatId, harness, account) => {
      const put = switchAccount({ chats: live.chats, codex: () => live.accounts, claude: live.claudeTurns });
      const nativeId = controller.ref(chatId).id;
      if (account) return put({ chatId, harness, nativeId, account });
      const cleared = /** @type {any} */ (put.prepareAutomatic(harness, nativeId));
      if (cleared?.meta) live.chats.patchMeta(chatId, cleared.meta);
      cleared?.after?.(chatId);
      ACCOUNTS[harness]?.unpinned?.(nativeId);
    },
    fit: async (chatId, step) => {
      const allowed = autoSwitchBilling(prefs());
      const own = controller.ref(chatId).kind;
      const login = step.account ? logins(step.harness).find((/** @type {any} */ i) => i.account === step.account) : null;
      if (step.account && (!login || login.limited || !pinnable(chatId, step))) return null;
      if (login && !PLANS.has(login.billing) && allowed !== 'subscriptionThenPaid') return null;
      // another login of the chat's own harness: the harness runs, only the account changes
      if (step.harness === own) return login ? {} : null;
      if (!switchesInPlace(step.harness)) return null;
      try {
        const others = [own, ...orchestrator.o.kinds()].filter((k) => k !== step.harness);
        const pick = await chooseHarness(orchestrator, chatId, { exclude: others, billing: allowed });
        return { billing: billingWords(pick.billing) };
      } catch (error) {
        if (/** @type {any} */ (error)?.code !== 'no_harness') noteIgnored('check a step of the fallback order', error);
        return null;
      }
    },
    capacity: (harness) => {
      const cap = orchestrator.o.quota?.(harness);
      if (!cap || cap.payPerUse) return null;
      return cap.limited ? 0 : cap.fraction;
    },
    resetAt: (harness) => quotaResetOf(live.identity?.instances(parseKind(harness)?.family), harness),
    label,
    prefs,
    // a start in a folder that is gone fails as a missing binary does: it says nothing of the agent
    folderGone: async (chatId) => {
      const cwd = await projectOf?.(chatId);
      return !!cwd && !fs.existsSync(cwd);
    },
    changed: (chatId) => broadcastAll('chats:changed', { id: chatId, chat: live.chats.get(chatId) }),
  });
  /** What Settings offers as a step: each harness that takes a chat over in place, and each of its logins when it has more than one. */
  const options = () =>
    (enabled() ? orchestrator.o.kinds() : [])
      .filter((/** @type {string} */ k) => switchesInPlace(k))
      .flatMap((/** @type {string} */ harness) => {
        const all = logins(harness);
        const own = all.length > 1 ? all.map((/** @type {any} */ i) => ({ harness, account: i.account })) : [];
        return [{ harness, account: null }, ...own].map((step) => ({
          ...step,
          label: label(step),
          // the order skips a login the user paused: its row says so
          ...(accountMetaFor(userData).pausedKey(loginKey(chain.resolve(step))) ? { paused: true } : {}),
        }));
      });
  /** "Switch back"; nothing while the flag is off. */
  const switchBack = (/** @type {string} */ chatId) => enabled() && chain.switchBack(chatId);
  return { chain, options, switchBack };
}

module.exports = { fallbackFor, FLAG };
