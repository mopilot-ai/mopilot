// What a reference typed to start a chat names: `#12` (a pull request or an issue of the folder's own repository), `!12` (its merge request), a pull request's, merge request's or issue's GitHub, GitLab, Bitbucket Cloud, Gitea (Forgejo, Codeberg) or Azure DevOps link (a work item is its issue), a Linear issue (ENG-12, or its linear.app link), or a Jira issue's /browse/ link.
import { pullRequestRef } from './pullRequestRef.mjs';
import { azureDevOpsLink, isGiteaHost, isGitlabHost } from './pullRequest.mjs';

const ISSUE_LINK = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d{0,8})(?:[/?#].*)?$/i;
/** A GitLab merge request's or issue's link: its project path (groups and subgroups included), the kind and the number. */
const GITLAB_LINK =
  /^https:\/\/([a-z0-9.-]+)\/((?:[a-z0-9_][\w.-]*\/){1,20}[a-z0-9_][\w.-]*)\/-\/(merge_requests|issues|work_items)\/([1-9]\d{0,8})(?:[/?#].*)?$/i;
/** A Bitbucket Cloud pull request's or issue's link: its workspace and repository, the kind and the number. */
const BITBUCKET_LINK =
  /^https:\/\/bitbucket\.org\/([a-z0-9_-]{1,100}\/[a-z0-9_.-]{1,100})\/(pull-requests|issues)\/([1-9]\d{0,8})(?:[/?#].*)?$/i;
/** A Gitea or Forgejo pull request's or issue's link: its host, owner and repository, the kind and the number. */
const GITEA_LINK = /^https:\/\/([a-z0-9.-]+)\/([\w.-]{1,100}\/[\w.-]{1,100})\/(pulls|issues)\/([1-9]\d{0,8})(?:[/?#].*)?$/i;
/** `!12`: GitLab's way of writing a merge request of the folder's own project. */
const MERGE_REQUEST = /^!([1-9]\d{0,8})$/;
/** A Linear issue key: the team's key (upper case letters and digits) and the issue's number. */
const LINEAR_KEY = /^([A-Z][A-Z0-9]{1,9})-([1-9]\d{0,7})$/;
const LINEAR_LINK = /^https:\/\/linear\.app\/[\w.-]+\/issue\/([A-Z][A-Z0-9]{1,9}-[1-9]\d{0,7})(?:[/?#].*)?$/;
/** A Jira issue's link on any site (main checks it is the connected one): https://<site>[/path]/browse/ENG-12. */
const JIRA_LINK = /^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[\w.~-]+)*\/browse\/([A-Za-z][A-Za-z0-9_]{0,49}-[1-9]\d{0,8})(?:[/?#].*)?$/i;

/**
 * `{ key }` for a Linear issue's key (ENG-12) or its linear.app link, else null. A key is upper case, as Linear shows
 * it, so a branch named eng-12 is still a branch.
 * @param {unknown} text
 * @returns {{ key: string } | null}
 */
export function linearRef(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (LINEAR_KEY.test(t)) return { key: t };
  const m = LINEAR_LINK.exec(t);
  return m ? { key: m[1] } : null;
}

/**
 * `{ number, repo, kind, host }`: `kind` 'pull' for a pull request's or merge request's link (or `!12`), 'issue' for an
 * issue's, null for `#12` (it is whichever the repository has: GitHub numbers both in one series, and GitLab writes an
 * issue that way); repo lowercased (a GitLab project's whole path), null for `#12` and `!12`; host the link's, null
 * without one. A Linear issue is `{ kind: 'linear', key }`, a Jira issue's link `{ kind: 'jira', key }`. Else null.
 * @param {unknown} text
 * @returns {{ number: number, repo: string | null, kind: 'pull' | 'issue' | null, host: string | null } | { kind: 'linear' | 'jira', key: string } | null}
 */
export function startRef(text) {
  const pr = pullRequestRef(text);
  if (pr) return { ...pr, kind: pr.repo ? 'pull' : null, host: pr.repo ? 'github.com' : null };
  const t = typeof text === 'string' ? text.trim() : '';
  const mr = MERGE_REQUEST.exec(t);
  if (mr) return { number: Number(mr[1]), repo: null, kind: 'pull', host: null };
  const m = ISSUE_LINK.exec(t);
  if (m) return { number: Number(m[2]), repo: m[1].toLowerCase(), kind: 'issue', host: 'github.com' };
  const lab = GITLAB_LINK.exec(t);
  if (lab && isGitlabHost(lab[1].toLowerCase()))
    return {
      number: Number(lab[4]),
      repo: lab[2].toLowerCase(),
      kind: lab[3] === 'merge_requests' ? 'pull' : 'issue',
      host: lab[1].toLowerCase(),
    };
  const bb = BITBUCKET_LINK.exec(t);
  if (bb) return { number: Number(bb[3]), repo: bb[1].toLowerCase(), kind: bb[2] === 'issues' ? 'issue' : 'pull', host: 'bitbucket.org' };
  const gt = GITEA_LINK.exec(t);
  if (gt && isGiteaHost(gt[1].toLowerCase()))
    return { number: Number(gt[4]), repo: gt[2].toLowerCase(), kind: gt[3] === 'issues' ? 'issue' : 'pull', host: gt[1].toLowerCase() };
  const az = azureDevOpsLink(t.replace(/[?#].*$/, ''));
  if (az) return { number: az.number, repo: [az.org, az.project, az.repo].filter(Boolean).join('/'), kind: az.kind, host: 'dev.azure.com' };
  const linear = linearRef(text);
  if (linear) return { kind: 'linear', key: linear.key };
  // a bare key is Linear's: Jira is named by its link
  const jira = JIRA_LINK.exec(t);
  return jira ? { kind: 'jira', key: jira[1].toUpperCase() } : null;
}
