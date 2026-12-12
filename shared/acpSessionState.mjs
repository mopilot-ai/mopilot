// Pure ACP session-state reduction shared by its native host and the stable-chat controller.
/**
 * The state a session event (its harness opened, loaded or switched to the session) gives the chat. `key` names that
 * session: a switch commits the target's segment before the target reports, so the window takes the state as the
 * segment's only when it is that session's (src/session/acpControls.ts). A switched or fresh session starts its
 * commands and usage anew; a reopened one keeps what the chat held until it reports its own.
 */
export function acpSessionState(e, prev) {
  const fresh = e.switched || e.fresh;
  return {
    modes: e.modes ?? null,
    configOptions: e.configOptions ?? null,
    commands: fresh ? (e.commands ?? null) : (e.commands ?? prev?.commands ?? null),
    usage: fresh ? (e.usage ?? null) : (e.usage ?? prev?.usage ?? null),
    anchors: e.anchors ?? {},
    ...(e.plan ? { plan: e.plan } : {}),
    key: e.key,
    ...(typeof e.caps?.audio === 'boolean' ? { audio: e.caps.audio } : {}),
    // the session rewinds to an earlier message itself (opencode on its own server), and whether files come back with it
    ...(e.rewind ? { rewind: e.rewind } : {}),
  };
}

export function acpStateUpdate(prev, u) {
  const cur = prev ?? { modes: null, configOptions: null, commands: null, usage: null };
  switch (u?.sessionUpdate) {
    case 'available_commands_update':
      return { ...cur, commands: Array.isArray(u.availableCommands) ? u.availableCommands : [] };
    case 'current_mode_update':
      return cur.modes
        ? { ...cur, modes: { ...cur.modes, currentModeId: u.currentModeId } }
        : { ...cur, modes: { currentModeId: u.currentModeId, availableModes: [] } };
    case 'config_option_update':
      return Array.isArray(u.configOptions) ? { ...cur, configOptions: u.configOptions } : null;
    case 'usage_update':
      return { ...cur, usage: { used: u.used ?? null, size: u.size ?? null } };
    default:
      return null;
  }
}
