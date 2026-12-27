// Claude transcript fork rule: where "Fork chat from here" ends a turn.
const { contentBlocks } = require('../../../shared/contentBlocks.mjs');
const { endsClaudeTurn } = require('../../../shared/claudeEndTurn.mjs');

/** A user prompt in getSessionMessages' list (not a tool result or a goal check). */
const isPrompt = (m) => {
  if (m?.type !== 'user' || m.isMeta || m.isSynthetic) return false;
  const c = m.message?.content;
  return typeof c === 'string' || (Array.isArray(c) && c.some((b) => b?.type === 'text' || b?.type === 'image'));
};

/** What the CLI writes where the user stopped a turn. */
const isInterrupt = (m) => {
  const c = m.message.content;
  const text = typeof c === 'string' ? c : contentBlocks(c).find((b) => b.type === 'text')?.text;
  return String(text ?? '')
    .trimStart()
    .startsWith('[Request interrupted by user');
};

/**
 * Whether Claude was working on a tool once `m` was said, `was` before it. A prompt that comes then was sent while Claude worked and is
 * part of the running turn: the core's rule for the turns on screen (core/crates/translate/src/claude/replay.rs, `mid_turn`). The last
 * message a fork copied (`forkedFrom`) ended its turn, whatever it is.
 */
function onTool(m, was) {
  if (m.forkedFrom) return false;
  const blocks = contentBlocks(m.message?.content);
  if (m.type === 'user') return blocks.some((b) => b.type === 'tool_result') ? !endsClaudeTurn(m) : was;
  const last = blocks.findLast(
    (b) => b.type === 'tool_use' || b.type === 'server_tool_use' || (b.type === 'text' && String(b.text).trim()),
  );
  return last ? last.type !== 'text' : was;
}

/**
 * The last message of the turn a prompt starts: what "Fork chat from here" keeps, up to and including. A turn a
 * compaction followed ends before it: the fork is the chat as it was, not the boundary the SDK lists after it (which
 * it may list without saying it is one, so system messages are left off the end). A turn the compaction cut in two
 * (the messages it kept come back after the summary) goes on to the last of those.
 */
function forkPoint(messages, promptUuid) {
  const i = (messages ?? []).findIndex((m) => m.uuid === promptUuid);
  if (i < 0) return null;
  let last = messages[i].uuid;
  let spoken = last;
  let compacted = false;
  let working = false;
  for (let j = i + 1; j < messages.length; j++) {
    const m = messages[j];
    // before the prompt test: a summary is a user message with text, which would end the turn one message too late
    if (m.isCompactSummary === true || m.subtype === 'compact_boundary') {
      compacted = true;
      continue;
    }
    if (isPrompt(m) && (!working || isInterrupt(m))) break;
    working = onTool(m, working);
    if (!m.uuid) continue;
    last = m.uuid;
    if (m.type !== 'system') spoken = m.uuid;
  }
  return compacted ? spoken : last;
}

module.exports = { forkPoint };
