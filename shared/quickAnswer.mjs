// Which waiting approvals the menu bar may answer without opening the chat: a command Lock Screen triage's rules allow (lockScreenHold.mjs) that the row also shows whole. Everything else (payments, deletes, publishing, edits, test runs, browser and computer actions, questions) is held for the chat.
import { approvalRequest } from './approvalRequest.mjs';
import { lockFacts } from './lockScreenHold.mjs';

/** A command longer than this cannot be read whole in a menu. */
export const QUICK_COMMAND_MAX = 80;

// printable ASCII on one line: a line break, a control character or a look-alike space would not read as what runs
const READS_WHOLE = /^[\x20-\x7e]+$/;

/** The command inside `bash -lc '…'`, as Codex asks to run it. @param {unknown} command */
export function commandText(command) {
  if (Array.isArray(command)) {
    if (!command.every((w) => typeof w === 'string')) return '';
    const [shell, flag, script] = command;
    if (command.length === 3 && /^(?:\/bin\/|\/usr\/bin\/)?(?:ba|z)?sh$/.test(shell) && /^-l?c$/.test(flag)) return script;
    return command.join(' ');
  }
  if (typeof command !== 'string') return '';
  const wrapped = /^(?:\/bin\/|\/usr\/bin\/)?(?:ba|z)?sh -l?c (['"])([^'"]*)\1$/.exec(command);
  return wrapped ? wrapped[2] : command;
}

/** The input keys that say only what runs: any other (a sandbox override, a folder, an environment) changes what Allow grants. */
const PLAIN_INPUT = ['command', 'description', 'timeout'];
const plainInput = (/** @type {unknown} */ input) =>
  typeof input === 'object' && input !== null && Object.keys(input).every((key) => PLAIN_INPUT.includes(key));

/**
 * The command a card asks to run, the card key that allows it once and the folder to show beside it; null for every other
 * kind of request, and for one that asks for more than running that command.
 * @param {{ method: string, params?: any }} approval as main holds it
 */
function commandOf(approval) {
  const raw = /** @type {any} */ (approval.params ?? {});
  const req = approvalRequest(approval, null, null);
  const p = /** @type {any} */ (req.params);
  if (req.method === 'item/commandExecution/requestApproval' || req.method === 'execCommandApproval') {
    if (approval.method === 'claude/permission') {
      // a safety check, a path outside the project or an option beyond the command is read in the chat
      if (raw.decisionReason || raw.blockedPath || !plainInput(raw.input)) return null;
    } else if (p.reason || p.networkApprovalContext || p.additionalPermissions || p.grantRoot) {
      // Codex says why when it asks to leave the sandbox or reach further
      return null;
    }
    const folder = approval.method !== 'claude/permission' && typeof p.cwd === 'string' ? p.cwd : '';
    return { command: commandText(p.command), allow: 'once', folder };
  }
  if (req.method === 'acp/permission') {
    const call = p.toolCall;
    // the agent's own warning, a place it names beside the command, or no allow-once of its own (the first allow may be
    // a standing grant): the chat
    if (p.warning || call?.kind !== 'execute' || call.locations?.length || !plainInput(call.rawInput)) return null;
    const first = (Array.isArray(p.options) ? p.options : []).find((/** @type {any} */ o) => o?.kind === 'allow_once');
    return first ? { command: commandText(call.rawInput.command), allow: 'o0', folder: '' } : null;
  }
  return null;
}

/**
 * The inline answer a waiting approval offers, or null when it is held for the chat.
 * @param {{ method: string, params?: unknown }} approval as main holds it
 * @param {any} card the card the app, the panel and a phone draw for it (chromePanelCards.cjs cardOf)
 * @param {import('./lockScreenHold.mjs').Folder} [folder] the chat's folder; without it no command that names a path or a folder is offered
 * @returns {{ command: string, folder: string, allow: string, deny: string } | null}
 */
export function quickAnswerOf(approval, card, folder) {
  if (!card || card.kind) return null;
  const found = commandOf(approval);
  const command = found?.command.trim() ?? '';
  if (!found || command.length > QUICK_COMMAND_MAX || !READS_WHOLE.test(command)) return null;
  const facts = lockFacts(approval, card, folder);
  if (facts.tool !== 'execute' || facts.allow !== found.allow || !facts.deny) return null;
  return { command, folder: found.folder, allow: facts.allow, deny: facts.deny };
}
