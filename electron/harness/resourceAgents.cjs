// Every running agent process across harnesses, with the chats it serves and how to end it: each adapter lists its own (routeProcesses.cjs).
const { routeProcessesFor } = require('./routeProcesses.cjs');

/**
 * @typedef {{ id: string, harness: string, pids: (number | undefined)[], chats: string[], turn: boolean,
 *   background: boolean, temporary?: boolean, forgets?: boolean, voice?: boolean, remote?: 'off' | 'until-message',
 *   end: () => unknown }} AgentProcess
 */

/** What ending an agent can cut off: the page asks about each, and main ends nothing the person was not told of. */
const CUTS = /** @type {const} */ (['turn', 'background', 'temporary', 'forgets', 'voice', 'remote']);

/** The harness kinds that may have a process now: Codex, Claude Code and each ACP agent the host has started. */
function kindsOf(host) {
  const own = [...(host?.codingAgents.keys() ?? []), ...(host?.isolatedAgents?.keys() ?? [])];
  const basic = new Set([...(host?.agents.keys() ?? []), ...own.map((slot) => slot.split(':')[1])]);
  return ['codex', 'claude', ...[...basic].map((id) => `acp:${id}`)];
}

/**
 * The agents running now, and ending one by its id. A chat stays: its agent starts again with the next message.
 * @param {Parameters<typeof routeProcessesFor>[0]} o
 */
function resourceAgents(o) {
  const processes = routeProcessesFor(o);
  /** @returns {Promise<AgentProcess[]>} */
  const list = async () => (await Promise.all(kindsOf(o.acpHost()).map((kind) => /** @type {any} */ (processes(kind)).agents()))).flat();
  return {
    list,
    /**
     * End one agent, `told` being what the person was shown it would cut off. False when it is gone already. When it now
     * cuts off more than that, nothing ends and the answer is what it runs now.
     * @param {string} id @param {Partial<AgentProcess>} told
     */
    async end(id, told) {
      const seen = (await list()).find((a) => a.id === id);
      if (!seen) return false;
      // its own harness read once more: the others' answers took time, and a turn may have begun
      const found = (await /** @type {any} */ (processes(seen.harness)).agents()).find((a) => a.id === id);
      if (!found) return false;
      if (CUTS.some((cut) => found[cut] && !told[cut])) {
        const { pids: _pids, end: _end, ...now } = found;
        return now;
      }
      await found.end();
      return true;
    },
  };
}

module.exports = { resourceAgents, kindsOf };
