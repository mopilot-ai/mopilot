// Which native sessions are temporary (kept off disk), by the family of a chat's segment: what a window's first look at a
// chat with no file decides, keeping a temporary one's routing record in memory only (electron/app/ipc/sessions.cjs).
const { byFamily } = require('../session/contract/route.cjs');

/**
 * @param {{ codex?: any, claudeTurns?: any }} live main's late-bound services: the adapters, read when asked (main makes them later)
 * @returns {(ref: { kind: string, id: string, key: string }) => boolean}
 */
function createTemporarySegment(live) {
  /**
   * Each family's temporary native sessions: a basic harness never runs one (a temporary chat picked there runs on
   * Claude Code), and a terminal chat keeps its scrollback.
   * @type {Record<import('../../shared/harnessKind.mjs').HarnessFamily, (ref: { id: string, key: string }) => boolean>}
   */
  const TEMPORARY = {
    codex: (ref) => !!live.codex.meta.get(ref.id)?.ephemeral,
    claude: (ref) => !!live.claudeTurns.sessions.get(ref.key)?.ephemeral,
    acp: () => false,
    terminal: () => false,
  };
  return (ref) => byFamily(TEMPORARY, ref.kind)(ref);
}

module.exports = { createTemporarySegment };
