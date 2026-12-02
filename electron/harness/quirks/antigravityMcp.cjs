// The MCP servers in agy's own mcp_config.json, read only: Settings lists them, and MoPilot has no layer to turn one off
// for its process (no `off`), so each is shown as loaded.
const { fs } = require('../../platform/ports/fs.cjs');
const os = require('node:os');
const path = require('node:path');
const { noteIgnored } = require('../../ignored.cjs');

/** @param {Record<string, string | undefined>} env */
const configFile = (env) => path.join(env.HOME || os.homedir(), '.gemini', 'config', 'mcp_config.json');

/**
 * The servers agy's mcp_config.json lists under `mcpServers`, by name. A missing, empty or unreadable file lists none;
 * one that doesn't parse is noted.
 * @param {Record<string, string | undefined>} env
 * @param {(file: string) => string} [read]
 * @returns {{ name: string, enabled: boolean, source: 'global', config: { command: string, args: string[] } | { url: string } | null }[]}
 */
function antigravityServers(env, read = (f) => fs.readFileSync(f, 'utf8')) {
  let text;
  try {
    text = read(configFile(env));
  } catch (error) {
    noteIgnored("read agy's MCP settings", error, ['ENOENT', 'ENOTDIR']);
    return [];
  }
  let servers;
  try {
    servers = text.trim() ? JSON.parse(text)?.mcpServers : null;
  } catch (error) {
    noteIgnored("read agy's MCP settings", error);
    return [];
  }
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return [];
  return Object.entries(servers)
    .map(([name, e]) => ({
      name,
      enabled: /** @type {any} */ (e)?.disabled !== true,
      source: /** @type {const} */ ('global'),
      config: launchEntry(e),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A server entry as the gateway reads one: a command and arguments, or a URL. */
function launchEntry(/** @type {any} */ e) {
  if (typeof e?.command === 'string' && e.command) return { command: e.command, args: Array.isArray(e.args) ? e.args.map(String) : [] };
  const url = e?.serverUrl ?? e?.url;
  return typeof url === 'string' && url ? { url } : null;
}

module.exports = { antigravityServers };
