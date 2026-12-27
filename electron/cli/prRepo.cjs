// Whether a pull request is in one of the git remotes of the chat's folder: a help against mistakes, not a barrier (an agent can add a remote to its own checkout). `set_pr_monitor` binds any link a chat gives it without asking (a local chat's call authorizes itself), so the command line, which a script drives, refuses a link outside the folder's remotes.
const { pullRequestParts } = require('../../shared/pullRequest.mjs');

/**
 * `host/path` of a git remote URL, lower-cased and without `.git` (https, ssh:// and scp-like forms), else null.
 * @param {string} remote
 */
function remoteKey(remote) {
  const text = remote.trim();
  let host;
  let rest;
  const scp = /^(?:[^@\s/]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(text);
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) [, host, rest] = scp;
  else if (URL.canParse(text)) {
    const url = new URL(text);
    (host = url.hostname), (rest = url.pathname);
  } else return null;
  return `${host}/${rest
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')}`.toLowerCase();
}

/** The `host/path` of every remote `git remote -v` prints. @param {string} out */
function remoteKeys(out) {
  return out
    .split('\n')
    .map((line) => line.split(/\s+/)[1])
    .filter(Boolean)
    .map(remoteKey)
    .filter((k) => k !== null);
}

/**
 * Null when `url` is a pull request of one of the folder's remotes, else why it is refused.
 * @param {{ url: string, folder: string | null | undefined, remotes: (folder: string) => Promise<string> }} o
 * @returns {Promise<string | null>}
 */
async function prRepoRefusal({ url, folder, remotes }) {
  const pr = pullRequestParts(url);
  if (!pr) return 'That is not a pull request link MoPilot reads.';
  if (!folder) return "This chat has no folder, so MoPilot can't tell which repository it is in.";
  let out;
  try {
    out = await remotes(folder);
  } catch {
    return "MoPilot couldn't read this chat's repository, so it can't bind a pull request to it.";
  }
  const repo = pr.repo.toLowerCase();
  const azure = pr.host === 'dev.azure.com';
  const same = remoteKeys(out).some((key) => {
    const [host, ...path] = key.split('/');
    const where = path.join('/');
    // Azure DevOps names a repository differently on each transport: its three parts must each be a whole segment of the remote
    if (azure) return host.endsWith('dev.azure.com') && repo.split('/').every((part) => path.includes(part));
    return host === pr.host.toLowerCase() && where === repo;
  });
  // a fork's pull request into its upstream is normal work, but nothing here can tell it from another repository's: the app binds it
  return same ? null : "That pull request isn't in one of this folder's git remotes. Bind it in the app.";
}

module.exports = { prRepoRefusal, remoteKey, remoteKeys };
