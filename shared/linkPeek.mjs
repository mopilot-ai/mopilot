// Which links get a hover card: a github.com pull request or issue link, in one place for main (the read) and the window (the markdown link, the terminal's link provider).

const LINK = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(pull|issues)\/([1-9]\d*)\/?$/i;
/** A link inside a line of terminal text; trailing punctuation is not part of it. */
const IN_LINE = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/[1-9]\d*(?![\w/-])/gi;

/**
 * The kind, repository, number and canonical link a pull request or issue link names, else null.
 * @param {unknown} value
 */
export function peekTarget(value) {
  const m = typeof value === 'string' ? LINK.exec(value.trim()) : null;
  if (!m) return null;
  const word = m[2].toLowerCase();
  return {
    kind: /** @type {'pull' | 'issue'} */ (word === 'pull' ? 'pull' : 'issue'),
    repo: m[1],
    number: Number(m[3]),
    url: `https://github.com/${m[1]}/${word}/${m[3]}`,
  };
}

/**
 * Every such link in one line of text, with where it starts and ends (end exclusive).
 * @param {string} line
 */
export function peekLinksIn(line) {
  return [...line.matchAll(IN_LINE)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));
}
