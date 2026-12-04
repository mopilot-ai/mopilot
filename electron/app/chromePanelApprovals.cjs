// The approvals main holds for a chat as the side panel's and a phone's cards: each with the version an answer must name, a managed-policy choice only where Codex's requirements permit it, and where it runs (chromePanelRunsOn.cjs).
const { cardOf } = require('../capabilities/browser/chromePanelCards.cjs');
const { versionOf } = require('../capabilities/browser/chromePanelEpoch.cjs');
const { browserUseApproval, allowsAllSites } = require('../../shared/elicitation.mjs');
const { approvalRequest } = require('../../shared/approvalRequest.mjs');
const { createRunsOn } = require('./chromePanelRunsOn.cjs');
const { noteIgnored } = require('../ignored.cjs');

/**
 * @param {object} o
 * @param {any} o.live main's late-bound services: `controller` (the approvals) and `codex` (its managed requirements)
 * @param {(chatId: string, approval: any) => string} o.agentOf how a card names the chat's agent
 * @param {(chatId: string) => string | null} o.machineName the machine a chat runs on, by name; null for a chat of this Mac
 * @param {(chatId: string) => Promise<string | null>} o.cwdOf the chat's folder
 */
function createPanelApprovals({ live, agentOf, machineName, cwdOf }) {
  const runsOn = createRunsOn({ machineName, cwdOf });
  /** A native all-sites grant is offered only when Codex's current managed requirements permit it. @param {any} a */
  async function cardOptions(a) {
    const req = approvalRequest(a, null, null);
    if (req.method !== 'mcpServer/elicitation/request' || !browserUseApproval(req.params)?.choices.some((c) => c.value === 'allSites'))
      return {};
    try {
      return { allowAllSites: allowsAllSites(await live.codex.request('configRequirements/read', {})) };
    } catch (error) {
      noteIgnored('read managed browser approval requirements for the side panel', error);
      return { allowAllSites: false };
    }
  }
  /** The approvals main holds for a chat as cards, each with the version an answer must name. @param {string} chatId */
  async function approvalsAt(chatId) {
    const offered = live.controller.state
      .get(chatId)
      .approvals.map((/** @type {any} */ a) => ({ a, version: versionOf(live.controller.state, chatId, a) }));
    const at = await runsOn(
      chatId,
      offered.map((/** @type {{ a: any }} */ o) => o.a),
    );
    return Promise.all(
      offered.map(async (/** @type {{ a: any, version: any }} */ { a, version }) => ({
        ...cardOf(a, agentOf(chatId, a), await cardOptions(a)),
        ...at(a),
        version,
      })),
    );
  }
  return { approvalsAt, cardOptions };
}

module.exports = { createPanelApprovals };
