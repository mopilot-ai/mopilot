// Reads a pasted MCP server config (the JSON people copy from a server's README or another agent's settings) into server specs the gateway can add: `{ "mcpServers": { name: entry } }`, a bare `{ name: entry }` map, or one entry on its own. Structure only: the gateway checks every value again when a server is added.

const isRecord = (/** @type {unknown} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** The key some tools wrap the map in. */
const WRAPPERS = ['mcpServers', 'servers', 'mcp_servers'];

/** One config entry as a launch, or why it isn't one. @param {unknown} entry */
function launchOf(entry) {
  if (!isRecord(entry)) return { problem: 'is not an object' };
  const type = typeof entry.type === 'string' ? entry.type.toLowerCase() : '';
  if (type === 'sse') return { problem: 'uses the older SSE transport, which MoPilot does not run' };
  const url = entry.url ?? entry.serverUrl;
  if (typeof entry.command === 'string' && entry.command && type !== 'http' && type !== 'streamable-http') {
    const args = Array.isArray(entry.args) ? entry.args.map(String) : [];
    const env = isRecord(entry.env) ? Object.fromEntries(Object.entries(entry.env).map(([k, v]) => [k, String(v)])) : {};
    return { launch: { type: 'stdio', command: entry.command, args, env } };
  }
  if (typeof url === 'string' && url) {
    const headers = isRecord(entry.headers) ? Object.fromEntries(Object.entries(entry.headers).map(([k, v]) => [k, String(v)])) : {};
    return { launch: { type: 'http', url, headers } };
  }
  return { problem: 'has neither a command nor a URL' };
}

/** A name for an entry pasted without one: its host, or its command. */
function nameOf(/** @type {{ type: string, url?: string, command?: string }} */ launch) {
  if (launch.type === 'http') {
    try {
      return new URL(String(launch.url)).hostname || 'server';
    } catch {
      return 'server';
    }
  }
  return String(launch.command).split(/[\\/]/).pop() || 'server';
}

/**
 * @param {string} text
 * @returns {{ specs: { name: string, launch: any }[], problems: string[] }} the servers found, and a sentence for each entry that isn't one (or for the whole text)
 */
export function parseMcpPaste(text) {
  /** @type {unknown} */
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { specs: [], problems: ['That is not valid JSON'] };
  }
  if (!isRecord(value)) return { specs: [], problems: ['Paste a JSON object'] };
  const wrapped = WRAPPERS.map((k) => value[k]).find(isRecord);
  const specs = [];
  const problems = [];
  if (!wrapped && (typeof value.command === 'string' || typeof value.url === 'string' || typeof value.serverUrl === 'string')) {
    const one = launchOf(value);
    if ('problem' in one) return { specs: [], problems: [`The server ${one.problem}`] };
    return { specs: [{ name: nameOf(one.launch), launch: one.launch }], problems: [] };
  }
  for (const [name, entry] of Object.entries(wrapped ?? value)) {
    const one = launchOf(entry);
    if ('launch' in one) specs.push({ name, launch: one.launch });
    else problems.push(`${name} ${one.problem}`);
  }
  if (!specs.length && !problems.length) problems.push('No servers found in that JSON');
  return { specs, problems };
}
