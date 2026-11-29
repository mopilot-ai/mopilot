// The ChatController's turn adapter for a terminal chat (docs/terminal-chats.md): an agent's own CLI takes what the user
// types into its terminal, so MoPilot starts, steers and delivers nothing there, and says so instead of claiming it did.

/** What a message sent to a terminal chat (a queued message, a peer's, a scheduled one) ends as. */
const TERMINAL_SEND = 'This chat runs its agent in a terminal. Type there; MoPilot can’t send messages into it.';

const refuse = async () => ({ started: false, error: TERMINAL_SEND });

const TERMINAL_TURNS = Object.freeze({
  startTurn: refuse,
  startGoal: refuse,
  steer: refuse,
  /** nothing runs as a MoPilot turn, so a stop has no tool calls to let go of */
  cancelsToolCalls: true,
  audioInput: false,
  /** no native turn runs, by key: what the compaction queue and the controller look turns up in */
  running: new Set(),
  turnOf: new Map(),
  /** none, and why (shared/peerReasons.mjs terminal_chat) */
  peerCapabilities: () => ({ messaging: false, read: false, steer: false, reason: 'terminal_chat' }),
});

module.exports = { TERMINAL_TURNS, TERMINAL_SEND };
