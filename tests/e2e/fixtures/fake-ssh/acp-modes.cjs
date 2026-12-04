// FAKE_HOST_ACP_MODES: the resident fake Host's ACP agent whose modes are the values of its `mode` setting, as opencode's are (host-chats.cjs).
const MODES = ['build', 'plan', 'mopilot-ask', 'mopilot-full'];
const ANCHOR_OF = { plan: 'read-only', 'mopilot-ask': 'default', 'mopilot-full': 'full-access' };
const MODE_OF = { 'read-only': 'plan', default: 'mopilot-ask', 'full-access': 'mopilot-full' };

/** @param {(chatId: string, patch: object) => void} state tells the chat's state lane */
function fakeAcpModes(state) {
  const on = (id) => !!process.env.FAKE_HOST_ACP_MODES && id.startsWith('acp:');
  const lane = (id, current) => {
    const options = MODES.map((value) => ({ value, name: value }));
    state(id, { acp: { configOptions: [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: current, options }] } });
  };
  return {
    /** Whose message a turn start says it is: as a real Host, the Mac's own key, by which the Mac knows the row it already drew. */
    ids(chatId, key, turnId) {
      return on(chatId) ? { id: `u-${key}`, clientId: key, messageKey: key } : { id: `u-${turnId}`, clientId: turnId };
    },
    /** A chat's first turn: the lane says the agent's modes and the permission it starts under. */
    start(id, held, permission = 'default') {
      if (!on(id) || held.acp) return;
      lane(id, MODE_OF[permission]);
      state(id, { permission });
    },
    permit(id, value) {
      if (on(id)) lane(id, MODE_OF[value]);
    },
    set(p) {
      if (p.configId !== 'mode' || !MODES.includes(p.value))
        return { error: { code: 'mode_unavailable', message: 'This agent does not offer that.' } };
      lane(p.chatId, p.value);
      // as a Host does: a mode the permission menu has no row for leaves the lane with none
      state(p.chatId, { permission: ANCHOR_OF[p.value] ?? null });
      return { result: { replayed: false, result: { configId: p.configId, value: p.value } } };
    },
  };
}

module.exports = { fakeAcpModes };
