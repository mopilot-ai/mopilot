// Preloaded (node --import) into a fake harness process to make states its profile cannot: a nearly full context, Codex credits.
import fs from 'node:fs';

const script = process.argv[1] ?? '';
const rewrite = script.endsWith('fake-acp-agent.mjs')
  ? // every usage_update says 150k of the 200k window is in use
    (line) => line.replace(/"used":\d+/, '"used":150000')
  : script.endsWith('fake-codex.mjs')
    ? (line) => line.replace('"credits":null', '"credits":{"hasCredits":true,"unlimited":false,"balance":"62373.56"}')
    : null;

if (rewrite) {
  // what the app started this opencode process with: the layer that turns its own MCP servers off
  const log = process.env.MOPILOT_E2E_WIRE_LOG;
  if (log) fs.appendFileSync(log, `${JSON.stringify({ config: process.env.OPENCODE_CONFIG_CONTENT ?? null })}\n`);
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...rest) => write(typeof chunk === 'string' ? rewrite(chunk) : chunk, ...rest);
}
