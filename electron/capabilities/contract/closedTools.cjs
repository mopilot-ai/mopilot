// Tools closed to some chats, on every harness's channel (registry.closeTo): a tool a rule answers true for is neither listed nor run there; other chats, and a list for no chat in particular, keep it. A rule that throws closes the tool. @host-portable: loads in the Host process without Electron (host/boundary.json).
const { noteIgnored } = require('../../ignored.cjs');

/** @typedef {(name: string, chatId: string) => boolean} CloseRule */

class ClosedTools {
  constructor() {
    /** @type {Set<CloseRule>} */
    this.rules = new Set();
  }

  /** @param {CloseRule} rule @returns {() => void} takes the rule away */
  add(rule) {
    this.rules.add(rule);
    return () => void this.rules.delete(rule);
  }

  /** @param {string} name @param {string} chatId */
  has(name, chatId) {
    return [...this.rules].some((rule) => {
      try {
        return rule(name, chatId) === true;
      } catch (error) {
        noteIgnored('tell whether a tool is closed to a chat', error);
        return true;
      }
    });
  }
}

module.exports = { ClosedTools };
