// The one queued row "Send all" makes of the rows that join (shared/queueJoin.mjs): their text and attachments in order.
const { carryInputGuard, inputIsGuarded, hasSendGuard, hasInputReadiness } = require('./contract/inputGuard.cjs');
const { joinRun, joinText, joinAttachments } = require('../../shared/queueJoin.mjs');

/** The rows that join: also never one carrying a main-only owner check, which the merged row could not keep for it. */
const unguarded = (q) => !inputIsGuarded(q) && !hasSendGuard(q) && !hasInputReadiness(q);
const joinableRun = (queue) => joinRun(queue, unguarded);

/**
 * The queue with `run` replaced by one row at the first one's place: its text in order, a blank line between, every
 * attachment in order (a skill chip moved to its place in the joined text). The row keeps the first one's id, options and origin.
 */
function mergeRun(queue, run) {
  const [first] = run;
  const { text, starts } = joinText(run);
  const merged = carryInputGuard(first, { ...first, text, attachments: joinAttachments(run, starts) });
  return { merged, queue: queue.flatMap((q) => (q === first ? [merged] : run.includes(q) ? [] : [q])) };
}

module.exports = { joinRun: joinableRun, mergeRun };
