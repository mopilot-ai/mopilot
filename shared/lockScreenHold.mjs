// What a Mac chat's approval lets a notification do (Lock Screen triage): the kind of action, the line it names, and whether Allow and Deny may be answered without opening MoPilot. Allow is offered only for commands on the allow-list (lockScreenCommands.mjs) and edits of ordinary files in the chat's folder (lockScreenFiles.mjs); everything else needs the app.
import { approvalRequest } from './approvalRequest.mjs';
import { safeCommand } from './lockScreenCommands.mjs';

/** How a held command that removes files is named on the lock screen; naming only, what may be allowed is the allow-list. */
const REMOVING = /(^|[\s;&|(`'"/\\])(rm|rmdir|unlink|shred|trash)(?=$|[\s;&|)`'"])/;
const commandTool = (/** @type {string} */ command) => (REMOVING.test(command) ? 'delete' : 'execute');

/**
 * What the chat's folder lets a notification edit or run in. Without it (the push's own words need none) nothing is.
 * @typedef {{ editable(file: string): boolean, within(dir: string): boolean, readable(file: string, dir?: string): 'file' | 'directory' | null }} Folder
 */
/** @type {Folder} */
const NO_FOLDER = { editable: () => false, within: () => false, readable: () => null };

/** The input keys of a basic harness's command that are understood here. A key of any other name (arguments, a sandbox switch, another spelling of a folder) may change what runs. */
const COMMAND_KEYS = ['command', 'CommandLine', 'cmd'];
const DIR_KEYS = ['cwd', 'Cwd', 'workdir'];
const RUN_KEYS = new Set([...COMMAND_KEYS, ...DIR_KEYS, 'description', 'explanation', 'timeout', 'timeout_ms']);
/** The input keys of an edit that name a file, and those that only carry its text. */
const PATH_KEYS = ['path', 'file_path', 'filePath', 'new_path', 'newPath', 'old_path', 'oldPath'];
const PATCH_KEYS = ['patchText', 'patch'];
const TEXT_KEYS = [
  'content',
  'old_string',
  'new_string',
  'oldString',
  'newString',
  'old_str',
  'new_str',
  'oldText',
  'newText',
  'replace_all',
  'replaceAll',
];
const EDIT_KEYS = new Set([...PATH_KEYS, ...PATCH_KEYS, ...TEXT_KEYS, 'description']);

const list = (/** @type {unknown} */ v) => (Array.isArray(v) ? v : []);

/** The command of a basic harness's call and the folders it names, or null where its input holds more than that. */
function acpRun(/** @type {any} */ raw) {
  const commands = COMMAND_KEYS.filter((k) => raw[k] !== undefined);
  if (commands.length !== 1 || Object.keys(raw).some((k) => !RUN_KEYS.has(k))) return null;
  const dirs = DIR_KEYS.filter((k) => raw[k] !== undefined && raw[k] !== '').map((k) => raw[k]);
  return dirs.every((d) => typeof d === 'string') ? { command: raw[commands[0]], dirs: /** @type {string[]} */ (dirs) } : null;
}

/** The files an ACP edit names: its input's paths, its locations, its diffs and its patch's headers; null when its input holds a key not understood, or a file cannot be read. */
function acpTargets(/** @type {any} */ call) {
  const raw = call.rawInput ?? {};
  if (Object.keys(raw).some((k) => !EDIT_KEYS.has(k))) return null;
  const found = PATH_KEYS.map((k) => raw[k])
    .concat(list(call.locations).map((l) => l?.path))
    .concat(
      list(call.content)
        .filter((c) => c?.type === 'diff')
        .map((c) => c.path ?? ''),
    )
    .filter((v) => v !== undefined);
  for (const patch of PATCH_KEYS.map((k) => raw[k]).filter((v) => v !== undefined)) {
    const headers = [...str(patch).matchAll(/^\*\*\* (?:Add File|Update File|Move to): (.+)$/gm)].map((m) => m[1].trim());
    // a patch in a form that names its files another way is not read here
    if (!headers.length) return null;
    found.push(...headers);
  }
  return found.length && found.every((v) => typeof v === 'string' && v) ? /** @type {string[]} */ (found) : null;
}

/** @typedef {{ tool: string, line: string, allow: string | null, deny: string | null }} LockFacts the card tool and line a push names, and the choice keys a notification may send (null: open MoPilot) */

const str = (/** @type {unknown} */ v) => (typeof v === 'string' ? v : '');
const commandOf = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.map(String).join(' ') : str(v));
/** A patch that removes a file, in the formats agents send. */
const REMOVES = /\*\*\* Delete File|deleted file mode/;
const ACP_TOOLS = /** @type {Record<string, string>} */ ({
  execute: 'execute',
  edit: 'edit',
  move: 'edit',
  delete: 'delete',
  fetch: 'fetch',
});

/**
 * @param {{ method: string, params?: unknown }} approval as main holds it (Claude Code, Codex, a basic harness, or MoPilot's own)
 * @param {any} card the card made of it (chromePanelCards.cjs cardOf): its choices are the only keys that exist
 * @param {Folder} [folder] the chat's folder; without it no edit and no command that names a folder is allowed
 * @returns {LockFacts}
 */
export function lockFacts(approval, card, folder = NO_FOLDER) {
  const keys = new Set((card?.choices ?? []).filter((c) => !c.confirm && !c.hold).map((c) => c.key));
  const pick = (/** @type {string | null} */ key) => (key !== null && keys.has(key) ? key : null);
  const facts = (/** @type {string} */ tool, /** @type {string} */ line, /** @type {string | null} */ allow) => ({
    tool,
    line,
    allow: pick(allow),
    deny: pick('deny'),
  });
  const none = (/** @type {string} */ tool, line = '') => ({
    tool,
    line,
    allow: null,
    deny: null,
  });
  // MoPilot's own confirmations (sites, apps, the screen, a payment) and a card only the app finishes are never answered from here
  if (!card || card.inApp || card.macOnly || approval.method.startsWith('sage/')) return none('other');
  const req = approvalRequest(approval, null, null);
  const p = req.params;
  switch (req.method) {
    case 'item/commandExecution/requestApproval':
    case 'execCommandApproval': {
      const command = commandOf(p.command);
      const tool = p.networkApprovalContext ? 'fetch' : commandTool(command);
      // input typed into a running program is not a command that can be read here; more permissions or no sandbox is a grant
      const grants = (p.kind ?? 'command') !== 'command' || p.additionalPermissions || p._claude?.input?.dangerouslyDisableSandbox;
      const dir = p.cwd ? String(p.cwd) : undefined;
      const safe = (!dir || folder.within(dir)) && safeCommand(p.command, (file) => folder.readable(file, dir));
      return facts(tool, command, tool === 'execute' && !grants && safe ? 'once' : null);
    }
    case 'item/fileChange/requestApproval': {
      const file = str(p._claude?.input?.file_path) || str(p._claude?.input?.notebook_path);
      // Claude Code's Edit and Write name their one file and never remove it; Codex's request names no files (its patch may delete),
      // and a request to write outside the chat's folder grants that folder
      return facts('edit', file || str(p.reason), file && !p.grantRoot && folder.editable(file) ? 'once' : null);
    }
    case 'applyPatchApproval': {
      const changes = Object.entries(p.fileChanges ?? {}).map(([file, c]) => [file, Object(c)]);
      const deletes = changes.some(([, c]) => c.type === 'delete' || 'delete' in c);
      // a rename or move writes its new path too
      const moved = changes.flatMap(([, c]) => [c.move_path, c.movePath, c.update?.move_path, c.update?.movePath].filter(Boolean));
      const files = changes.map(([file]) => String(file));
      const safe = !deletes && !p.grantRoot && files.length > 0 && [...files, ...moved].every((f) => folder.editable(String(f)));
      return facts(deletes ? 'delete' : 'edit', files.join(', '), safe ? 'once' : null);
    }
    case 'acp/permission': {
      const call = p.toolCall ?? {};
      const raw = call.rawInput ?? {};
      const command = raw.command ?? raw.CommandLine ?? raw.cmd;
      const named = ACP_TOOLS[str(call.kind)] ?? 'other';
      // what the lock screen names: the command, else the agent's title, else the files an edit names
      const line = commandOf(command) || str(call.title) || (named === 'edit' ? (acpTargets(call)?.join(', ') ?? '') : '');
      // only a plain once will do: an agent with no allow-once option would be allowed for good; options that are missing are none
      // asked of the request as the harness sent it: the shared reading fills in an empty list
      if (!Array.isArray(/** @type {any} */ (approval.params)?.options)) return none(named, line);
      let tool = named;
      let safe = false;
      if (named === 'execute') {
        tool = commandTool(`${str(call.title)}\n${commandOf(command)}`);
        // what runs must be readable, with nothing beside it that could change it: a title alone may be the agent's summary
        const run = acpRun(raw);
        // a path must lead to the same thing from every folder the call names
        const readable = (/** @type {string} */ file) => {
          const kinds = (run?.dirs.length ? run.dirs : [undefined]).map((dir) => folder.readable(file, dir));
          return kinds.every((kind) => kind === kinds[0]) ? kinds[0] : null;
        };
        safe = !!run && run.dirs.every((d) => folder.within(d)) && safeCommand(run.command, readable);
      } else if (named === 'edit') {
        tool = REMOVES.test(JSON.stringify(raw)) ? 'delete' : named;
        safe = acpTargets(call)?.every((file) => folder.editable(file)) === true;
      }
      const once = p.options.some((/** @type {any} */ o) => o?.kind === 'allow_once');
      return facts(tool, line, once && !p.warning && safe && tool === named ? 'o0' : null);
    }
    case 'claude/toolApproval':
      // a tool MoPilot cannot read (an MCP tool may send or pay) and a plan, which needs reading
      return facts(p.toolName === 'ExitPlanMode' ? 'plan' : p.toolName === 'WebFetch' ? 'fetch' : 'other', str(p.toolName), null);
    case 'item/tool/requestUserInput':
    case 'mcpServer/elicitation/request':
      return none('question');
    default:
      return none('other');
  }
}
