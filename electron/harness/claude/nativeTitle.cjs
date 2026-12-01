// The title of a Claude Code session started outside MoPilot (#5576, Phase 4): its first user prompt, read from the head of its transcript and nothing past it (R2: no content of a native session beyond what its row needs), with the folder that prompt was typed in.
const { fs } = require('../../platform/ports/fs.cjs');

/** How much of a transcript's head is read in all, and per read: a first prompt is near the start, and past this the session is untitled. */
const HEAD_MAX = 64 * 1024;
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
 * Reads a transcript from its start, in pieces of at most CHUNK bytes, until the line with the first user prompt is whole (never past HEAD_MAX): the rest of the last piece is read from disk but never decoded or parsed. A link, a pipe or anything but a plain file is not opened for reading.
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
    while (prompt === undefined && !done && offset < HEAD_MAX) {
      const buffer = Buffer.alloc(Math.min(CHUNK, HEAD_MAX - offset));
      const { bytesRead } = await fh.read(buffer, 0, buffer.length, offset);
      // the end of the file ends its last line
      if (bytesRead === 0) {
        take(Buffer.concat(pending).toString('utf8'));
        break;
      }
      offset += bytesRead;
      const piece = buffer.subarray(0, bytesRead);
      let start = 0;
      for (let end = piece.indexOf(NEWLINE); end !== -1 && prompt === undefined && !done; end = piece.indexOf(NEWLINE, start)) {
        take(Buffer.concat([...pending, piece.subarray(start, end)]).toString('utf8'));
        pending = [];
        start = end + 1;
      }
      pending.push(piece.subarray(start));
    }
    const title = prompt ?? bare;
    if (title !== undefined) return { title: bounded(title), ...(folder ? { folder } : {}) };
    return parsed ? (folder ? { folder } : {}) : null;
  } finally {
    await fh.close();
  }
}

/** @param {string} text */
const bounded = (text) => (text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX).trim()}…` : text);

module.exports = { headTitle, promptOf, NOT_A_PROMPT, HEAD_MAX, CHUNK, TITLE_MAX };
