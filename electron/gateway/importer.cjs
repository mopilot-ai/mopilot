// The servers Claude Code and Codex have configured, offered for copying into the gateway: read from their own config files (catalog.cjs), never edited, listed with what a person needs to decide (name, where it is configured, the command line or address, the names of its secrets and not their values) and copied by main from the same files when chosen, so a secret never passes through a window.
const { readCatalog } = require('./catalog.cjs');
const { checkSpec } = require('./servers.cjs');
const { shownLine } = require('./review.cjs');
const { keyInAddress } = require('../../shared/mcpSecrets.mjs');

/**
 * @typedef {{ id: string, name: string, from: string, transport: 'stdio' | 'http', command: string, secrets: string[], already: boolean, problem: string | null }} Importable
 * @typedef {{ plugins: () => Promise<any[]>, claudeConfig: string, codexConfig: string }} Sources
 */

/**
 * Every server found in the two configs (a server in both is listed once), each with why it can't be copied when it can't.
 * @param {Sources} sources @param {Set<string>} managed the keys the gateway manages now
 * @returns {Promise<{ entry: Importable, spec: { name: string, launch: any } | null, key: string | null }[]>}
 */
async function found(sources, managed) {
  const catalog = await readCatalog({ ...sources, plugins: async () => [] });
  const seen = new Set();
  const out = [];
  for (const e of catalog) {
    const checked = checkSpec({ name: e.name, launch: e.launch });
    const key = 'server' in checked ? checked.server.key : null;
    if (key !== null) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    // the names of its secrets: env, headers, and the key an address carries in its query
    const inAddress = e.launch.type === 'http' ? keyInAddress(e.launch.url)?.param : undefined;
    const secrets =
      e.launch.type === 'stdio' ? Object.keys(e.launch.env) : [...Object.keys(e.launch.headers), ...(inAddress ? [inAddress] : [])];
    out.push({
      key,
      spec: key ? { name: e.name, launch: e.launch } : null,
      entry: {
        id: e.key,
        name: e.name,
        from: e.from,
        transport: e.launch.type,
        command: shownLine(e.launch),
        secrets,
        already: key !== null && managed.has(key),
        problem: 'error' in checked ? checked.error : null,
      },
    });
  }
  return out;
}

module.exports = { found };
