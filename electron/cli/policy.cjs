// The `mopilot` command line's exposure policy: the only commands it runs, each mapped onto a request the phone remote already serves (electron/remote/methods) or a tool agents already call (the capability registry), with the arguments each may pass.
//
// Nothing here is a second implementation: a command names the remote method or the registry tool that does the work,
// and builds its params from an allow-list, so a caller can add no field the table doesn't name (a permission, an
// account, a card's answer). Tool commands run for one chat the caller names, as that chat's own agent would call them:
// each tool's own cards still ask the user in the app, and a chat kept from the coding side (MoMo's) is refused.

/** A refusal the command line reports with its code: `bad_args`, `not_exposed`, `no_chat`. */
class CliError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** The longest text one command may carry (the remote schema has its own, lower limits on top). */
const MAX_TEXT = 100_000;
/** A chat id as main keeps it: no control characters, not empty. */
const CONTROL = /\p{Cc}/u;

/** @typedef {Record<string, unknown>} Args */

/** A string argument; undefined when left out and not required. */
function text(/** @type {Args} */ args, /** @type {string} */ key, { required = false, max = MAX_TEXT } = {}) {
  const v = args[key];
  if (v === undefined || v === null) {
    if (required) throw new CliError('bad_args', `Missing --${key}.`);
    return undefined;
  }
  if (typeof v !== 'string' || (required && !v.trim())) throw new CliError('bad_args', `--${key} must be text.`);
  if (v.length > max) throw new CliError('bad_args', `--${key} is too long (at most ${max} characters).`);
  return v;
}

/** A switch argument; undefined when left out. */
function flag(/** @type {Args} */ args, /** @type {string} */ key) {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') throw new CliError('bad_args', `--${key} takes no value.`);
  return v;
}

/** A whole-number argument within [min, max]; undefined when left out. */
function count(/** @type {Args} */ args, /** @type {string} */ key, /** @type {number} */ min, /** @type {number} */ max) {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (!Number.isInteger(v) || /** @type {number} */ (v) < min || /** @type {number} */ (v) > max)
    throw new CliError('bad_args', `--${key} must be a whole number from ${min} to ${max}.`);
  return /** @type {number} */ (v);
}

/** The chat a command names: an id from `mopilot chat list`. */
function chatOf(/** @type {Args} */ args) {
  const id = text(args, 'chat', { required: true, max: 512 });
  if (CONTROL.test(/** @type {string} */ (id))) throw new CliError('bad_args', '--chat must be a chat id from `mopilot chat list`.');
  return /** @type {string} */ (id);
}

/** Only the keys given that are not undefined. */
const defined = (/** @type {Record<string, unknown>} */ o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/**
 * @typedef {{ via: 'remote', summary: string, keys: string[], method: string, params: (args: Args) => Record<string, unknown> }} RemoteCommand
 * @typedef {{ via: 'tool', summary: string, keys: string[], tool: (args: Args) => string, args: (args: Args) => Record<string, unknown> }} ToolCommand
 * @typedef {RemoteCommand | ToolCommand} Command
 */

/**
 * Every command the command line may run. `keys`: the arguments it takes (any other is refused); a tool command takes
 * `chat` too, the chat it runs for.
 * @type {Readonly<Record<string, Command>>}
 */
const COMMANDS = Object.freeze({
  'chat.new': {
    via: 'remote',
    summary: 'Start a chat and send its first message, as the sidebar’s New chat does',
    keys: ['harness', 'text', 'project', 'model', 'effort', 'worktree'],
    method: 'chat.start',
    params: (a) =>
      defined({
        harness: text(a, 'harness', { required: true, max: 200 }),
        text: text(a, 'text', { required: true }),
        projectId: text(a, 'project', { max: 200 }) ?? null,
        model: text(a, 'model', { max: 200 }),
        effort: text(a, 'effort', { max: 200 }),
        worktree: flag(a, 'worktree') === true ? true : undefined,
      }),
  },
  'chat.list': {
    via: 'remote',
    summary: 'List recent chats, newest first',
    keys: ['limit', 'offset', 'archived'],
    method: 'chats.recent',
    params: (a) => defined({ limit: count(a, 'limit', 1, 200), offset: count(a, 'offset', 0, 10_000), archived: flag(a, 'archived') }),
  },
  'chat.send': {
    via: 'remote',
    summary: 'Send a message to a chat (queued while it works); with --wait, answer with the reply once its turn ends',
    keys: ['chat', 'text', 'model', 'effort', 'wait'],
    method: 'chat.send',
    params: (a) =>
      defined({
        chatId: chatOf(a),
        text: text(a, 'text', { required: true }),
        model: text(a, 'model', { max: 200 }),
        effort: text(a, 'effort', { max: 200 }),
      }),
  },
  'chat.stop': {
    via: 'remote',
    summary: 'Stop a chat’s turn',
    keys: ['chat'],
    method: 'chat.stop',
    params: (a) => ({ chatId: chatOf(a) }),
  },
  'chat.archive': {
    via: 'remote',
    summary: 'Archive a chat, or bring it back with --restore',
    keys: ['chat', 'restore'],
    method: 'chats.archive',
    params: (a) => ({ chatId: chatOf(a), archived: flag(a, 'restore') !== true }),
  },
  open: {
    via: 'remote',
    summary: 'Show a chat in a MoPilot window',
    keys: ['chat'],
    method: 'chat.open',
    params: (a) => ({ chatId: chatOf(a) }),
  },
  'session.list': {
    via: 'tool',
    summary: 'List the sessions linked to a chat (the ones it started, and its parent)',
    keys: ['chat'],
    tool: () => 'list_sessions',
    args: () => ({}),
  },
  'worktree.list': {
    via: 'tool',
    summary: 'Report the worktrees MoPilot made and the disk they take',
    keys: ['chat', 'refresh'],
    tool: () => 'get_storage_usage',
    args: (a) => defined({ refresh: flag(a, 'refresh') }),
  },
  'worktree.clean': {
    via: 'tool',
    summary: 'Remove old idle worktrees, after the user approves the card in the chat',
    keys: ['chat', 'older-than-days', 'include-uncommitted'],
    tool: () => 'clean_up_worktrees',
    args: (a) => defined({ older_than_days: count(a, 'older-than-days', 0, 3650), include_uncommitted: flag(a, 'include-uncommitted') }),
  },
  'terminal.run': {
    via: 'tool',
    summary: 'Run a command in the chat’s Terminal panel, after the user approves the exact line',
    keys: ['chat', 'command', 'tab', 'cwd'],
    tool: () => 'run_in_terminal',
    args: (a) =>
      defined({
        command: text(a, 'command', { required: true, max: 8192 }),
        tab_id: text(a, 'tab', { max: 200 }),
        cwd: text(a, 'cwd', { max: 4096 }),
      }),
  },
  'terminal.read': {
    via: 'tool',
    summary: 'Read recent output of a Terminal-panel tab the chat opened',
    keys: ['chat', 'tab', 'lines', 'wait'],
    tool: () => 'read_terminal',
    args: (a) =>
      defined({
        tab_id: text(a, 'tab', { max: 200 }),
        lines: count(a, 'lines', 1, 10_000),
        wait_for_output_ms: count(a, 'wait', 0, 10_000),
      }),
  },
  'pr.monitor': {
    via: 'tool',
    summary: 'Read the chat’s PR monitor, or bind it to a PR with --url',
    keys: ['chat', 'url', 'auto-fix', 'address-comments'],
    tool: (a) => (a.url === undefined ? 'get_pr_monitor' : 'set_pr_monitor'),
    args: (a) => {
      const url = text(a, 'url', { max: 2048 });
      if (url === undefined) {
        if (a['auto-fix'] !== undefined || a['address-comments'] !== undefined)
          throw new CliError('bad_args', '--auto-fix and --address-comments need --url.');
        return {};
      }
      return defined({ url, autoFix: flag(a, 'auto-fix'), addressComments: flag(a, 'address-comments') });
    },
  },
});

/**
 * Tools and remote methods the command line never reaches, whatever the table above says: the guard a test holds the
 * table to, so a later row can't expose an approval, a permission change or a desktop control.
 */
const NEVER = Object.freeze({
  methods: ['card.answer', 'chat.switch', 'chat.account', 'accounts.autoSwitch', 'device.unpair', 'push.settings.set'],
  tools: [
    'set_session_permission_mode',
    'set_setting',
    'request_directory',
    'this_mac_control',
    'desktop_request_access',
    'desktop_request_full_control',
  ],
});

/**
 * What one command does, checked: the remote request or the tool call it stands for.
 * @param {unknown} command @param {unknown} rawArgs
 * @returns {{ via: 'remote', command: string, method: string, params: Record<string, unknown>, wait?: boolean }
 *   | { via: 'tool', command: string, chatId: string, tool: string, args: Record<string, unknown> }}
 */
function plan(command, rawArgs) {
  if (typeof command !== 'string' || !Object.hasOwn(COMMANDS, command))
    throw new CliError('not_exposed', `Unknown command: ${String(command)}. Run \`mopilot help\`.`);
  const args = /** @type {Args} */ (rawArgs ?? {});
  if (typeof args !== 'object' || Array.isArray(args)) throw new CliError('bad_args', 'Arguments must be an object.');
  const def = COMMANDS[command];
  const allowed = def.via === 'tool' ? new Set(['chat', ...def.keys]) : new Set(def.keys);
  for (const k of Object.keys(args)) if (!allowed.has(k)) throw new CliError('bad_args', `${command} takes no --${k}.`);
  if (def.via === 'remote')
    return { via: 'remote', command, method: def.method, params: def.params(args), ...(flag(args, 'wait') === true && { wait: true }) };
  const chatId = chatOf(args);
  return { via: 'tool', command, chatId, tool: def.tool(args), args: def.args(args) };
}

module.exports = { COMMANDS, NEVER, CliError, plan };
