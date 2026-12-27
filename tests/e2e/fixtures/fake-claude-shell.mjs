// The fake Claude CLI running `mopilot` from its own shell, as an agent's Bash tool would: CLISHELL <endpoint> <out> runs it as a child of the fake CLI, CLIDETACH <endpoint> <out> from a child that detached itself (a shell that backgrounds it and exits, so the fake CLI is no longer its parent); each writes what the command printed (--json) to <out>. SERVE <script> leaves `node <script>` running in a process group of its own, as a background command does.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BIN = path.resolve(import.meta.dirname, '../../../host/bin/mopilot.mjs');

/** @param {string} text the user message @returns {string} the note added to the reply ('' when the message asks for neither) */
export function cliFromShell(text) {
  // CHILD: a process that stays running below the fake CLI, as a dev server an agent started does
  if (/\bCHILD\b/.test(text)) {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)'], { stdio: 'ignore' });
    child.unref();
    return ` [child: ${child.pid}]`;
  }
  const serve = /SERVE (\S+)/.exec(text);
  if (serve) {
    spawn(process.execPath, [serve[1]], { detached: true, stdio: 'ignore' }).unref();
    return ' [serving]';
  }
  const m = /CLI(SHELL|DETACH) (\S+) (\S+)/.exec(text);
  if (!m) return '';
  const [, how, endpoint, out] = m;
  const env = { ...process.env, MOPILOT_CLI_ENDPOINT: endpoint };
  if (how === 'SHELL') {
    const r = spawnSync(process.execPath, [BIN, 'chat', 'list', '--json'], { env, encoding: 'utf8', timeout: 30_000 });
    fs.writeFileSync(out, JSON.stringify({ code: r.status, stdout: r.stdout, stderr: r.stderr }));
  } else {
    // the subshell backgrounds the command and exits: it is left with no parent to ask about
    const script = `(nohup "${process.execPath}" "${BIN}" chat list --json > "${out}.tmp" 2>&1; echo "$?" > "${out}.code"; mv "${out}.tmp" "${out}") >/dev/null 2>&1 &`;
    spawnSync('/bin/sh', ['-c', script], { env, timeout: 5_000 });
  }
  return ` [cli: ${how.toLowerCase()}]`;
}
