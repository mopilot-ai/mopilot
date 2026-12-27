// What windows see of a terminal chat, and the text of its exit notification (electron/harness/terminal/chats.cjs owns the
// terminals themselves, docs/terminal-chats.md).
/**
 * @typedef {import('./store.cjs').TerminalRecord} TerminalRecord
 * @typedef {import('../../../shared/terminalAgents.d.mts').TerminalAgentStatus} TerminalAgentStatus
 * @typedef {{ key: string, chatId: string, agent: string, label: string, cwd: string, title: string | null,
 *   process: 'running' | 'exited' | 'idle', exitCode: number | null, status: TerminalAgentStatus | null,
 *   hooks: boolean, session: string | null, resumable: boolean, resumes: string | null, createdAt: number, updatedAt: number }} TerminalView
 * @typedef {{ rec: TerminalRecord, output: string, end: number, loaded: boolean, process: TerminalView['process'],
 *   exitCode: number | null, status: TerminalAgentStatus | null, message: string | null, eventsAt: number,
 *   poll: any, save: any, generation: number, outbox: string, resumable: boolean, resuming: number, runAt: number, account?: string | null, size?: { cols?: number, rows?: number }, reply?: { data: string, at: number } }} Live
 */

/** What windows see of a terminal (its output comes through attach and data). @param {Live} t @returns {TerminalView} */
const viewOf = (t) => ({
  key: t.rec.key,
  chatId: t.rec.chatId,
  agent: t.rec.launch.agent,
  label: t.rec.launch.label,
  cwd: t.rec.cwd,
  title: t.rec.title,
  process: t.process,
  exitCode: t.exitCode,
  status: t.status,
  hooks: !!t.rec.launch.hooks,
  session: t.rec.session,
  resumable: t.resumable,
  resumes: t.rec.launch.resumes,
  createdAt: t.rec.createdAt,
  updatedAt: t.rec.updatedAt,
});

/** The text of a finished-terminal notification. @param {Live} t */
const exitBody = (t) =>
  t.exitCode === 0 || t.exitCode == null ? `${t.rec.launch.label} exited` : `${t.rec.launch.label} exited with code ${t.exitCode}`;

/**
 * The folder of a terminal segment as main's terminals keep it, for code that reads a chat's folder (session/chatProject.cjs):
 * null for one not known, or before the terminals are up.
 * @param {{ terminalChats?: { cwdOf: (key: string) => string | null } } & Record<string, any>} live
 */
const terminalCwdReader = (live) => (/** @type {string} */ key) => live.terminalChats?.cwdOf(key) ?? null;

module.exports = { viewOf, exitBody, terminalCwdReader };
