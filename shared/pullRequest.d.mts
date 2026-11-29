// Canonical pull-request URL contract: GitHub, Bitbucket Cloud, Gitea (Forgejo, Codeberg) and Azure DevOps pull requests and GitLab merge requests.
export function githubPullRequestUrl(value: unknown): string | null;
export function gitlabMergeRequestUrl(value: unknown): string | null;
export function isGitlabHost(host: unknown): boolean;
export function bitbucketPullRequestUrl(value: unknown): string | null;
export function isGiteaHost(host: unknown): boolean;
export function giteaPullRequestUrl(value: unknown): string | null;
export function azureDevOpsLink(
  value: unknown,
): { org: string; project: string; repo: string | null; kind: 'pull' | 'issue'; number: number; written: string } | null;
export function azurePullRequestUrl(value: unknown): string | null;
export function pullRequestUrl(value: unknown): string | null;
export type CodeHostName = 'GitHub' | 'GitLab' | 'Bitbucket' | 'Gitea' | 'Forgejo' | 'Codeberg' | 'Azure DevOps';
export interface PullRequestParts {
  host: string;
  hostName: CodeHostName;
  repo: string;
  number: number;
  mark: '#' | '!';
}
export function pullRequestParts(value: unknown): PullRequestParts | null;
export function pullRequestHostName(value: unknown): CodeHostName;
export function pullRequestAccess(value: unknown): { name: CodeHostName; cli: 'gh' | 'glab' | null; signIn: string };
export function pullRequestMark(value: unknown): '#' | '!';
export function recordedBeforeMopilotReuse(recordedAt?: number | null): boolean;
export function movedMopilotPullRequestUrl(url: string): string;
export function isMopilotPullRequestUrl(url: string): boolean;
export function historicalPullRequestUrl(url: string, recordedAt?: number | null): string;
