#!/usr/bin/env node
// The fake Claude CLI with states it cannot be put in itself, chosen by files in the login's folder: the MCP servers
// (and their statuses) it reports, an `mcp login` that waits for the browser, and extension reads that fail.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-claude.mjs');
const args = process.argv.slice(2);
const at = (name) => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), name);
const servers = () =>
  fs.existsSync(at('.fake-mcp-servers.json')) ? JSON.parse(fs.readFileSync(at('.fake-mcp-servers.json'), 'utf8')) : null;
const streaming = args.includes('--input-format');

if (args[0] === 'mcp' && args[1] === 'login') {
  fs.writeFileSync(at('.fake-mcp-login-pid'), String(process.pid));
  process.stdout.write(`fake-claude: finish signing in to ${args[2]} in your browser\r\n`);
  // the browser's part: the test says when it is done
  setInterval(() => {
    if (!fs.existsSync(at('.fake-mcp-login-done'))) return;
    const next = servers().map((s) => (s.name === args[2] ? { ...s, status: 'connected' } : s));
    fs.writeFileSync(at('.fake-mcp-servers.json'), JSON.stringify(next));
    process.exit(0);
  }, 50);
} else if (streaming && args.join(' ').includes('user,project,local') && fs.existsSync(at('.fake-extensions-broken'))) {
  // the read of the user's extensions (and only that kind of process: the app's model probe loads no settings)
  process.stderr.write('fake-claude: the plugin folder could not be read\n');
  process.exit(1);
} else {
  const child = spawn(process.execPath, [FAKE, ...args], { stdio: streaming ? ['pipe', 'pipe', 'inherit'] : 'inherit' });
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => child.kill(signal));
  child.on('exit', (code) => (process.exitCode = code ?? 1));
  if (streaming) {
    const asked = new Set();
    readline
      .createInterface({ input: process.stdin })
      .on('line', (line) => {
        const msg = line.trim() ? JSON.parse(line) : null;
        if (msg?.request?.subtype === 'mcp_status') asked.add(msg.request_id);
        child.stdin.write(`${line}\n`);
      })
      .on('close', () => child.stdin.end());
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      const msg = line.startsWith('{') ? JSON.parse(line) : null;
      const list = asked.has(msg?.response?.request_id) ? servers() : null;
      if (list) msg.response.response = { mcpServers: list };
      process.stdout.write(`${list ? JSON.stringify(msg) : line}\n`);
    });
  }
}
