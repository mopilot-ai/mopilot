// Canonical pull-request identities shared by the monitor and imported chat attachments: GitHub, Bitbucket Cloud, Gitea (Forgejo, Codeberg) and Azure DevOps pull requests and GitLab merge requests.

/** A link with nothing but https and a host name: no account, password or port. */
function plainHttps(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null;
  } catch {
    return null;
  }
}

/** A GitHub pull request's canonical link (`https://github.com/<owner>/<repo>/pull/<n>`, lowercased), else null. Plain names only: the link is written into prompts and the commands they ask for. */
export function githubPullRequestUrl(value) {
  const url = plainHttps(value);
  if (!url || url.hostname !== 'github.com' || !/^\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*\/?$/.test(url.pathname)) return null;
  return `https://github.com${url.pathname.replace(/\/$/, '').toLowerCase()}`;
}

/** The hosts MoPilot reads as GitLab: gitlab.com and self-managed instances named gitlab.<domain>. */
export function isGitlabHost(host) {
  return typeof host === 'string' && /^gitlab(?:\.[a-z0-9-]+)+$/.test(host);
}

/** A GitLab path segment (a group, subgroup or project): never `-`, which separates the project from its pages. */
const GITLAB_SEGMENT = '[A-Za-z0-9_][\\w.-]*';
const GITLAB_MR = new RegExp(`^/((?:${GITLAB_SEGMENT}/){1,20}${GITLAB_SEGMENT})/-/merge_requests/([1-9]\\d{0,8})/?$`);

/** A GitLab merge request's canonical link (`https://<host>/<group>[/<subgroup>…]/<project>/-/merge_requests/<n>`, lowercased), else null. */
export function gitlabMergeRequestUrl(value) {
  const url = plainHttps(value);
  const m = url && isGitlabHost(url.hostname) ? GITLAB_MR.exec(url.pathname) : null;
  return m ? `https://${url.hostname}/${m[1].toLowerCase()}/-/merge_requests/${m[2]}` : null;
}

const BITBUCKET_PR = /^\/([a-z0-9_-]{1,100})\/([a-z0-9_.-]{1,100})\/pull-requests\/([1-9]\d{0,8})\/?$/i;

/** A Bitbucket Cloud pull request's canonical link (`https://bitbucket.org/<workspace>/<repo>/pull-requests/<n>`, lowercased), else null. */
export function bitbucketPullRequestUrl(value) {
  const url = plainHttps(value);
  const m = url && url.hostname === 'bitbucket.org' ? BITBUCKET_PR.exec(url.pathname) : null;
  return m ? `https://bitbucket.org/${m[1].toLowerCase()}/${m[2].toLowerCase()}/pull-requests/${m[3]}` : null;
}

/** The hosts MoPilot reads as Gitea or Forgejo: gitea.com, codeberg.org, and instances named gitea.<domain> or forgejo.<domain>. */
export function isGiteaHost(host) {
  return typeof host === 'string' && (host === 'gitea.com' || host === 'codeberg.org' || /^(?:gitea|forgejo)(?:\.[a-z0-9-]+)+$/.test(host));
}

const GITEA_PR = /^\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})\/pulls\/([1-9]\d{0,8})\/?$/;

/** A Gitea or Forgejo pull request's canonical link (`https://<host>/<owner>/<repo>/pulls/<n>`, lowercased), else null. */
export function giteaPullRequestUrl(value) {
  const url = plainHttps(value);
  const m = url && isGiteaHost(url.hostname) ? GITEA_PR.exec(url.pathname) : null;
  return m ? `https://${url.hostname}/${m[1].toLowerCase()}/${m[2].toLowerCase()}/pulls/${m[3]}` : null;
}

/** The name a Gitea-family host goes by in the window's words: Codeberg and Forgejo run Forgejo, the rest Gitea. */
const giteaName = (/** @type {string} */ host) =>
  host === 'codeberg.org' ? 'Codeberg' : host.startsWith('forgejo.') ? 'Forgejo' : 'Gitea';

/** An Azure DevOps name in a link (a project or repository), percent-encoded as a URL path writes it, lowercased. */
const AZURE_NAME = "(?:[\\w.~!$&'()*+,;=@-]|%[0-9A-Fa-f]{2}){1,256}";
const AZURE_ORG = '[A-Za-z0-9][A-Za-z0-9-]{0,49}';
/** After the organization (dev.azure.com's first segment, or a legacy host's name): the project, then a pull request or a work item. */
const AZURE_REST = `(?:DefaultCollection/)?(${AZURE_NAME})/(?:_git/(${AZURE_NAME})/pullrequest|_workitems/edit)/([1-9]\\d{0,9})/?$`;
const AZURE_PATH = new RegExp(`^/(${AZURE_ORG})/${AZURE_REST}`, 'i');
const AZURE_LEGACY_PATH = new RegExp(`^/()${AZURE_REST}`, 'i');

/**
 * What an Azure DevOps link names: `{ org, project, repo, kind, number, written }` (`repo` null for a work item; each
 * name lowercased as the link encodes it; `written` the repository as the link writes it, for words), from
 * dev.azure.com or a legacy <org>.visualstudio.com link; else null.
 * @param {unknown} value
 */
export function azureDevOpsLink(value) {
  const url = plainHttps(value);
  if (!url) return null;
  const legacy = /^([a-z0-9][a-z0-9-]{0,49})\.visualstudio\.com$/.exec(url.hostname);
  if (url.hostname !== 'dev.azure.com' && !legacy) return null;
  const m = (legacy ? AZURE_LEGACY_PATH : AZURE_PATH).exec(url.pathname);
  if (!m) return null;
  const org = legacy ? legacy[1] : m[1];
  const shown = (/** @type {string} */ name) => name.replace(/%20/g, ' ');
  return {
    org: org.toLowerCase(),
    project: m[2].toLowerCase(),
    repo: m[3] ? m[3].toLowerCase() : null,
    kind: /** @type {'pull' | 'issue'} */ (m[3] ? 'pull' : 'issue'),
    number: Number(m[4]),
    written: [org, m[2], m[3]].filter(Boolean).map(shown).join('/'),
  };
}

/** An Azure DevOps pull request's canonical link (`https://dev.azure.com/<org>/<project>/_git/<repo>/pullrequest/<n>`, lowercased), else null. */
export function azurePullRequestUrl(value) {
  const l = azureDevOpsLink(value);
  return l?.repo ? `https://dev.azure.com/${l.org}/${l.project}/_git/${l.repo}/pullrequest/${l.number}` : null;
}

/** A pull request's canonical link on any host MoPilot works with, else null. */
export function pullRequestUrl(value) {
  return (
    githubPullRequestUrl(value) ??
    gitlabMergeRequestUrl(value) ??
    bitbucketPullRequestUrl(value) ??
    giteaPullRequestUrl(value) ??
    azurePullRequestUrl(value)
  );
}

/**
 * What a pull request's link says of where it lives, for words and labels: `{ host, hostName, repo, number, mark }`
 * (`mark` is how the host writes its number: `#12` on GitHub, `!12` on GitLab), else null. `repo` keeps the link's
 * own casing.
 * @param {unknown} value
 */
export function pullRequestParts(value) {
  const url = plainHttps(value);
  if (!url) return null;
  if (githubPullRequestUrl(value)) {
    const [, owner, repo, , number] = url.pathname.split('/');
    return { host: 'github.com', hostName: 'GitHub', repo: `${owner}/${repo}`, number: Number(number), mark: '#' };
  }
  const m = gitlabMergeRequestUrl(value) ? GITLAB_MR.exec(url.pathname) : null;
  if (m) return { host: url.hostname, hostName: 'GitLab', repo: m[1], number: Number(m[2]), mark: '!' };
  const b = bitbucketPullRequestUrl(value) ? BITBUCKET_PR.exec(url.pathname) : null;
  if (b) return { host: 'bitbucket.org', hostName: 'Bitbucket', repo: `${b[1]}/${b[2]}`, number: Number(b[3]), mark: '#' };
  const g = giteaPullRequestUrl(value) ? GITEA_PR.exec(url.pathname) : null;
  if (g) return { host: url.hostname, hostName: giteaName(url.hostname), repo: `${g[1]}/${g[2]}`, number: Number(g[3]), mark: '#' };
  const a = azurePullRequestUrl(value) ? /** @type {NonNullable<ReturnType<typeof azureDevOpsLink>>} */ (azureDevOpsLink(value)) : null;
  return a ? { host: 'dev.azure.com', hostName: 'Azure DevOps', repo: a.written, number: a.number, mark: '!' } : null;
}

/** How each host is reached, for the words that send the user or the agent there: its CLI (null: the user's token in Settings) and what signs in. */
const ACCESS = /** @type {const} */ ({
  GitHub: { cli: 'gh', signIn: 'Requires GitHub CLI sign-in' },
  GitLab: { cli: 'glab', signIn: 'Requires GitLab CLI (glab) sign-in' },
  Bitbucket: { cli: null, signIn: 'Requires a Bitbucket token (Settings → Connectors)' },
  Gitea: { cli: null, signIn: 'Requires a Gitea token (Settings → Connectors)' },
  Forgejo: { cli: null, signIn: 'Requires a Forgejo token (Settings → Connectors)' },
  Codeberg: { cli: null, signIn: 'Requires a Codeberg token (Settings → Connectors)' },
  'Azure DevOps': { cli: null, signIn: 'Requires an Azure DevOps token (Settings → Connectors)' },
});

/** How the pull request's host is reached: `{ name, cli, signIn }`; GitHub when the link names none. */
export function pullRequestAccess(value) {
  const name = pullRequestHostName(value);
  return { name, ...ACCESS[name] };
}

/** The name of the host a pull request link is on, for the window's words; GitHub when the link names none. */
export function pullRequestHostName(value) {
  return pullRequestParts(value)?.hostName ?? 'GitHub';
}

/** How the link's host writes a pull request's number: `!` on GitLab, else `#`. */
export function pullRequestMark(value) {
  return pullRequestParts(value)?.mark ?? '#';
}

const FORMER_MOPILOT_PRS = 'https://github.com/mopilot-ai/mopilot/pull/';
const INTERNAL_MOPILOT_PRS = 'https://github.com/mopilot-ai/mopilot-internal/pull/';
// GitHub's creation times for the original repository and the one that took its name (#5425).
const ORIGINAL_MOPILOT_CREATED_AT = Date.parse('2026-10-09T02:14:38Z');
const MOPILOT_NAME_REUSED_AT = Date.parse('2026-11-21T23:34:53Z');

/** Whether the original repository still owned the old name when the link was recorded.
 * @param {number | null} [recordedAt] the reference's timestamp in epoch seconds (Codex) or milliseconds
 */
export function recordedBeforeMopilotReuse(recordedAt) {
  if (typeof recordedAt !== 'number' || !Number.isFinite(recordedAt)) return false;
  const at = recordedAt < 1e12 ? recordedAt * 1_000 : recordedAt;
  return at >= ORIGINAL_MOPILOT_CREATED_AT && at < MOPILOT_NAME_REUSED_AT;
}

/** The historical counterpart of a canonical URL. Callers must establish that the reference names the old PR.
 * @param {string} url
 */
export function movedMopilotPullRequestUrl(url) {
  return url.startsWith(FORMER_MOPILOT_PRS) ? INTERNAL_MOPILOT_PRS + url.slice(FORMER_MOPILOT_PRS.length) : url;
}

/** @param {string} url */
export function isMopilotPullRequestUrl(url) {
  return url.startsWith(FORMER_MOPILOT_PRS) || url.startsWith(INTERNAL_MOPILOT_PRS);
}

/** Resolve a canonical link recorded in a reply or attachment. An undated or current link names today's repository.
 * @param {string} url
 * @param {number | null} [recordedAt]
 */
export function historicalPullRequestUrl(url, recordedAt) {
  return recordedBeforeMopilotReuse(recordedAt) ? movedMopilotPullRequestUrl(url) : url;
}
