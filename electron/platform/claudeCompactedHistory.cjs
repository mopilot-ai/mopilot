// The conversation a compaction folded away. The SDK's reader follows a chat back from its newest message and stops at a compact_boundary
// (its parentUuid is null), so a compacted chat read back shows only what came after. The lines before it are still in the file, and given
// those alone the SDK reads the conversation as it stood then: what is shown of it, and in what order, stays the SDK's to say.

const isBoundary = (r) => r?.type === 'system' && r.subtype === 'compact_boundary';

/** The lines of the last messages before a compaction, which it kept: the SDK gives them again after its summary. */
const keptBy = (boundary) => boundary?.compactMetadata?.preservedMessages?.uuids ?? [];

/**
 * A transcript's lines, each once (one written again is where it was first), with where each is, and the compactions among them.
 * @param {any[]} entries
 */
function linesOf(entries) {
  /** @type {any[]} */
  const lines = [];
  /** @type {Map<string, number>} */
  const at = new Map();
  /** @type {number[]} */
  const boundaries = [];
  for (const r of entries) {
    if (typeof r?.uuid === 'string') {
      if (at.has(r.uuid)) continue;
      at.set(r.uuid, lines.length);
    }
    if (isBoundary(r)) boundaries.push(lines.length);
    lines.push(r);
  }
  return { lines, at, boundaries };
}

/**
 * A chat's messages with what its compactions folded away, oldest first: from its start, or from where the lines begin.
 * @param {(entries: any[]) => Promise<any[]>} read the SDK's messages of lines already parsed
 * @param {any[]} entries the lines of a transcript, or of its end, in file order
 * @returns {Promise<any[]>}
 */
async function readUnfolded(read, entries) {
  const newest = await read(entries);
  // the summary is what a compaction leaves; without one nothing was folded away
  if (!newest.some((m) => m.isCompactSummary === true)) return newest;
  const { lines, at, boundaries } = linesOf(entries);
  const lineOf = (uuid) => lines[at.get(uuid) ?? -1];

  /** What the compaction at line `boundary` folded away, as it stood then. */
  const before = async (boundary) => {
    const { logicalParentUuid: last } = lines[boundary];
    // its last message, by its own account, goes last, where the SDK looks for it: lines of a branch left behind, or older ones written
    // late, can lie after it
    const from = (start) => read([...lines.slice(start, boundary).filter((r) => r.uuid !== last && r.parentUuid !== last), lineOf(last)]);
    // from the compaction before the one it follows, since what that one kept is told there. The SDK goes no further back, unless an
    // edit had taken the chat back to before it
    const own = boundaries.findLast((i) => i < boundary) ?? 0;
    const kept = Math.min(own, ...keptBy(lines[own]).map((uuid) => at.get(uuid) ?? own));
    const start = boundaries.findLast((i) => i < kept) ?? 0;
    const told = await from(start);
    return start === 0 || isBoundary(lineOf(told[0]?.uuid)) ? told : from(0);
  };

  const stretches = [newest];
  // each stretch begins at an earlier line than the one after it, whatever the SDK answers: this ends
  for (let past = lines.length; ; ) {
    const first = at.get(stretches[0][0]?.uuid) ?? -1;
    if (first >= past || !isBoundary(lines[first]) || !at.has(lines[first].logicalParentUuid)) return joined(stretches, lineOf);
    past = first;
    stretches.unshift(await before(first));
  }
}

/**
 * The stretches between compactions as one conversation, each message where it was said. Of the messages a compaction kept, one that is
 * not given again among the others was taken back since (an earlier message was edited): it goes.
 * @param {any[][]} stretches oldest first @param {(uuid: string) => any} lineOf
 */
function joined(stretches, lineOf) {
  /** the message a line is given as: a prompt typed while Claude worked has a uuid of its own */
  const messageOf = (uuid) => lineOf(uuid)?.attachment?.source_uuid ?? uuid;
  const seen = new Set();
  return stretches.flatMap((told, i) => {
    const after = new Set(stretches[i + 1]?.map((m) => m.uuid));
    const kept = keptBy(lineOf(stretches[i + 1]?.[0]?.uuid)).map(messageOf);
    // lines that begin late may lack one of them, and the SDK then gives none again
    const gone = new Set(kept.some((uuid) => after.has(uuid)) ? kept.filter((uuid) => !after.has(uuid)) : []);
    return told.filter((m) => !gone.has(m.uuid) && !seen.has(m.uuid) && seen.add(m.uuid));
  });
}

/**
 * A session store of lines already read, for the SDK to read a session from: it holds them and takes no writes (the SDK appends only
 * when it runs a session, which a read does not).
 * @param {any[]} entries
 */
const entriesStore = (entries) => ({ append: async () => undefined, load: async () => entries });

/**
 * The SDK's messages of lines already parsed, with what their compactions folded away.
 * @param {{ getSessionMessages: Function }} sdk @param {string} sessionId @param {any[]} entries
 */
const conversationOf = (sdk, sessionId, entries) =>
  readUnfolded((lines) => sdk.getSessionMessages(sessionId, { includeSystemMessages: true, sessionStore: entriesStore(lines) }), entries);

module.exports = { conversationOf, entriesStore };
