// What the harness matrix (scripts/gen-matrix.mjs) says of the two tiers MoPilot pins nothing for: the basic tier's
// admission contract, and the terminal tier's (docs/terminal-chats.md), with its preset agents as rows.
import { TERMINAL_PRESETS } from '../shared/terminalAgents.mjs';

/** Contract of the basic tier (design basicTierContract), in the words Settings uses. */
export const BASIC_CONTRACT = {
  admission: [
    'The harness is found on your PATH and its quirks file declares privacy defaults and an admission check.',
    'The privacy check the quirks declare passes before the harness starts (dsh: --dump-config shows its session log is off).',
    'initialize succeeds (ACP v1).',
    'session/new with the MoPilot tool server succeeds and the server says hello within 10 seconds.',
    'Anything else keeps the harness out of the picker, and Settings says "Installed · Can\'t run in MoPilot" with the reason.',
  ],
  guaranteed: [
    "Sign-in through the harness's own methods, in a terminal inside Settings when it needs one.",
    'New chats in a local folder or a worktree; text and image prompts (images when the harness accepts them); streamed messages, thinking, tool calls and diffs.',
    "Approvals: the harness's own options on one common card; MoPilot's own tools are allowed once per action.",
    'Stop, and Esc, send session/cancel.',
    'Reopening a chat after a restart shows the full history and can carry on.',
    'Computer use and browser control, with the same tools, approval card, no-go list, takeover rules and Esc stop as the first-class harnesses.',
    "Remote Control through MoPilot's relay: with Mobile Remote on and a phone paired, the chat is reached from the MoPilot app, with the same switch as the first-class harnesses.",
    "MoPilot's plugins: their MCP servers in session/new (local ones unless its quirks refuse them, remote ones when the harness advertises http or sse), and their skills and commands in the / menu and over plugin_skills. Their hooks, agents and app connectors don't run.",
    'Title, rename, archive, pin, unread, project, search, export and copy session ID; terminal panel, @ files, Files panel, instruction file editor, notifications.',
    "The harness's default uploads and telemetry are switched off at launch and checked first.",
  ],
  ifDeclared: [
    "The harness's own slash commands pass through as typed (goal, review, init, compact, skills and so on) once it lists them.",
    "A message into the running turn when its ACP server offers steering of its own (opencode's `_session/steering`).",
    'Plan chip: only when its quirks mark which mode or option is plan.',
    "Modes and permissions under the harness's own names; model and thinking-level options as generic controls.",
    'Fork from a message when the harness can fork; context readings when the harness reports usage; Copy resume command when its quirks provide it.',
  ],
  notProvided: [
    'MoPilot runs a managed goal loop when the harness does not declare a native /goal command, and does not fill in plan, review, init, compact, ! shell, one-turn deeper thinking or speed tiers.',
    'No task panel, temporary chats, hand-over between harnesses (new chat with a summary only), rewind or message editing.',
    'No managed providers, keys, MoPilot credits, multiple accounts, account switching or usage bars.',
    'No Extensions, MCP or Skills pages of their own: plugins come from the shared Plugins page, and scheduled tasks run on it through MoPilot.',
    'MoPilot does not ship or pin the harness: you install it, and its own terminal chats show in the sidebar.',
  ],
};

/** Contract of the terminal tier: an agent's own CLI in a terminal main owns, as a chat (docs/terminal-chats.md). */
export const TERMINAL_CONTRACT = {
  provided: [
    "The chat is the agent's own terminal, in the chat's folder or worktree; it keeps running with no window open, and every window shows the same one.",
    'Sidebar row, title, rename, archive (ends its process), unread and a notification when it finishes or exits, and the stable MoPilot chat id.',
    'Scrollback kept on disk up to 512 KB; after a restart the chat shows it and starts again only when you click Start again (or Resume session).',
    "Status is running or exited; Claude Code's hooks add working, waiting and done, and Codex's notify program adds done.",
    'Any command you add in Settings → Harnesses → Terminal agents, run through your login shell as typed.',
  ],
  notProvided: [
    "No tool cards, approvals, plan, goal, review, model or effort controls: those are the agent's own, in its terminal.",
    "No messages into it: another chat's message, a scheduled task or MoMo is refused with its reason, never claimed delivered.",
    'No transcript another chat can read, no linked sessions, no MoPilot tools (computer, browser) and no MoMo brain.',
    "Codex's notify program is MoPilot's for that session: a notify you configured yourself does not run there.",
  ],
};

/** What each kind of hook reports beside running and exited: Codex's notify program says only that a turn is done. */
const HOOK_STATUS = {
  claude: 'running or exited; working, waiting and done from its hooks',
  codex: 'running or exited; done from its notify program',
  none: 'running or exited',
};

/** One row per preset: its program, and what its hooks report. */
export const terminalRows = () =>
  TERMINAL_PRESETS.map((p) => ({
    id: p.id,
    label: p.label,
    command: [p.bin, ...p.args].join(' '),
    status: HOOK_STATUS[p.hooks ?? 'none'],
    resume: p.resume ? [p.bin, ...p.resume, '<id>'].join(' ') : null,
  }));

/** The matrix's terminal section, as Markdown lines. @param {{ contract: typeof TERMINAL_CONTRACT, agents: ReturnType<typeof terminalRows> }} t */
export function renderTerminal(t) {
  const L = ['## Terminal tier', ''];
  L.push(
    'Any coding agent without ACP or SDK support runs as a chat in its own terminal (docs/terminal-chats.md). MoPilot types nothing into it and reads none of its tool calls.',
    '',
  );
  L.push('**Provided:**', '');
  for (const x of t.contract.provided) L.push(`- ${x}`);
  L.push('', '**Not provided:**', '');
  for (const x of t.contract.notProvided) L.push(`- ${x}`);
  L.push('', '| Agent | Runs | Status | Resumes its own session |', '| --- | --- | --- | --- |');
  for (const a of t.agents) L.push(`| ${a.label} | \`${a.command}\` | ${a.status} | ${a.resume ? `\`${a.resume}\`` : '-'} |`);
  L.push('');
  return L;
}
