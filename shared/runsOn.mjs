// The line an approval card shows under its command: which computer and which folder the action runs in, as both the Mac and the phone word it. A person approves by it, so it is left out rather than guessed.
const HOME = /^(?:\/Users\/(?!Shared(?:\/|$))[^/]+|\/home\/[^/]+|\/root(?=\/|$)|[A-Za-z]:[\\/]Users[\\/](?!Public(?:[\\/]|$))[^\\/]+)/i;
const ABSOLUTE = /^(?:[\\/]|[A-Za-z]:[\\/]|~)/;
// control, format (right-to-left overrides, zero-width marks) and line characters: none may reorder, hide or break the line
export const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;
/** The requests that act in a folder, by the method main or a window holds them under. MoPilot's own cards (`sage/*`) name their own target, and may act on another computer than the chat's. */
const IN_FOLDER = new Set([
  'item/commandExecution/requestApproval',
  'execCommandApproval',
  'item/fileChange/requestApproval',
  'applyPatchApproval',
  'item/permissions/requestApproval',
  'claude/permission',
  'claude/toolApproval',
  'acp/permission',
]);
/** Claude Code's asks that run nothing in a folder, beside every MCP tool (its server may act anywhere). */
const NOT_IN_FOLDER = new Set(['AskUserQuestion', 'ExitPlanMode']);
/** Claude Code's shell tools (PowerShell on Windows). */
const SHELLS = new Set(['Bash', 'PowerShell']);

const clean = (/** @type {unknown} */ value) => (typeof value === 'string' ? value.replace(HIDDEN, ' ').trim() : '');

/** Whether a pending request acts in a folder of the chat's computer. @param {unknown} method @param {any} params */
export function runsInFolder(method, params) {
  if (typeof method !== 'string' || !IN_FOLDER.has(method)) return false;
  const tool = params?.toolName;
  return !(method.startsWith('claude/') && typeof tool === 'string' && (tool.startsWith('mcp__') || NOT_IN_FOLDER.has(tool)));
}

/**
 * The folder a request names for itself: Codex's `cwd`, what an ACP agent kept in its tool call's input, or else what a request
 * to reach outside the chat's folder asks for (Codex's `grantRoot`; Claude Code's `blockedPath`, which may be a file, but not
 * a shell command's: that still runs in the chat's folder).
 * @param {any} params
 */
export function requestFolder(params) {
  const input = params?.toolCall?.rawInput;
  const named = [params?.cwd, input?.cwd, input?.workdir, input?.workingDirectory, input?.working_directory];
  const blocked = SHELLS.has(params?.toolName) ? undefined : params?.blockedPath;
  return [...named, params?.grantRoot, blocked].map(clean).find(Boolean) ?? '';
}

/** `folder` with `home` written "~"; any other folder, another user's home included, keeps its whole path. @param {string} folder @param {string} home */
export function shortFolder(folder, home) {
  const under = !!home && (folder === home || folder.startsWith(`${home}/`) || folder.startsWith(`${home}\\`));
  return under ? `~${folder.slice(home.length)}` : folder;
}

/** What a path starts from: home written "~", a drive, a network share or the root. */
const ROOT = /^(?:~(?=[\\/]|$)|[A-Za-z]:(?=[\\/]|$)|\\\\|\/)/;

/**
 * A folder with its "." and ".." steps taken, as written (links are not followed), so the line names where the path ends and not
 * a walk to it. Steps above "~" or above the start of a relative path stay, since where they lead is not known here.
 * @param {string} folder
 */
export function plainFolder(folder) {
  if (!folder) return '';
  const root = ROOT.exec(folder)?.[0] ?? '';
  const windows = /^(?:[A-Za-z]:|\\\\)/.test(folder) || (!folder.includes('/') && folder.includes('\\'));
  const separator = windows ? '\\' : '/';
  const fixed = root !== '' && root !== '~';
  const steps = [];
  for (const step of folder.slice(root.length).split(windows ? /[\\/]+/ : /\/+/)) {
    if (!step || step === '.') continue;
    if (step !== '..') steps.push(step);
    else if (steps.length && steps.at(-1) !== '..') steps.pop();
    else if (!fixed) steps.push(step);
  }
  const rest = steps.join(separator);
  if (!root) return rest || '.';
  if (root === '/' || root === '\\\\') return `${root}${rest}`;
  if (rest) return `${root}${separator}${rest}`;
  // a drive alone means its current folder, so its root keeps the separator
  return root === '~' ? root : `${root}${separator}`;
}

/**
 * "<computer> · <folder>", with either alone when the other is not known, '' when neither is. The folder is the one the request
 * names (a relative one is under the chat's), else the chat's, with its "." and ".." steps taken; "~" stands only for the home
 * the chat's own folder is in, which is how a machine's home is known from here.
 * @param {{ computer?: unknown, folder?: unknown, params?: unknown }} at
 */
export function runsOnLine({ computer, folder, params }) {
  const chat = plainFolder(clean(folder));
  const own = requestFolder(params);
  const target = !own ? chat : ABSOLUTE.test(own) || !chat ? own : `${chat.replace(/[\\/]+$/, '')}/${own}`;
  return [clean(computer), shortFolder(plainFolder(target), HOME.exec(chat)?.[0] ?? '')].filter(Boolean).join(' · ');
}
