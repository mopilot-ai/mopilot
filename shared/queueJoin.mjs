// Which queued messages "Send all" joins into one, and how: the user's own plain messages of one turn shape, in queue order, their text and attachments carried over with every skill chip kept at its place. Pure; main joins them, the queue tray decides whether to offer it.

/** `value` as one string with the keys of every object sorted, so two equal options read alike however they were built. */
const stable = (value) => {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(value[k])}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
};

/** How a turn runs, whole: the options that say it, nested values included (who typed it and a steer do not change it). */
const turnShape = (opts = {}) => {
  const { human: _human, steer: _steer, ...shape } = opts;
  return stable(shape);
};

/**
 * Whether queued row `q` is the user's own plain message. Never joins: a plan or an accepted plan, a goal, a compact, a
 * retained retry, a note or a prefix (each belongs to its own turn), a row nobody typed (`human === false`, a plan
 * approval, a side session's, a peer's or an authored one), anything held or already steered, audio, or an empty text.
 */
export function joinable(q) {
  return (
    !q.waitingFor &&
    !q.pendingStart &&
    !q.steered &&
    !q.peer &&
    !q.sideSession &&
    !q.authored &&
    !q.planApproval &&
    q.opts?.human !== false &&
    !q.opts?.plan &&
    !q.opts?.acceptedPlan &&
    !q.opts?.compact &&
    !q.opts?.goal &&
    !q.opts?.retainInMain &&
    !q.opts?.note &&
    !q.opts?.prefix &&
    !q.attachments.some((a) => a.kind === 'audio') &&
    q.text.trim() !== ''
  );
}

/**
 * The rows that join the first joinable one: joinable rows of its turn shape, in queue order. `extra` is a further test
 * only the caller can make (main's own input guards). Fewer than two: nothing to join.
 */
export function joinRun(queue, extra = () => true) {
  const ok = (q) => joinable(q) && extra(q);
  const first = queue.find(ok);
  if (!first) return [];
  const shape = turnShape(first.opts);
  return queue.filter((q) => ok(q) && turnShape(q.opts) === shape);
}

/** The text of `run` as one, a blank line between rows, and where each row's text starts in it. */
export function joinText(run) {
  const starts = [];
  let text = '';
  for (const q of run) {
    if (starts.length) text += '\n\n';
    starts.push(text.length);
    text += q.text;
  }
  return { text, starts };
}

/**
 * Every attachment of `run` in order, a skill chip's place in its row's text moved by where that row now starts. Nothing
 * else points into the text: pictures and pasted text are numbered by the send, from their order.
 */
export function joinAttachments(run, starts) {
  return run.flatMap((q, i) =>
    q.attachments.map((a) => (a.kind === 'skill' && a.textOffset !== undefined ? { ...a, textOffset: a.textOffset + starts[i] } : a)),
  );
}
