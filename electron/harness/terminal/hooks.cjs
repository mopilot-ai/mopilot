// How a terminal chat hears its agent's status (docs/terminal-chats.md): Claude Code's hooks and Codex's notify program
// run MoPilot's hook script, which appends the event it is given to the file $MOPILOT_TERMINAL_EVENTS names; main reads
// the lines that file gains. An agent without hooks reports nothing, and its chat shows only running or exited.
const path = require('node:path');
const { noteIgnored } = require('../../ignored.cjs');

/** The variable that names a terminal chat's events file, set in its process's environment (and so its hooks'). */
const EVENTS_ENV = 'MOPILOT_TERMINAL_EVENTS';

/**
 * The scripts a hook runs: the event as the first argument (Codex's notify) or on stdin (Claude Code's hooks), one line
 * per event. PowerShell for Codex on Windows, which runs its notify program with no shell; Claude Code runs its hooks in
 * Git Bash there too, so `sh` serves it everywhere.
 */
const SCRIPTS = {
  sh: '#!/bin/sh\n# MoPilot terminal chat hook: one event per line in the file MOPILOT_TERMINAL_EVENTS names.\n[ -n "$MOPILOT_TERMINAL_EVENTS" ] || exit 0\nif [ -n "$1" ]; then printf \'%s\\n\' "$1"; else tr -d \'\\r\\n\'; echo; fi >> "$MOPILOT_TERMINAL_EVENTS"\n',
  ps1: '# MoPilot terminal chat hook: one event per line in the file MOPILOT_TERMINAL_EVENTS names.\nparam([string]$Event)\nif ($env:MOPILOT_TERMINAL_EVENTS -and $Event) { Add-Content -LiteralPath $env:MOPILOT_TERMINAL_EVENTS -Value ($Event -replace "`r|`n", \'\') }\n',
};

/**
 * Write the hook scripts into `dir` (again each start, so an update's version is the one that runs). Returns their paths.
 * @param {{ mkdirSync: Function, writeFileSync: Function }} fsm
 * @param {string} dir
 */
function writeHookScripts(fsm, dir) {
  fsm.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sh = path.join(dir, 'terminal-hook.sh');
  const ps1 = path.join(dir, 'terminal-hook.ps1');
  fsm.writeFileSync(sh, SCRIPTS.sh, { mode: 0o700 });
  fsm.writeFileSync(ps1, SCRIPTS.ps1, { mode: 0o600 });
  return { sh, ps1 };
}

/** A path quoted for `sh`. @param {string} p */
const shQuote = (p) => `'${p.replace(/'/g, `'\\''`)}'`;

/** The Claude Code hook events MoPilot listens to (shared/terminalAgents.mjs hookStatus reads them). */
const CLAUDE_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Notification', 'Stop'];

/**
 * The arguments that make an agent report its status to the hook script, or none for an agent without hooks. Claude
 * Code's `--settings` adds MoPilot's hooks beside the user's own; Codex's `-c notify=` replaces the user's own notify
 * program for that session only (Codex takes one).
 * @param {'claude' | 'codex' | null} hooks
 * @param {{ sh: string, ps1: string }} scripts
 * @param {string} [platform]
 * @returns {string[]}
 */
function hookArgs(hooks, scripts, platform = process.platform) {
  if (hooks === 'claude') {
    const command = { type: 'command', command: `sh ${shQuote(scripts.sh.replace(/\\/g, '/'))}` };
    const settings = { hooks: Object.fromEntries(CLAUDE_EVENTS.map((e) => [e, [{ matcher: '', hooks: [command] }]])) };
    return ['--settings', JSON.stringify(settings)];
  }
  if (hooks === 'codex') {
    const program =
      platform === 'win32' ? ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scripts.ps1] : ['sh', scripts.sh];
    // a TOML array of basic strings: JSON's escapes are TOML's
    return ['-c', `notify=${JSON.stringify(program)}`];
  }
  return [];
}

/**
 * The events in whole lines of an events file (the store reads only up to its last newline): one JSON value per line. A
 * line that is not JSON (cut off by a crash, or not written by the hook) is skipped.
 * @param {string} text
 * @returns {unknown[]}
 */
function readEvents(text) {
  const events = [];
  for (const line of text.split('\n')) {
    const text = line.trim();
    if (!text) continue;
    try {
      events.push(JSON.parse(text));
    } catch (error) {
      // not an event (a hook's own line, or one a crash cut short): skipped, and noted
      noteIgnored("read a terminal chat's hook event", error);
    }
  }
  return events;
}

module.exports = { EVENTS_ENV, SCRIPTS, CLAUDE_EVENTS, writeHookScripts, hookArgs, readEvents, shQuote };
