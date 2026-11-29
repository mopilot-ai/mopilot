// Why a peer message can't be delivered to a chat's harness now, by family (the peer gate's availability check), or
// null when it can: a first-tier chat's login, a basic harness's admission, and a terminal chat never.
const { parseKind } = require('../../shared/harnessKind.mjs');

/**
 * @param {{ live: any, claudeTurns: () => any, admission: () => any }} o admission: the basic harnesses' admission, once open
 * @returns {Record<import('../../shared/harnessKind.mjs').HarnessFamily, (ref: { kind: string, id: string }, record: any) => string | null | Promise<string | null>>}
 */
function createPeerAvailability({ live, claudeTurns, admission }) {
  /**
   * The login a first-tier chat runs on, to check before a peer message is delivered to it; a basic harness's is its
   * admission (signed in, or not usable).
   */
  const firstTierLogin = (own) => (ref, record) => {
    const instances = live.identity?.instances(ref.kind) ?? [];
    const pinned = own(ref, record);
    const selected = pinned ? instances.find((i) => i.account === pinned) : instances.find((i) => i.active);
    return !selected || selected.status !== 'ok' ? 'login_required' : null;
  };
  return {
    codex: firstTierLogin((ref) => live.accounts.pins.get(ref.id)?.id),
    claude: firstTierLogin((_ref, record) => claudeTurns().pickedLogin(record.id)),
    // checked again when it reads signed out (it may have been signed in elsewhere since), and waited for while checked
    acp: async (ref) => {
      const state = await admission()?.current(String(parseKind(ref.kind)?.basic), { again: true });
      if (state?.state === 'admitted') return null;
      return state?.state === 'signin' ? 'login_required' : 'harness_unavailable';
    },
    // MoPilot can't type into an agent's own terminal on its behalf (docs/terminal-chats.md): blocked, and said why
    terminal: () => 'terminal_chat',
  };
}

module.exports = { createPeerAvailability };
