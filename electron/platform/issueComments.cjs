// What the Issues page's reads share about an issue's comments: how many one page carries (the newest, oldest first) and whether earlier ones were left out.
const COMMENT_LIMIT = 30;

/**
 * The newest `COMMENT_LIMIT` of `all`, oldest first, and whether there were more.
 * @template {{ at: string | null }} T
 * @param {T[]} all
 * @returns {{ comments: T[], moreComments: boolean }}
 */
function lastComments(all) {
  // a comment with no time keeps its place; the rest go by time
  const sorted = all.every((c) => c.at)
    ? [...all].sort((a, b) => Date.parse(/** @type {string} */ (a.at)) - Date.parse(/** @type {string} */ (b.at)))
    : all;
  return {
    comments: sorted.slice(-COMMENT_LIMIT),
    moreComments: sorted.length > COMMENT_LIMIT,
  };
}

/** Said on the page when a tracker's connection answers the issue without its comments. */
const NO_COMMENTS = 'Comments can’t be read with this connection.';

module.exports = { COMMENT_LIMIT, lastComments, NO_COMMENTS };
