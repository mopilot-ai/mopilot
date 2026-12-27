// What the user reviews before a server can run: the exact command line a stdio server will start (shared/mcpCommand.mjs, so the window's preview and main's check agree), and the check itself. A stdio server runs a program on this Mac, so main refuses to add one whose line the window did not show; secrets (env values, headers) are never part of the line.
const { commandLine } = require('../../shared/mcpCommand.mjs');
const { addressOf } = require('../../shared/mcpSecrets.mjs');

/**
 * Whether the line the user was shown is the one main would run. A remote server has no command to review; a command
 * does: `shown` must be exactly its line.
 * @param {{ launch?: { type?: string, command?: string, args?: string[] } } | null | undefined} spec @param {unknown} shown
 */
function reviewed(spec, shown) {
  const launch = spec?.launch;
  if (!launch || launch.type !== 'stdio') return true;
  return typeof shown === 'string' && shown === commandLine(/** @type {any} */ (launch));
}

/** What a person is shown before a server is copied in: the whole command line, or an address without its query. */
const shownLine = (/** @type {any} */ launch) => (launch.type === 'stdio' ? commandLine(launch) : addressOf(launch.url));

module.exports = { commandLine, reviewed, shownLine };
