// Terminal-mode agents (docs/terminal-chats.md): the presets MoPilot ships, the user's own commands, the spelling of a
// terminal chat's kind and key, what each launch runs, and what an agent's hook event says about its status.

import { sshTarget } from './host/sshDestination.mjs';

/** A terminal chat's kind is `terminal:<agent>`; its segment key (and the chat id of one started in terminal mode) adds the session: `terminal:<agent>:<uuid>`. */
export const TERMINAL_PREFIX = 'terminal:';

/**
 * The agents MoPilot offers in terminal mode with no setup: each runs its own CLI as-is. `hooks` names the hook
 * events it can report (Claude Code's hooks, Codex's notify program); `resume` is how its CLI reopens one of its own
 * sessions, for an agent MoPilot also runs as a structured chat.
 * @type {readonly import('./terminalAgents.d.mts').TerminalPreset[]}
 */
export const TERMINAL_PRESETS = Object.freeze([
  { id: 'claude', label: 'Claude Code', bin: 'claude', args: [], hooks: 'claude', resume: ['--resume'] },
  { id: 'codex', label: 'Codex', bin: 'codex', args: [], hooks: 'codex', resume: ['resume'] },
  { id: 'gemini', label: 'Gemini CLI', bin: 'gemini', args: [], hooks: null, resume: null },
  { id: 'aider', label: 'Aider', bin: 'aider', args: [], hooks: null, resume: null },
  { id: 'amp', label: 'Amp', bin: 'amp', args: [], hooks: null, resume: null },
  { id: 'opencode', label: 'OpenCode', bin: 'opencode', args: [], hooks: null, resume: null },
  { id: 'goose', label: 'Goose', bin: 'goose', args: ['session'], hooks: null, resume: null },
  { id: 'cursor-agent', label: 'Cursor Agent', bin: 'cursor-agent', args: [], hooks: null, resume: null },
  { id: 'copilot', label: 'GitHub Copilot CLI', bin: 'copilot', args: [], hooks: null, resume: null },
  { id: 'qwen', label: 'Qwen Code', bin: 'qwen', args: [], hooks: null, resume: null },
  { id: 'crush', label: 'Crush', bin: 'crush', args: [], hooks: null, resume: null },
  { id: 'droid', label: 'Droid', bin: 'droid', args: [], hooks: null, resume: null },
]);

/** The hook kinds a preset can report through (hookStatus reads each). */
const HOOK_KINDS = new Set(TERMINAL_PRESETS.map((p) => p.hooks).filter(Boolean));

/** A user command's agent id: `u-` and letters, digits or dashes, so a kind never holds a second colon. */
const USER_ID = /^u-[a-z0-9-]{1,40}$/;
const PRESET_ID = /^[a-z0-9-]{1,40}$/;

/** The preset an agent id names, or null. @param {unknown} id */
export const terminalPreset = (id) => TERMINAL_PRESETS.find((p) => p.id === id) ?? null;

/** @param {string} agent */
export const terminalKind = (agent) => `${TERMINAL_PREFIX}${agent}`;

/** Whether a kind or key is a terminal one. @param {unknown} kindOrKey */
export const isTerminal = (kindOrKey) => typeof kindOrKey === 'string' && kindOrKey.startsWith(TERMINAL_PREFIX);

/**
 * The agent and session a terminal segment key names (`terminal:<agent>:<uuid>`), or null for any other key.
 * @param {unknown} key
 * @returns {{ agent: string, id: string } | null}
 */
export function parseTerminalKey(key) {
  const m = /^terminal:([a-z0-9-]{1,40}):([^:]+)$/.exec(String(key ?? ''));
  return m ? { agent: m[1], id: m[2] } : null;
}

/** Whether `id` can be an agent id: a preset's spelling or a user command's. @param {unknown} id */
export const validAgentId = (id) => typeof id === 'string' && (USER_ID.test(id) || (PRESET_ID.test(id) && !!terminalPreset(id)));

/**
 * The user's own commands from prefs (`terminalAgents`), with anything malformed left out: a row without an id of its
 * own spelling, a label or a command is no agent.
 * @param {unknown} rows
 * @returns {import('./terminalAgents.d.mts').TerminalUserAgent[]}
 */
export function userAgents(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  const seen = new Set();
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const id = r.id;
    const label = typeof r.label === 'string' ? r.label.trim() : '';
    const command = typeof r.command === 'string' ? r.command.trim() : '';
    if (typeof id !== 'string' || !USER_ID.test(id) || seen.has(id) || !label || !command) continue;
    seen.add(id);
    out.push({ id, label, command });
  }
  return out;
}

/** A new user command's id, from 8 random hex digits the caller supplies (crypto differs between main and windows). @param {string} hex */
export const newUserAgentId = (hex) =>
  `u-${
    String(hex)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 12) || '0'
  }`;

/**
 * What a launch of `agent` runs: a preset's binary and arguments (then its resume arguments when it reopens one of its
 * sessions), or a user command's text, which runs through the login shell as typed. Null for an agent that is not
 * known (a user command since removed: the chat keeps the launch it was made with, see launchOf).
 * @param {string} agent
 * @param {import('./terminalAgents.d.mts').TerminalUserAgent[]} users
 * @param {string | null} [resumeId] one of the agent's own sessions to reopen (only a preset with `resume`)
 * @returns {import('./terminalAgents.d.mts').TerminalLaunch | null}
 */
export function launchFor(agent, users, resumeId = null) {
  const preset = terminalPreset(agent);
  if (preset) {
    const resume = resumeId && preset.resume ? [...preset.resume, resumeId] : [];
    return {
      agent,
      label: preset.label,
      argv: [preset.bin, ...preset.args, ...resume],
      command: null,
      hooks: preset.hooks,
      resumes: resume.length ? resumeId : null,
    };
  }
  const user = users.find((u) => u.id === agent);
  return user ? { agent, label: user.label, argv: null, command: user.command, hooks: null, resumes: null } : null;
}

/** One word for a POSIX shell: single quotes, a quote itself closed and escaped. @param {string} s */
const quoted = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * A launch whose agent runs on a machine reached over ssh, in a folder there: this computer's terminal runs `ssh -t`, and the
 * machine's login shell runs the agent (a preset's binary and arguments, or the user's command as typed), so it gets that
 * machine's PATH. Hooks do not reach a machine and the agent keeps its sessions there, so the launch has neither.
 * @param {import('./terminalAgents.d.mts').TerminalLaunch} launch what the agent runs here (launchFor)
 * @param {{ name: string, target: string, folder: string }} machine its name, its ssh destination (`user@host`, `host:2222`, an ssh config name) and the folder there ('' for the login folder)
 * @returns {import('./terminalAgents.d.mts').TerminalLaunch}
 */
export function machineLaunch(launch, machine) {
  const agent = launch.command ?? /** @type {string[]} */ (launch.argv).map(quoted).join(' ');
  const there = `${machine.folder ? `cd ${quoted(machine.folder)} && ` : ''}exec "$SHELL" -lc ${quoted(agent)}`;
  const { target, args } = sshTarget(machine.target);
  return {
    agent: launch.agent,
    label: `${launch.label} · ${machine.name}`,
    argv: null,
    command: ['ssh', '-t', ...args, target, there].map(quoted).join(' '),
    hooks: null,
    resumes: null,
  };
}

/**
 * A launch read back from a chat's terminal record, or null when it is not one: an argv of strings or a command, never
 * both, and hooks only as a preset names them.
 * @param {unknown} raw
 * @returns {import('./terminalAgents.d.mts').TerminalLaunch | null}
 */
export function launchOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const r = /** @type {Record<string, unknown>} */ (raw);
  const argv =
    Array.isArray(r.argv) && r.argv.length && r.argv.every((a) => typeof a === 'string') ? /** @type {string[]} */ (r.argv) : null;
  const command = typeof r.command === 'string' && r.command.trim() ? r.command : null;
  if (typeof r.agent !== 'string' || !validAgentId(r.agent) || !!argv === !!command) return null;
  const hooks = HOOK_KINDS.has(/** @type {any} */ (r.hooks))
    ? /** @type {import('./terminalAgents.d.mts').TerminalHooks} */ (r.hooks)
    : null;
  return {
    agent: r.agent,
    label: typeof r.label === 'string' && r.label ? r.label : r.agent,
    argv,
    command,
    hooks: argv ? hooks : null,
    resumes: typeof r.resumes === 'string' && r.resumes ? r.resumes : null,
  };
}

/**
 * An agent's own session id as a hook names it, or null: letters, digits, dot, dash or underscore, never starting with a
 * dash. Anything that can write the events file could name one, and it becomes a resume argument (`--resume <id>`).
 * @param {unknown} v
 */
export const sessionIdOf = (v) => (typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v) ? v : null);

/**
 * What one hook event says, or null for an event that says nothing MoPilot shows:
 * - Claude Code (its hook's stdin JSON, `hook_event_name`): a prompt or a tool that ran is working, a notification is
 *   waiting on the user, Stop is done; SessionStart only names the session.
 * - Codex (its notify program's JSON argument): `agent-turn-complete` is done, naming the thread.
 * `session` is the agent's own session id, which its CLI resumes by, when the event names one.
 * @param {unknown} event
 * @returns {{ status: import('./terminalAgents.d.mts').TerminalAgentStatus | null, session: string | null, message: string | null } | null}
 */
export function hookStatus(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  const e = /** @type {Record<string, unknown>} */ (event);
  const text = (/** @type {unknown} */ v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  if (typeof e.hook_event_name === 'string') {
    const session = sessionIdOf(e.session_id);
    switch (e.hook_event_name) {
      case 'UserPromptSubmit':
      case 'PostToolUse':
        return { status: 'working', session, message: null };
      case 'Notification':
        // the reminder Claude Code sends a minute after a finished turn is no request: the turn stays done
        return e.notification_type === 'idle_prompt'
          ? { status: null, session, message: null }
          : { status: 'waiting', session, message: text(e.message) };
      case 'Stop':
        return { status: 'done', session, message: null };
      case 'SessionStart':
        return { status: null, session, message: null };
      default:
        return null;
    }
  }
  if (e.type === 'agent-turn-complete')
    return { status: 'done', session: sessionIdOf(e['thread-id']), message: text(e['last-assistant-message']) };
  return null;
}
