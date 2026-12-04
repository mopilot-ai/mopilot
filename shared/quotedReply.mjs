// A message that starts with quotes ("> " lines, each quote ended by a blank line) split into the quotes and the words under them, so the phone and the Mac draw a phone's Reply (#4837) as a quote and not as raw ">" text.

const isQuoteLine = (line) => /^>( |$)/.test(line);

/**
 * The quotes a message starts with, each as its raw "> " lines, and the rest: consecutive quote blocks (separated by blank lines) ended by
 * a blank line or the end of the message. Null when it does not start with a quote, when a quote runs straight into other text, or when the
 * quotes say nothing.
 * @param {string} text
 * @returns {{ blocks: string[], rest: string } | null}
 */
export function quoteBlocks(text) {
  const lines = String(text).split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length && isQuoteLine(lines[i])) {
    const start = i;
    while (i < lines.length && isQuoteLine(lines[i])) i += 1;
    if (i < lines.length && lines[i].trim() !== '') return null;
    blocks.push(lines.slice(start, i).join('\n'));
    while (i < lines.length && lines[i].trim() === '') i += 1; // the blank lines under a quote; another quote may follow them
  }
  if (!blocks.length || blocks.every((b) => !unquote(b).trim())) return null;
  return { blocks, rest: lines.slice(i).join('\n').replace(/^\n+/, '') };
}

const unquote = (block) =>
  block
    .split('\n')
    .map((line) => line.slice(2))
    .join('\n');

/** The words of each quote a message starts with, in order; none when it starts with no quote. @param {string} text */
export const quotedWords = (text) => quoteBlocks(text)?.blocks.map(unquote) ?? [];

/**
 * The quote a message starts with and the rest, or null when it does not start with one. Several quotes are one quote, a blank line between
 * them (a line that begins with ">" and runs straight into other text is not a quote).
 * @param {string} text
 * @returns {{ quote: string, rest: string } | null}
 */
export function splitQuote(text) {
  const found = quoteBlocks(text);
  return found && { quote: found.blocks.map(unquote).join('\n\n'), rest: found.rest };
}

/** A quote's most characters: a whole page is cut with an ellipsis, as a note would be. */
export const QUOTE_MAX = 1500;

/** The words as a Markdown quote ("> " before each line), cut at QUOTE_MAX; empty for nothing but blanks. @param {string} words */
export function quoteOf(words) {
  const text = words.replace(/\r\n?|\u2028/g, '\n').trim();
  if (!text) return '';
  const cut = text.length > QUOTE_MAX ? `${text.slice(0, QUOTE_MAX).trimEnd()}…` : text;
  return cut
    .split('\n')
    .map((line) => (line.trim() ? `> ${line.trimEnd()}` : '>'))
    .join('\n');
}

/**
 * The draft with the quote after the quotes already in it and ahead of what the person typed, under a blank line, so a stack of
 * quotes reads in the order they were taken; the same quote is not added twice.
 * @param {string} draft @param {string} words
 */
export function withQuote(draft, words) {
  const quote = quoteOf(words);
  if (!quote) return draft;
  const found = quoteBlocks(draft);
  if (found) return found.blocks.includes(quote) ? draft : `${[...found.blocks, quote].join('\n\n')}\n\n${found.rest}`;
  return draft.trim() ? `${quote}\n\n${draft}` : `${quote}\n\n`;
}

/** What replying to a whole message quotes: its own words, not the quotes it replied with (its quote when it says nothing else). @param {string} message */
export function ownWords(message) {
  const split = splitQuote(message);
  return split ? split.rest || split.quote : message;
}

/** Text as it reads, without Markdown's marks or spacing: a quote taken from drawn text still finds the source. */
const plain = (/** @type {string} */ text) =>
  text
    .replace(/\]\([^)\n]*\)/g, ']')
    .replace(/[`*_~#>|[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** The words a quote is read back as once sent: what `quoteOf` made of them, without the "> " marks. @param {string} words */
export const asQuoted = (words) => quotedWords(quoteOf(words))[0] ?? '';

/** A quote of a whole message with the line that says whose words it quotes ("You:", "Codex:"). @param {string} author @param {string} words */
export const attributed = (author, words) => `${author}:\n${words}`;

/**
 * Who a quote's first line says it quotes ("You:", or one of `agents` and a colon) and the words under it; `role` is null for a
 * quote that names nobody, as a phone's Reply on a selection sends. @param {string} quote @param {string[]} agents
 */
export function quoteParts(quote, agents) {
  const [first, ...rest] = quote.split('\n');
  const role = first === 'You:' ? 'you' : agents.some((a) => first === `${a}:`) ? 'agent' : null;
  return role && rest.length ? { role, words: rest.join('\n') } : { role: null, words: quote };
}

/** The shortest quote looked for by its words: fewer characters ("ok") match too much to say where they came from. */
const FINDABLE = 12;

/**
 * The index of the message a quote with no recorded source was taken from, or -1: the newest that holds its words, of the role it
 * names first (a quote that names nobody was selected in a reply). Each message is looked at by its own words, so a reply that
 * quoted the same thing is not taken for the source.
 * @param {{ text: string, role: string }[]} messages oldest first @param {string} quote @param {string[]} [agents]
 */
export function findQuoted(messages, quote, agents = []) {
  const { role, words } = quoteParts(quote, agents);
  const needle = plain(words.replace(/…\s*$/, '')).slice(0, 200);
  if (needle.length < FINDABLE) return -1;
  let other = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (!plain(ownWords(messages[i].text)).includes(needle)) continue;
    if (messages[i].role === (role ?? 'agent')) return i;
    if (other < 0) other = i;
  }
  return other;
}
