// The permission rows of ACP chats on a Host: the agent's own mode for a row (its quirks' `permissionModes`), set when a client asks (`chat.permit`), and the row a chat was started with (`chat.start`), kept until its first turn so the first prompt can set it.

/**
 * The agent's own mode id for a permission row, or null when its quirks map none onto it (`plan`, or an agent whose mode ids are the row names).
 * @param {{ quirksOf?: (id: string) => { permissionModes?: Record<string, string> } | null | undefined }} acpHost @param {unknown} kind the chat's harness kind (`acp:opencode`) @param {string} row
 */
export function nativeModeOf(acpHost, kind, row) {
  const basic = /^acp:([^:]+)/.exec(String(kind))?.[1];
  const rows = (basic && acpHost.quirksOf?.(basic)?.permissionModes) || {};
  return Object.keys(rows).find((id) => rows[id] === row) ?? null;
}

/**
 * Sets an ACP chat's mode for a permission row: the agent's own mode id for it, else the value as it is. The policy has already held the row to the machine's ceiling. When the agent has a mode for the row, the chat's lane says the row it is in now, as a Claude Code or Codex chat's does.
 * @param {{ setMode: (chatId: string, mode: string) => Promise<unknown>, quirksOf?: (id: string) => any }} acpHost @param {unknown} kind @param {string} chatId @param {string} row @param {(event: object) => void} emit
 */
export async function setAcpRow(acpHost, kind, chatId, row, emit) {
  const native = nativeModeOf(acpHost, kind, row);
  await acpHost.setMode(chatId, native ?? row);
  if (native) emit({ kind: 'state', chatId, patch: { permission: row } });
}

/**
 * The rows ACP chats were started with: an agent has no session to set a mode on before its first prompt, so the prompt carries the row (electron/harness/acp/linkedSettings.cjs applyStartPermission).
 * @param {(event: object) => void} emit
 */
export function createStartModes(emit) {
  /** @type {Map<string, string>} */
  const rows = new Map();
  return {
    /** The row a chat's first prompt sets, or null. @param {string} chatId */
    of: (chatId) => rows.get(chatId) ?? null,
    /** @param {string} chatId @param {string | null} row none: forget it */
    set(chatId, row) {
      if (row) rows.set(chatId, row);
      else rows.delete(chatId);
    },
    /** An event of the ACP turns: once the chat's first turn has started in its row, the row is spent and the chat's lane says it, as after a `chat.permit`. @param {any} event */
    started(event) {
      const row = event?.kind === 'turnStarted' ? rows.get(event.chatId) : undefined;
      if (!row) return;
      rows.delete(event.chatId);
      emit({ kind: 'state', chatId: event.chatId, patch: { permission: row } });
    },
  };
}
