// The turns a handoff named by id (`t12`), read back by the agent that took the chat over: list_events with `turns`, scoped to
// the calling chat itself. The turn is the one the handoff rendered, so what an agent reads back matches what it was sent.
const { ToolError } = require('../contract/registry.cjs');
const { parseTurnIds, READBACK_MAX_TURNS } = require('../../../shared/handoffFit.mjs');
const { renderTurn, turnFacts } = require('../../../shared/handoffTurns.mjs');
const { handedOver } = require('../../../shared/secretShape.mjs');

/** The most characters one read-back returns. */
const MAX_CHARS = 60_000;

/**
 * @param {{ turns: any[], omitted?: boolean }} history the chat's whole history (the session host's)
 * @param {unknown} ids the ids as the agent wrote them
 * @returns {string}
 */
function readTurns(history, ids) {
  const { numbers, bad, more } = parseTurnIds(ids);
  if (bad.length)
    throw new ToolError(`Not turn ids: ${bad.map((b) => JSON.stringify(b)).join(', ')}. Use ids like "t12" or "t3-t7".`, 'invalid_turns');
  if (!numbers.length) throw new ToolError('turns names no turn.', 'invalid_turns');
  // a harness that left its earlier history out numbers the turns it kept from the start: an id could name the wrong turn
  if (history.omitted)
    throw new ToolError(
      "This chat's earlier history is not all here, so turn ids cannot be matched to it. Ask the user instead.",
      'unavailable',
    );
  const blocks = [];
  let size = 0;
  let cut = false;
  const missing = [];
  for (const n of numbers) {
    const turn = handedOver(history.turns[n - 1]);
    if (!turn) {
      missing.push(`t${n}`);
      continue;
    }
    const text = renderTurn(turn, n, true, turnFacts(turn));
    if (size + text.length > MAX_CHARS && blocks.length) {
      cut = true;
      break;
    }
    size += text.length;
    blocks.push(text);
  }
  const notes = [
    ...(missing.length ? [`No such turn: ${missing.join(', ')} (the chat has ${history.turns.length}).`] : []),
    ...(cut ? ['The rest did not fit; ask for fewer turns at a time.'] : []),
    ...(more ? [`${more} more ids were not read: ask for at most ${READBACK_MAX_TURNS} turns at a time.`] : []),
  ];
  return [...blocks, ...notes].join('\n\n');
}

module.exports = { readTurns, MAX_CHARS };
