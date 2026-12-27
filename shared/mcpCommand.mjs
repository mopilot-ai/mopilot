// How an MCP server's command is written and read: the one line shown for review (and checked by main before a server runs), and a typed line split back into a command and arguments the way a shell would, quotes included, with nothing expanded.

const PLAIN = /^[\w@%+=:,./-]+$/;
/** One word as a shell would need it written. */
export const quoteWord = (/** @type {string} */ s) => (PLAIN.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** The line a launch runs, or the address it connects to. @param {{ type: string, command?: string, args?: string[], url?: string }} launch */
export function commandLine(launch) {
  return launch.type === 'stdio' ? [launch.command ?? '', ...(launch.args ?? [])].map(quoteWord).join(' ') : String(launch.url ?? '');
}

/**
 * Splits a typed line into words: spaces separate, single and double quotes group (a backslash escapes in double quotes
 * and outside quotes), and nothing is expanded. A quote left open is not a line.
 * @param {string} line @returns {string[] | null}
 */
export function splitCommandLine(line) {
  /** @type {string[]} */
  const words = [];
  let word = null;
  let quoteChar = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoteChar === "'") {
      if (c === "'") quoteChar = '';
      else word += c;
    } else if (quoteChar === '"') {
      if (c === '"') quoteChar = '';
      else if (c === '\\' && i + 1 < line.length) word += line[++i];
      else word += c;
    } else if (c === "'" || c === '"') {
      quoteChar = c;
      word ??= '';
    } else if (c === '\\' && i + 1 < line.length) {
      word = (word ?? '') + line[++i];
    } else if (/\s/.test(c)) {
      if (word !== null) words.push(word);
      word = null;
    } else word = (word ?? '') + c;
  }
  if (quoteChar) return null;
  if (word !== null) words.push(word);
  return words;
}
