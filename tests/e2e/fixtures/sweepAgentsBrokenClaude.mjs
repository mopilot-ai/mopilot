#!/usr/bin/env node
// The fake Claude CLI, except that `auth status` fails with a reason while its login folder holds ".sweep-broken".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const dir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
if (args[0] === 'auth' && args[1] === 'status' && fs.existsSync(path.join(dir, '.sweep-broken'))) {
  process.stderr.write('sweep: libfake.so cannot be loaded\n');
  process.exit(1);
}
await import('./fake-claude.mjs');
