// What a phone's (and the side panel's) approval card says it runs on: "<computer> · <folder>", only while `chat.approvalTarget` is on (shared/runsOn.mjs words it).
const os = require('node:os');
const { runsOnLine, runsInFolder } = require('../../shared/runsOn.mjs');
const { cleanComputerName } = require('../../shared/remote/computerName.mjs');
const { isEnabled } = require('../platform/flags.cjs');
const { noteIgnored } = require('../ignored.cjs');

/**
 * @param {object} o
 * @param {(chatId: string) => string | null} o.machineName the machine a chat runs on, by name ('' when it cannot be named); null for a chat of this computer
 * @param {(chatId: string) => Promise<string | null>} o.cwdOf the chat's folder (session/chatProject.cjs)
 * @param {() => boolean} [o.enabled]
 * @param {() => string} [o.hostname]
 * @param {NodeJS.Platform} [o.platform]
 */
function createRunsOn({
  machineName,
  cwdOf,
  enabled = () => isEnabled('chat.approvalTarget'),
  hostname = os.hostname,
  platform = process.platform,
}) {
  /**
   * For the approvals of one chat: what to add to the card of each that acts in a folder (shared/runsOn.mjs `runsInFolder`).
   * Reads nothing while the flag is off or no such approval waits; a computer or folder that cannot be read leaves the rest of the line, never the card.
   * @param {string} chatId @param {{ method?: unknown, params?: unknown }[]} approvals the ones the chat holds
   * @returns {Promise<(approval: { method?: unknown, params?: unknown }) => { runsOn?: string }>}
   */
  return async function runsOn(chatId, approvals) {
    if (!enabled() || !approvals.some((a) => runsInFolder(a.method, a.params))) return () => ({});
    const unnamed = platform === 'darwin' ? 'This Mac' : 'This computer';
    let computer = '';
    /** @type {string | null} */
    let folder = null;
    try {
      computer = machineName(chatId) ?? cleanComputerName(hostname().split('.')[0]) ?? unnamed;
      folder = await cwdOf(chatId);
    } catch (error) {
      // the card, which a person must be able to answer, never fails with its line
      noteIgnored('read where an approval runs', error);
    }
    return ({ method, params }) => {
      const line = runsInFolder(method, params) ? runsOnLine({ computer, folder, params }) : '';
      return line ? { runsOn: line } : {};
    };
  };
}

module.exports = { createRunsOn };
