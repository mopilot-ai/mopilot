// The title of a Claude Code session started outside MoPilot (#5576, Phase 4): its first user prompt, read from the head of its transcript and nothing past it (R2: no content of a native session beyond what its row needs), with the folder that prompt was typed in.
const { fs } = require('../../platform/ports/fs.cjs');

/** How much of a transcript's head is decoded in whole lines before the line that may hold the first prompt (not counting skipped attachment lines): a first prompt is near the start. */
const HEAD_MAX = 64 * 1024;
/** How long one line may be to be decoded: a first prompt can carry pasted images, but a longer line leaves the session untitled. */
const LINE_MAX = 1024 * 1024;
/** How many bytes of whole `attachment` lines (pasted files, images, instructions the CLI writes before the first prompt) are read past unparsed and undecoded, in all: past this the session is untitled, and nothing more is read. */
const SKIP_MAX = 1024 * 1024;
/** How much of a line's start tells an attachment line apart. */
const LINE_HEAD = 256;
/**
 * A line the CLI wrote for an attachment, told by its leading bytes alone: its `attachment` key before its payload (`{"parentUuid":...,"isSidechain":...,"attachment":{...`), or its `type` among the first scalar keys. A person's prompt has no such start, so one is never skipped, and an attachment is never a prompt.
 */
const ATTACHMENT_LINE =
  /^\{(?:"parentUuid":(?:null|"[^"]{0,64}"),"isSidechain":(?:true|false),"attachment":\{|[^{}]{0,200}"type":"attachment")/;
const CHUNK = 8 * 1024;
const NEWLINE = 0x0a;
/** How long a title is. */
const TITLE_MAX = 200;
/**
 * A text the Claude CLI itself writes into a user turn (a command's output or caveat, a shell escape, a hook's or a reminder's note, a background task's notification, a memory note, an interruption) is not a prompt: only these wrappers, the ones the CLI writes, so a prompt that merely starts like a tag (`<div> why…`) is still the prompt.
 */
const NOT_A_PROMPT =
  /^(?:<(?:system-reminder|local-command-(?:stdout|stderr|caveat)|bash-(?:input|stdout|stderr)|task-notification|user-memory-input|user-prompt-submit-hook|command-message|command-args)>|\[Request interrupted by user[^\]]*\]|Stop hook feedback:)/;
/**
 * An answer's line, told without parsing it: its `type` written before its message, or its message's first key (an answer's message starts with its model, its id, its diagnostics or `"role":"assistant"`; a person's with its role or its content), in whichever order the line's own keys come. A key inside a string is escaped, so it never matches. No title is ever taken from past an answer, and an answer is never parsed.
 * @param {string} line
 */
const ANSWER_KEYS = new Set(['model', 'id', 'diagnostics']);
const isAnswer = (line) => {
  if (/^\{[^{]*"type":"assistant"/.test(line)) return true;
  const first = /"message":\{"(\w+)"(?::"(\w+)")?/.exec(line);
  return !!first && (ANSWER_KEYS.has(first[1]) || (first[1] === 'role' && first[2] === 'assistant'));
};
const COMMAND = /<command-name>(.*?)<\/command-name>/;
const ARGS = /<command-args>(.*?)<\/command-args>/;
/** Never follow a link, never wait on a pipe. */
const OPEN_FLAGS = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;

/**
 * The prompt a transcript line holds, if it is a person's first words: a user entry that is not a note of the CLI's (meta, a compaction summary, a tool's result), its text with lines joined; a slash command is named by its command, and one typed without arguments (`/clear`) is `bare`: a later prompt names the session better.
 * @param {any} entry
 * @returns {{ text: string, bare?: true } | undefined}
 */
function promptOf(entry) {
  if (!entry || typeof entry !== 'object' || entry.type !== 'user' || entry.isMeta === true || entry.isCompactSummary === true) return;
  const content = entry.message?.content;
  /** @type {string[]} */
  const texts = [];
  if (typeof content === 'string') texts.push(content);
  else if (Array.isArray(content))
    for (const part of content) {
      if (part?.type === 'tool_result') return;
      if (part?.type === 'text' && typeof part.text === 'string') texts.push(part.text);
    }
  for (const raw of texts) {
    const text = raw.replaceAll('\n', ' ').trim();
    if (!text) continue;
    const command = COMMAND.exec(text);
    if (command) return ARGS.exec(text)?.[1].trim() ? { text: command[1] } : { text: command[1], bare: true };
    if (NOT_A_PROMPT.test(text)) continue;
    return { text };
  }
}

/**
 * Reads a transcript from its start, in pieces of at most CHUNK bytes, until the line with the first user prompt is whole (a line starts to be decoded only while less than HEAD_MAX bytes of lines were, and is decoded only up to LINE_MAX; up to SKIP_MAX bytes of attachment lines are read past unparsed and undecoded): the rest of the last piece is read from disk but never decoded or parsed. When either cap is reached before a prompt, the session has no title (untitled), never a partial one. A link, a pipe or anything but a plain file is not opened for reading.
 * @param {string} file
 * @param {{ open?: typeof fs.promises.open }} [o] a test's
 * @returns {Promise<{ title?: string, folder?: string } | null>} null: not a transcript this reader knows (nothing in its head parses)
 */
async function headTitle(file, { open = fs.promises.open } = {}) {
  const fh = await open(file, OPEN_FLAGS);
  try {
    if (!(await fh.stat()).isFile()) return null;
    let offset = 0;
    let parsed = false;
    /** @type {string | undefined} */
    let folder;
    /** @type {string | undefined} */
    let prompt;
    /** @type {string | undefined} the first command typed without arguments: the title only when no prompt follows it before an answer */
    let bare;
    // an assistant line ends the read: the first prompt comes before any answer, and nothing an answer says is ever parsed
    let done = false;
    /** @param {string} line */
    const take = (line) => {
      if (isAnswer(line)) {
        parsed = true;
        done = true;
        return;
      }
      /** @type {any} */
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        return;
      }
      parsed = true;
      if (entry?.type === 'assistant') {
        done = true;
        return;
      }
      if (typeof entry?.cwd === 'string') folder = entry.cwd;
      const found = promptOf(entry);
      if (found?.bare) bare ??= found.text;
      else prompt = found?.text;
    };
    // bytes of the line being read, from earlier pieces: a line is decoded only when whole, and nothing after the line that ends the read is decoded or parsed
    /** @type {Buffer[]} */
    let pending = [];
    let pendingLength = 0;
    /** Whether the line being read was told apart (its leading bytes seen). */
    let told = false;
    /** Whether the line being read is an attachment line: its bytes are counted, never kept. */
    let skipping = false;
    let skipped = 0;
    /** Bytes of whole lines decoded so far. */
    let kept = 0;
    /** A cap was reached before a prompt: nothing more is read. */
    let capped = false;
    /** The line being read, its leading bytes seen: an attachment line is counted as skipped and its kept bytes dropped. */
    const tell = () => {
      told = true;
      if (!ATTACHMENT_LINE.test(Buffer.concat(pending).subarray(0, LINE_HEAD).toString('latin1'))) return;
      skipped += pendingLength;
      skipping = true;
      pending = [];
      pendingLength = 0;
    };
    /** @param {Buffer} segment @param {boolean} ended whether a newline ends it */
    const feed = (segment, ended) => {
      if (skipping) {
        skipped += segment.length;
      } else {
        pending.push(segment);
        pendingLength += segment.length;
        if (!told && (ended || pendingLength >= LINE_HEAD)) tell();
        if (!skipping && (pendingLength > LINE_MAX || (told && kept >= HEAD_MAX))) capped = true;
      }
      if (skipped >= SKIP_MAX || capped) {
        capped = true;
        return;
      }
      if (!ended) return;
      if (!skipping) {
        kept += pendingLength;
        take(Buffer.concat(pending).toString('utf8'));
      }
      pending = [];
      pendingLength = 0;
      told = false;
      skipping = false;
    };
    // a cap ends the read: the line being read is dropped, and nothing after it is read
    while (prompt === undefined && !done && !capped) {
      const buffer = Buffer.alloc(CHUNK);
      const { bytesRead } = await fh.read(buffer, 0, buffer.length, offset);
      // the end of the file ends its last line
      if (bytesRead === 0) {
        if (!told) tell();
        if (!skipping && kept < HEAD_MAX) take(Buffer.concat(pending).toString('utf8'));
        break;
      }
      offset += bytesRead;
      const piece = buffer.subarray(0, bytesRead);
      let start = 0;
      for (let end = piece.indexOf(NEWLINE); end !== -1 && prompt === undefined && !done && !capped; end = piece.indexOf(NEWLINE, start)) {
        feed(piece.subarray(start, end), true);
        start = end + 1;
      }
      if (prompt === undefined && !done && !capped) feed(piece.subarray(start), false);
    }
    const title = prompt ?? (capped ? undefined : bare);
    if (title !== undefined) return { title: bounded(title), ...(folder ? { folder } : {}) };
    return parsed ? (folder ? { folder } : {}) : null;
  } finally {
    await fh.close();
  }
}

/** @param {string} text */
const bounded = (text) => (text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX).trim()}…` : text);

module.exports = { headTitle, promptOf, NOT_A_PROMPT, HEAD_MAX, LINE_MAX, SKIP_MAX, CHUNK, TITLE_MAX };
