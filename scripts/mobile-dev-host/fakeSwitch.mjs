// The dev host's agent switch and its pace: a chat moved to another agent waits for its next message as the Mac holds it (the target named by the menus, `pendingSwitch` and `switching` published to followers as electron/session/controllerSwitch.cjs does, a note row when it settles), an optional ACP agent to move to, and `latency` standing in for the relay on the calls that change or read a chat's controls.
import { HARNESSES, HARNESS_STATES } from './fakeData.mjs';

/** The calls a phone's model sheet makes (writes and the reads after them) that `latency` slows. */
const SLOWED = ['options', 'choose', 'permit', 'switchHarness', 'harnesses', 'setChatAccount'];

/** The ACP agent a dev host may add (`acp`): it lives only in this process, so nothing is installed and nothing is left behind. */
export const FAKE_ACP = { id: 'acp:fake', label: 'Fake ACP' };

/** Its menus are its own, so a phone can be seen taking them: one model without effort levels, no permission rows, no logins. */
const ACP_MENUS = {
  models: [{ id: 'fake-acp-model', label: 'Fake ACP model', efforts: [], defaultEffort: null }],
  model: 'fake-acp-model',
  effort: null,
  permission: { value: null, rows: [] },
  accounts: [],
  account: undefined,
  perChat: false,
};

/**
 * What the dev host's environment says of a chat's controls: MOPILOT_DEV_HOST_LATENCY_MS (each call of them, standing in for a relay
 * round trip when timing the phone), _REFUSE_SWITCH (every switch is refused with it), _ACP=1 (also offer the ACP agent) and
 * _SETTLE_MS (how long a held move takes once its message arrives).
 * @param {Record<string, string | undefined>} env
 */
export const switchEnv = (env) => ({
  latency: Number(env.MOPILOT_DEV_HOST_LATENCY_MS) || 0,
  refuseSwitch: env.MOPILOT_DEV_HOST_REFUSE_SWITCH ?? '',
  acp: env.MOPILOT_DEV_HOST_ACP === '1',
  settleMs: Number(env.MOPILOT_DEV_HOST_SETTLE_MS) || 0,
});

/**
 * @param {object} o
 * @param {Map<string, any>} o.chats
 * @param {(line: string) => void} o.log
 * @param {(ms: number) => Promise<void>} o.sleep
 * @param {(chatId: string, patch: object) => void} [o.patch] the session store's patch, which followers see
 * @param {number} [o.latency] milliseconds each slowed call takes (0: answers at once)
 * @param {number} [o.settleMs] milliseconds a move takes once its message arrives (0: at once)
 * @param {string} [o.refuse] when set, every agent switch is refused with this message (to see a refusal on a phone)
 * @param {boolean} [o.acp] also offer the ACP agent
 */
export function createFakeSwitch({ chats, log, sleep, patch = () => undefined, latency = 0, settleMs = 0, refuse = '', acp = false }) {
  /** @type {Map<string, string>} the agent a chat moves to with its next message */
  const waiting = new Map();
  const agents = acp ? [...HARNESSES, FAKE_ACP] : HARNESSES;
  const states = acp
    ? [...HARNESS_STATES, { ...FAKE_ACP, kind: 'acp', state: 'ready', reason: null, canSwitch: true, switchReason: null }]
    : HARNESS_STATES;
  const labelOf = (/** @type {string} */ id) => agents.find((h) => h.id === id)?.label ?? id;
  /** The agent the chat's menus name: the one it moves to while a move waits, else the one it runs on. */
  const shownFor = (/** @type {string} */ chatId) => waiting.get(chatId) ?? chats.get(chatId)?.harness;
  return {
    /** The app's two agent lists. */
    listing: { harnesses: async () => agents, harnessStates: async () => states },
    /**
     * `menus` as the app's `options` answers them for a chat or a new chat's agent: named for that agent (`harnessId`, `harness`:
     * the phone's agent switch and a machine's reason a chat cannot move there read it), with a waiting move said as the Mac's menus
     * do, and the ACP agent's own menus.
     * @param {{ chatId?: string, harness?: string }} target @param {object} menus
     */
    named(target, menus) {
      const chatId = target.chatId ?? '';
      const id = shownFor(chatId) ?? target.harness;
      if (!id) return menus;
      const own = acp && id === FAKE_ACP.id ? ACP_MENUS : {};
      return { ...menus, ...own, harnessId: id, harness: labelOf(id), switching: waiting.has(chatId) };
    },
    shownFor,
    held: (/** @type {string} */ chatId) => waiting.has(chatId),
    /** The app's agent switch: its own agent again calls a waiting move off; a chat the app does not know is refused. */
    async switchHarness(/** @type {{ chatId: string, harness: string }} */ p) {
      const chat = chats.get(p.chatId);
      if (!chat) throw new Error("That chat isn't in MoPilot.");
      if (refuse) throw new Error(refuse);
      if (p.harness === chat.harness) waiting.delete(p.chatId);
      else waiting.set(p.chatId, p.harness);
      patch(p.chatId, { pendingSwitch: waiting.has(p.chatId) ? { harness: p.harness } : null });
      log(`app: switch ${p.chatId} to ${p.harness}`);
    },
    /**
     * The chat's next message: a waiting move leaves (followers see it as `switching`, and the menus still name the agent being
     * left), takes `settleMs`, then the chat runs on the new agent and says so in a note row.
     */
    async settle(/** @type {string} */ chatId, /** @type {(chat: any, role: string, text: string) => void} */ row) {
      const to = waiting.get(chatId);
      if (!to) return;
      waiting.delete(chatId);
      patch(chatId, { pendingSwitch: null, switching: { harness: to } });
      if (settleMs) await sleep(settleMs);
      const chat = chats.get(chatId);
      chat.harness = to;
      row(chat, 'note', `Moved to ${labelOf(to)}`);
      patch(chatId, { switching: null });
      log(`app: ${chatId} moved to ${to}`);
    },
    /** `ops` with each slowed call taking `latency` first. */
    slow(/** @type {Record<string, any>} */ ops) {
      if (!latency) return ops;
      const slowed = { ...ops };
      for (const name of SLOWED) {
        const call = ops[name];
        if (typeof call === 'function') slowed[name] = async (/** @type {any[]} */ ...args) => (await sleep(latency), call(...args));
      }
      return slowed;
    },
  };
}
