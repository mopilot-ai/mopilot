// Reading a Claude Code session's turns from its transcript file: the SDK's messages plus what its reader drops, handed to the
// core, which replays them and holds the turns. Runs on a worker thread (electron/platform/claudeTurnsWorker.cjs) so a long
// chat is not parsed on the main thread, and in-process when no worker is wired (tests, a worker that failed). Both paths run
// this one code. What comes back is a read's id; main cuts its pages, in one step of its own (`historyPage`).
const { redactor } = require('../../shared/secretRedact.cjs');
const fs = require('node:fs');
const fsp = fs.promises;
const { core, requiredCore } = require('./core.cjs');
const { openHistory, releaseHistory, allTurns } = require('./claudeHistory.cjs');
const { proseTurns } = require('../../shared/assistantReplies.mjs');
const { endTurnLines, endTurnUuidsOf, withEndTurns } = require('./claudeEndTurnLines.cjs');
const { readHookRecords, hookRecordsOf, withHookNotices } = require('./claudeTranscriptNotices.cjs');
const { prefixUnits } = require('../../shared/textPrefix.mjs');
const { conversationOf } = require('./claudeCompactedHistory.cjs');
const { eachRecord, eachLineOf, visitLine, holdsText, NEWLINE } = require('./claudeTranscriptLines.cjs');

/**
 * The largest transcript read as it is. The SDK's reader takes many times a file's size (one of 2.4 GB took more than 20 GB), in a process
 * that holds a few: a chat that large, opened on a phone, ended the app. Of a larger one, a reader that shows the chat gets this much of its
 * end, and one that needs every turn gets them all with what the tools printed cut short (everyEntries).
 */
const WHOLE_MAX = 256 * 1024 * 1024;

/**
 * Whether lines of a transcript's end hold a background task's notification whose launching call (the tool use it names) lies before
 * them. The core reads a notification against the call that launched the task, and without it names the task by guess (a shell
 * task for an agent, a task that finished for one that was stopped): such an end is not read as the whole read would read it.
 * @param {any[]} entries
 */
function launchesLost(entries) {
  const launched = new Set();
  const named = [];
  for (const entry of entries) {
    const content = entry?.message?.content;
    if (entry?.type === 'assistant' && Array.isArray(content))
      for (const block of content) if (block?.type === 'tool_use' && typeof block.id === 'string') launched.add(block.id);
    if (entry?.type === 'system' && entry.subtype === 'task_notification' && typeof entry.tool_use_id === 'string')
      named.push(entry.tool_use_id);
    if (entry?.type !== 'user') continue;
    const text =
      typeof content === 'string' ? content : Array.isArray(content) ? content.map((b) => (b?.type === 'text' ? b.text : '')).join('') : '';
    if (text.includes('<task-notification'))
      for (const found of text.matchAll(/<tool-use-id>([^<]+)<\/tool-use-id>/g)) named.push(found[1]);
  }
  return named.some((id) => !launched.has(id));
}

/** A line of a transcript's end longer than this has its tool results clipped to `RESULT_CLIP` characters each: a read of the end wants the rows, not megabytes of output. */
const CLIP_LINE = 256 * 1024;
const RESULT_CLIP = 32 * 1024;

/** What is kept of each text a tool was given or printed before the last `LATE` bytes of a transcript too large to be read as it is. */
const EARLY_CLIP = 2 * 1024;
const LATE = 64 * 1024 * 1024;

/** Where a clip goes back to: a word cut in two could be half of a saved secret, which nothing knows any more. */
const CLIP_WORD = 512;

/** The first `max` characters of `value`, up to the last whole word when that is near. */
function clipped(value, max) {
  const start = prefixUnits(value, max);
  const word = Math.max(start.lastIndexOf(' '), start.lastIndexOf('\n'));
  return word > start.length - CLIP_WORD ? start.slice(0, word) : start;
}

/** `value` with every string longer than `max` cut and marked (objects and arrays are walked, in place). */
function clipStrings(value, max) {
  if (typeof value === 'string') {
    if (value.length <= max) return value;
    const start = clipped(value, max);
    // a copy: a slice would hold on to the whole string it was cut from
    return Buffer.from(`${start}\n… ${value.length - start.length} more characters not read`).toString();
  }
  if (Array.isArray(value)) return value.map((item) => clipStrings(item, max));
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) value[key] = clipStrings(value[key], max);
  }
  return value;
}

/** `value` with every picture in it (an image block, wherever it lies) said rather than held. */
function withoutPictures(value) {
  if (Array.isArray(value)) return value.map(withoutPictures);
  if (!value || typeof value !== 'object') return value;
  if (value.type === 'image') return { type: 'text', text: '[Picture not loaded]' };
  for (const key of Object.keys(value)) value[key] = withoutPictures(value[key]);
  return value;
}

/** The tool results of a long line's record clipped, in whatever shape the CLI keeps them (the message's `tool_result` blocks, and `toolUseResult`). */
function clipResults(record) {
  const blocks = record?.message?.content;
  if (Array.isArray(blocks))
    for (const block of blocks) if (block?.type === 'tool_result') block.content = clipStrings(block.content, RESULT_CLIP);
  if (record && 'toolUseResult' in record) record.toolUseResult = clipStrings(record.toolUseResult, RESULT_CLIP);
  return record;
}

/** A record from early in a transcript too large to be read as it is: the prompts and the replies stay, and what only takes room goes. */
function slimmed(record) {
  if (record.message && Array.isArray(record.message.content))
    record.message.content = withoutPictures(record.message.content).map((/** @type {any} */ block) =>
      block?.type === 'tool_result' || block?.type === 'tool_use' ? clipStrings(block, EARLY_CLIP) : block,
    );
  if ('toolUseResult' in record) record.toolUseResult = clipStrings(withoutPictures(record.toolUseResult), EARLY_CLIP);
  return record;
}

/**
 * Every record of a transcript too large to be read as it is, for a reader that needs every turn (a harness switch, the parts of a
 * switched chat, another chat's agent): its turns are all there, with what the tools printed cut short but at the end.
 * @param {string} file @param {number} late how much of its end is left as it is
 */
async function everyEntries(file, late) {
  const { size } = await fsp.stat(file);
  /** @type {any[]} */
  const entries = [];
  await eachRecord(file, (record, from) => void entries.push(from < size - late ? slimmed(record) : record));
  return entries;
}

/** The messages from the first one that starts a turn: where a transcript's end begins inside a turn, the rest of that turn is left out. */
function fromPrompt(messages) {
  const starts = (/** @type {any} */ m) => {
    const content = m.message?.content;
    const said = typeof content === 'string' || (Array.isArray(content) && content.some((block) => block?.type !== 'tool_result'));
    return m.type === 'user' && !m.is_meta && !m.isCompactSummary && said;
  };
  return messages.slice(Math.max(0, messages.findIndex(starts)));
}

/** How far from a transcript's end its last line copied by a fork is looked for. */
const FORK_LEAF_TAIL = 256 * 1024;

const LEFT_OUT = 'earlier-messages-left-out';
/**
 * What a reader is given of a transcript (readWhole). One read only at its end begins with a line, in the shape of Claude Code's own
 * notices, that says so: the chat does not start there.
 */
const opened = ({ messages, whole }) =>
  whole
    ? messages
    : [
        {
          type: 'system',
          subtype: 'informational',
          level: 'notice',
          uuid: LEFT_OUT,
          timestamp: messages[0]?.timestamp,
          content: "Earlier messages aren't shown. This chat is too large to load whole.",
        },
        ...messages,
      ];
/** Whether these turns begin with that line. @param {any[]} turns */
const startsLate = (turns) => turns[0]?.id === `notice-${LEFT_OUT}`;

/** What identifies a transcript's bytes: a cached read is good while all of it holds. */
const fingerprint = (st) => `${st.ino}:${st.size}:${st.mtimeMs}`;

/** Most transcripts and bytes the reads kept across calls may hold, as Claude desktop's weighted LRU does. */
const CACHE_MAX_ENTRIES = 8;
const CACHE_MAX_BYTES = 200 * 1024 * 1024;

/**
 * Reads kept by session, newest use last: switching back to a chat whose file did not change (or paging back through it)
 * parses nothing. Weighted by the file's size, which what the core holds of it follows closely. A read that leaves is let go
 * of (`release`); a page asked of one that just left is read again.
 * @param {number} [maxEntries] @param {number} [maxBytes] @param {(id: number) => void} [release]
 */
function createReadCache(maxEntries = CACHE_MAX_ENTRIES, maxBytes = CACHE_MAX_BYTES, release = releaseHistory) {
  /** @type {Map<string, { key: string, bytes: number, read: number }>} */
  const entries = new Map();
  let total = 0;
  return {
    get(id, key) {
      const hit = entries.get(id);
      if (!hit || hit.key !== key) return null;
      entries.delete(id);
      entries.set(id, hit);
      return hit.read;
    },
    set(id, key, bytes, read) {
      const old = entries.get(id);
      if (old) {
        total -= old.bytes;
        release(old.read);
      }
      entries.delete(id);
      entries.set(id, { key, bytes, read });
      total += bytes;
      // the least recently used go first, but never the entry just stored
      for (const [k, v] of entries) {
        if (entries.size <= 1 || (entries.size <= maxEntries && total <= maxBytes)) break;
        entries.delete(k);
        total -= v.bytes;
        release(v.read);
      }
    },
    get size() {
      return entries.size;
    },
  };
}

/**
 * The readers of one transcript, reporting the failures they ignore on purpose through `noteIgnored` (main passes
 * electron/ignored.cjs, the worker thread its own console reporter).
 * `labeled(name, fn)` times a synchronous step for main's stall logger (electron/perf/stalls.cjs); the worker runs it plain.
 * `threadCore` is this thread's own load of the Rust core (the worker loads its own). `wholeMax`, `late`: the sizes above (tests).
 * @param {{ noteIgnored: (what: string, error: unknown, expected?: string[]) => void, labeled?: <T>(name: string, fn: () => T) => T, threadCore?: () => any, wholeMax?: number, late?: number }} o
 */
function createTranscriptReader({ noteIgnored, labeled = (_name, fn) => fn(), threadCore = core, wholeMax = WHOLE_MAX, late = LATE }) {
  /** Closes a read-only file handle on every path, so a failed read does not leak it; a failed close loses nothing, so it is recorded rather than thrown. */
  async function closeQuietly(handle) {
    try {
      await handle.close();
    } catch (error) {
      noteIgnored('close a Claude Code transcript', error);
    }
  }

  /** The last `max` bytes of a file as text, read without blocking the main process. */
  async function readTail(file, max) {
    const handle = await fsp.open(file, 'r');
    try {
      const size = (await handle.stat()).size;
      const len = Math.min(size, max);
      const buf = Buffer.allocUnsafe(len);
      const { bytesRead } = await handle.read(buf, 0, len, size - len);
      return buf.toString('utf8', 0, bytesRead);
    } finally {
      await closeQuietly(handle);
    }
  }

  /**
   * The uuid of the last message a fork copied (a line with `forkedFrom`), or null. The SDK's forkSession stamps that copy
   * with the time of the fork and its reader drops `forkedFrom`, so the window could not tell (#1941). A fork's copies
   * never change, so a session's answer is kept; one past FORK_LEAF_TAIL from the end is not found.
   * @type {Map<string, string | null>}
   */
  const forkLeaves = new Map();
  async function forkLeafOf(sessionId, file) {
    if (forkLeaves.has(sessionId)) return forkLeaves.get(sessionId) ?? null;
    const tail = file
      ? await readTail(file, FORK_LEAF_TAIL).catch((error) => (noteIgnored("read a Claude Code transcript's end", error), ''))
      : '';
    const lines = tail.split('\n');
    let leaf = null;
    for (let i = lines.length - 1; i >= 0 && !leaf; i--)
      if (lines[i].includes('"forkedFrom"'))
        try {
          leaf = JSON.parse(lines[i]).uuid ?? null;
        } catch (error) {
          // a line cut by the tail's start, or one the CLI is still writing: the next one up is read
          noteIgnored("read a line of a Claude Code fork's transcript", error);
        }
    forkLeaves.set(sessionId, leaf);
    return leaf;
  }

  /** Whether the conversation is cut at a message that is not among these: an edited one not yet sent again, further back than they go. */
  const cutEarlier = (messages, resumeAt) => {
    const cutoff = typeof resumeAt === 'function' ? resumeAt() : resumeAt;
    return !!cutoff && !messages.some((m) => m.uuid === cutoff);
  };

  /**
   * A session's transcript as the window reads it: the SDK's messages, what a compaction folded away put back before
   * them, hook notices and error types restored, the fork's last copy and end-turn tool results marked again, and the
   * conversation cut at an edited message not yet sent again (`resumeAt`). Of a transcript too large to be read as it is (WHOLE_MAX)
   * these are the messages of its end, and `whole` is false; or, for a reader that needs `every` turn, all of them (everyEntries).
   * @param {{ getSessionMessages: Function }} sdk
   * @param {string | null} file where the transcript is
   * @param {string} sessionId
   * @param {string | undefined | (() => string | undefined)} resumeAt a function is asked once every read has settled
   * @param {boolean} [every]
   * @returns {Promise<{ messages: any[], whole: boolean }>}
   */
  async function readWhole(sdk, file, sessionId, resumeAt, every = false) {
    if (file && (await sizeOf(file)) > wholeMax) {
      if (!every) {
        const { entries } = await tailEntries(file, wholeMax, false);
        const messages = fromPrompt(await readEnd(sdk, entries, file, sessionId, resumeAt));
        if (!cutEarlier(messages, resumeAt)) return { messages, whole: false };
      }
      return { messages: await readEnd(sdk, await everyEntries(file, late), file, sessionId, resumeAt), whole: true };
    }
    // in one pass: the SDK's own read of the file is one of three, the others for what that one drops. Its store option is alpha, so
    // a failure there is answered with those, and with nothing from before the last compaction
    if (file)
      try {
        return { messages: await readEnd(sdk, await everyEntries(file, Infinity), file, sessionId, resumeAt), whole: true };
      } catch (error) {
        noteIgnored('read a Claude Code transcript in one pass', error, ['ENOENT']);
      }
    const read = await sdk.getSessionMessages(sessionId, { includeSystemMessages: true });
    const records = await readHookRecords(file);
    const leaf = await forkLeafOf(sessionId, file);
    const endTurns = file ? await endTurnLines(file, noteIgnored) : new Set();
    return { messages: assemble(read, { records, leaf, endTurns, resumeAt }), whole: true };
  }

  /** How large a transcript is; one that is gone is left to the reads after this to say so. */
  const sizeOf = (/** @type {string} */ file) =>
    fsp.stat(file).then(
      (st) => st.size,
      (error) => (noteIgnored('stat a Claude Code transcript', error, ['ENOENT']), 0),
    );

  /** What `readWhole` gives of a transcript, for a reader that has no use for how much of it that is. */
  const readMessages = async (sdk, file, sessionId, resumeAt, every) => (await readWhole(sdk, file, sessionId, resumeAt, every)).messages;

  /**
   * The messages of lines already parsed, a transcript's end, as a whole read gives them: the SDK reads only those lines (through a
   * session store that holds them), and what their compactions folded away goes back as far as they reach.
   */
  async function readEnd(sdk, entries, file, sessionId, resumeAt) {
    const read = await conversationOf(sdk, sessionId, entries);
    const leaf = await forkLeafOf(sessionId, file);
    return assemble(read, { records: hookRecordsOf(entries), leaf, endTurns: endTurnUuidsOf(entries), resumeAt });
  }

  /**
   * What readMessages makes of the SDK's messages once its reads are in: hook notices and error types restored, the conversation
   * cut at an edited message not yet sent again (`resumeAt`), the fork's last copy and end-turn tool results marked again.
   */
  function assemble(sdkMessages, { records, leaf, endTurns, resumeAt }) {
    // an edited message not yet sent again: the conversation goes on from just before it, so what followed
    // (the old reply) stays hidden however the chat is read again (a watcher's refresh, the chat coming back)
    const cutoff = typeof resumeAt === 'function' ? resumeAt() : resumeAt;
    const all = labeled('claude.messages.merge', () => withHookNotices(sdkMessages, records, cutoff));
    const end = cutoff ? all.findIndex((m) => m.uuid === cutoff) : -1;
    const kept = end < 0 ? all : all.slice(0, end + 1);
    // the fork's last copy is marked again, so its turn isn't timed by the fork (core/crates/translate)
    const marked = leaf ? kept.map((m) => (m.uuid === leaf ? { ...m, forkedFrom: true } : m)) : kept;
    // and a tool result that ended its turn (a wrap-up box) keeps its end-turn flag, which the SDK's reader drops
    return labeled('claude.messages.endTurns', () => withEndTurns(marked, endTurns));
  }

  /**
   * The lines of a transcript's last `maxBytes`, parsed: whole lines only (a window that starts inside a line leaves it out). `whole`
   * says the file is no larger than that, and then none are given: it is read whole instead.
   * @param {string} file @param {number} maxBytes @param {boolean} [clip] whether what the tools printed is clipped in the longest lines
   */
  async function tailEntries(file, maxBytes, clip = true) {
    const handle = await fsp.open(file, 'r');
    try {
      const { size } = await handle.stat();
      /** @type {any[]} */
      const entries = [];
      if (size <= maxBytes) return { entries, whole: true };
      const buf = Buffer.allocUnsafe(maxBytes);
      const { bytesRead } = await handle.read(buf, 0, maxBytes, size - maxBytes);
      const read = buf.subarray(0, bytesRead);
      const lines = read.subarray(read.indexOf(NEWLINE) + 1);
      const keep = (/** @type {any} */ record, /** @type {number} */ length) =>
        void entries.push(clip && length > CLIP_LINE ? clipResults(record) : record);
      // a line at a time off the bytes: the text of them all would be held beside what it parses to. One the CLI is still writing does
      // not parse, and is left out until it is whole
      visitLine(lines, eachLineOf(lines, keep), lines.length, keep);
      return { entries, whole: false };
    } finally {
      await closeQuietly(handle);
    }
  }

  /**
   * The messages of a transcript's last `bytes`, as readMessages gives them for that end of the file: the cost is the window's, not
   * the file's. `whole` says the messages are the whole conversation: a file that fits the window, or a read that fell back to the
   * whole one (the SDK's store option is alpha, so a failure there is answered with the full read, as is a transcript that cannot be
   * read at its end). `dangling` says the end holds a background task's notification whose launch lies before it (launchesLost): a
   * reader that wants the turns as the whole read has them reads a larger end.
   * @param {{ getSessionMessages: Function }} sdk
   * @param {string | null} file @param {string} sessionId
   * @param {string | undefined | (() => string | undefined)} resumeAt
   * @param {{ bytes: number }} window Infinity: as much as is read of any transcript (readWhole)
   * @returns {Promise<{ messages: any[], whole: boolean, dangling: boolean }>}
   */
  async function readRecentMessages(sdk, file, sessionId, resumeAt, { bytes }) {
    const full = async () => ({ ...(await readWhole(sdk, file, sessionId, resumeAt)), dangling: false });
    if (!file || bytes >= wholeMax) return full();
    let tail;
    try {
      tail = await tailEntries(file, bytes);
    } catch (error) {
      noteIgnored('read the end of a Claude Code transcript', error);
      return full();
    }
    if (tail.whole) return full();
    let messages;
    try {
      messages = await readEnd(sdk, tail.entries, file, sessionId, resumeAt);
    } catch (error) {
      noteIgnored('read the end of a Claude Code transcript through the SDK', error);
      return full();
    }
    // an edited message not yet sent again cuts the conversation where it is: one before the end read leaves what followed it in
    // (the whole read hides it), so the whole read answers
    if (cutEarlier(messages, resumeAt)) return full();
    return { messages, whole: false, dangling: launchesLost(tail.entries) };
  }

  /**
   * The core's read of what `messages` hold.
   * @param {any[]} messages @param {string} chatId @param {string} cwd @param {string} sessionId
   */
  const readInCore = (messages, chatId, cwd, sessionId) => {
    // a worker whose own load failed says so, and its asker reads in main, through main's core: there is no JS copy
    try {
      requiredCore(threadCore());
    } catch (error) {
      throw Object.assign(new Error('this thread could not load the Rust core', { cause: error }), { code: 'CORE_UNAVAILABLE' });
    }
    return openHistory(messages, chatId, cwd, { key: sessionId, step: (run) => labeled('claude.buildTurns', run), ignored: noteIgnored });
  };

  /**
   * One request for a chat's turns: a read in the core (from `cache`, when one is given, while the file is as it was), for its
   * asker to cut pages from. `kept` says the cache holds it; an asker lets go of a read that isn't. `uncached` is for a read that
   * must last or that the cache failed: it neither takes a kept read nor pushes one out.
   * @param {{ sdk: { getSessionMessages: Function }, cache?: ReturnType<typeof createReadCache> }} deps
   * @param {{ sessionId: string, file: string | null, resumeAt?: string | (() => string | undefined), chatId: string, cwd: string, replies?: boolean, uncached?: boolean, every?: boolean, recent?: { bytes: number } }} req
   *   every: the asker needs every turn, of the largest transcript too (readWhole);
   *   recent: only the end of the transcript is read (readRecentMessages), never kept; the answer's `whole` says it is the whole chat, and `dangling` that a background task's launch lies before it
   * @returns {Promise<{ read: number, kept: boolean, whole?: boolean, dangling?: boolean } | any[]>}
   */
  async function readTurnPage({ sdk, cache: kept }, req) {
    const { sessionId, file, resumeAt, chatId, cwd } = req;
    const cache = req.uncached ? null : kept;
    // a reader of prose only (every turn stays, so a switched chat's segments still slice; those of the end alone say so, startsLate): its read is never kept, so a long chat's turns do not push the open chat's out of the cache
    if (req.replies) {
      const read = await readInCore(opened(await readWhole(sdk, file, sessionId, resumeAt)), sessionId, cwd, sessionId);
      try {
        return proseTurns(await allTurns(read));
      } finally {
        releaseHistory(read);
      }
    }
    if (req.recent) {
      const { messages, whole, dangling } = await readRecentMessages(sdk, file, sessionId, resumeAt, req.recent);
      return { read: await readInCore(messages, chatId, cwd, sessionId), kept: false, whole, dangling };
    }
    /** @type {import('node:fs').Stats | null} */
    let st = null;
    if (file && cache)
      try {
        st = await fsp.stat(file);
      } catch (error) {
        noteIgnored('stat a Claude Code transcript', error, ['ENOENT']);
      }
    // the key is taken before the read: a file that grows meanwhile only makes the next call read again
    const every = req.every === true && !!st && st.size > wholeMax ? 'every' : '';
    const key = st && typeof resumeAt !== 'function' ? `${chatId}|${cwd}|${fingerprint(st)}|${resumeAt ?? ''}|${every}` : null;
    const hit = key && cache ? cache.get(sessionId, key) : null;
    if (hit) return { read: hit, kept: true };
    const read = await readInCore(opened(await readWhole(sdk, file, sessionId, resumeAt, req.every)), chatId, cwd, sessionId);
    if (!key || !st || !cache) return { read, kept: false };
    cache.set(sessionId, key, st.size, read);
    return { read, kept: true };
  }

  // what a transcript holds of a saved secret reads as its name and dots
  const clean =
    (read) =>
    async (...args) =>
      redactor.value(await read(...args));
  return {
    readMessages: clean(readMessages),
    readRecentMessages,
    readTurnPage,
    readTail: clean(readTail),
    holdsText,
    closeQuietly,
    forkLeafOf,
  };
}

module.exports = {
  createTranscriptReader,
  createReadCache,
  launchesLost,
  startsLate,
  WHOLE_MAX,
  FORK_LEAF_TAIL,
  CACHE_MAX_ENTRIES,
  CACHE_MAX_BYTES,
};
