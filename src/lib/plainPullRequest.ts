// Whether a pull request's repository name and link are plain enough to be written into a command an agent is asked to run: letters, digits, dots, dashes and underscores only. A code host's answer or a pasted link may hold anything else.
export const plainRepo = (repo: string) => /^[\w.-]+\/[\w.-]+$/.test(repo);

/** A pull request's link on github.com or an Enterprise host, with nothing but plain names in it. */
export const plainPullRequestLink = (url: string) => /^https:\/\/[\w.-]+\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(url);
