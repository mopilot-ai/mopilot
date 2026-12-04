// How the ChatController stops a chat's running turn, by the family of its current segment.

/**
 * Stop, by the family of the chat's current segment. Codex interrupts in main, Claude Code interrupts and pauses the goal
 * MoPilot holds, ACP cancels the prompt (acpCancel lets go of the chat's tool calls itself).
 * @type {Record<import('../../shared/harnessKind.mjs').HarnessFamily, (c: InstanceType<typeof import('./controller.cjs').ChatController>, chatId: string, ref: { key: string }) => Promise<boolean | 'pending'>>}
 */
const STOP = {
  codex: async (c, chatId) => {
    // a turn still starting has no Codex turn to interrupt: its turn/start is not sent (stopGuard)
    c.noteStop(chatId);
    c.interrupting(chatId);
    return c.codex.stopTurn(chatId);
  },
  claude: async (c, chatId) => {
    c.interrupting(chatId);
    await c.claudeTurns.stop(chatId);
    return true;
  },
  acp: async (c, chatId, ref) => {
    await c.acpTurns?.stop?.(chatId);
    await c.acpCancel(ref.key);
    return true;
  },
  // a terminal chat runs no MoPilot turn: its agent stops from its own terminal (or the chat's Stop, which ends the process)
  terminal: async () => false,
};

module.exports = { STOP };
