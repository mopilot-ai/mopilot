# Code hosts

MoPilot's pull request and issue features (create, the PR monitor and Auto-fix, the gated merge, stacking, and starting
a chat from a pull request or an issue) go through a code-host provider: `electron/platform/codeHost/`. Callers never
call `gh` or any other host's API themselves. They pick a provider and call its operations.

## Picking a provider

- **From a folder** (`providerOfFolder(run, cwd)`): its `origin` remote's host. Create, draft, and starting from a
  pull request or issue use it. The answer carries a `run` that replays that one `origin` read, so the provider's own
  read of `origin` spawns no second git.
- **From a link** (`providerOfUrl(url)`): the https host of the pull request's link. The monitor's read, merge and
  stacking use it, because they act on a tracked PR, not a folder.
- **A host no provider claims** goes to the one provider marked `fallback: true`, which is GitHub. So do no `origin`
  and a value that is not a link. GitHub Enterprise hosts can have any name and `gh` reaches them, so they keep working
  as they always have. GitHub's own validation still refuses whatever it cannot read, in the same words as before.

## The unsupported state

A provider file with only detection (an `id`, a `name` and `matchHost`) is a host MoPilot recognizes but cannot work
with yet: Bitbucket Data Center (self-hosted `bitbucket.<domain>`) today. Selection never sends
their remotes to `gh`. It wraps them in `unsupportedHost`, which answers every operation by name, in that operation's
own shape:

| Operations | Answer |
|---|---|
| `draftPullRequest`, `createPullRequest`, `mergePullRequest` | `{ status: 'refused', reason: 'unsupported_host', text, host }` |
| `findStartSource`, `fetchPullRequest`, `fetchIssue` | `{ ok: false, error: text, unsupported: <id> }` |
| `readPullRequest`, `readStackParents`, a stacker's `candidates` and `stack` | rejects with `text` |

The text says `<Name> isn’t supported yet (<host>): MoPilot works with Azure DevOps, Bitbucket, Gitea, GitHub, and GitLab pull requests and issues only.`
(the list is the full providers' names). Binding
the monitor to such a host's link (`PrMonitor.configure`) and typing such a link into the branch picker give the same
sentence.

## The interface

A full provider exports `id`, `name`, `matchHost(host)` and every name in `OPERATIONS`:

| Operation | What it does |
|---|---|
| `readPullRequest(run, cwd, url, addressComments)` | View a PR: state, head, checks, conflicts, and (when asked) trusted review feedback, as monitor events |
| `readStackParents(run, cwd, pr, defaults, current)` | The PRs the open PR is stacked on |
| `draftPullRequest(run, cwd, { sourceBranch, stackParent })` | The create form's starting values |
| `createPullRequest(run, cwd, { title, body, base, branch })` | Push and create the PR |
| `mergePullRequest(run, cwd, url, head, current)` | Merge pinned to `head`, after the shared gate (`shared/prMergeGate.mjs`) |
| `createStacker(run)` | `{ candidates, stack }`: base choices and serialized base changes. One instance is kept per provider |
| `findStartSource(run, cwd, ref, text)` | The PR or issue a parsed reference (`shared/startRef.mjs`) names |
| `fetchPullRequest(run, cwd, number)` | Find a PR again and fetch its head for a worktree |
| `fetchIssue(run, cwd, number)` | Find an issue again, with its text quoted for the agent |

Answer shapes are the ones the GitHub provider returns today (`electron/platform/prGithub.cjs`, `prCreate.cjs`,
`prMerge.cjs`, `prStack.cjs`, `prStackParents.cjs`, `prSource.cjs`, `issueSource.cjs`). Native API handling (argv,
JSON fields, error words, pagination) stays inside the provider.

`listProviders` refuses a provider file that has no `id`, `name` or `matchHost`, that implements only some
operations, or that is the fallback with none. It also refuses two providers with one id, and anything but exactly one
fallback.

## Pages

The pull request page opens from the Code Review list, and from "View PR page" in a chat's pull request menu and in a
chat row's menu (GitHub pull requests only).

The pull request page (on; `shared.codeHost.pages` turns it off) reads through two optional operations, as `watchEvents` is
optional: a provider without them keeps every other feature, and the page says it isn't available for that host yet.
GitHub has them (`codeHost/github/page.cjs`).

| Operation | What it answers |
|---|---|
| `readPullRequestPage(run, cwd, url)` | `{ ok, page }`: header fields, description, reviewers, conversation, inline review threads, checks and files, in a host-neutral shape (`src/lib/native/codePages.ts`) |
| `readPullRequestDiff(run, cwd, url)` | `{ ok, diff }`: the unified diff |
| `actOnPullRequest(run, cwd, url, action)` | `{ ok, done }` for the user's own click on the page: a review (approve, request changes, comment), mark ready, merge, a thread reply or resolve |
| `readMergeOptions(run, cwd, url)` | `{ ok, options }`: the merge methods the repository allows, its default, and whether it can merge when checks pass |
| `readLinkPeek(run, cwd, url)` | `{ ok, peek }`: the facts on the hover card over a pull request or issue link |

The actions run only from the page's buttons, with the user's GitHub sign-in; no agent tool reaches `codePages:act`.
Merge asks once, naming the branch and the method, and goes with `--match-head-commit` for the head the page showed; a
head that moved since is refused before gh merges and the page refreshes. A refusal carries GitHub's own sentence. The
hover card (a GitHub pull request or issue link in a message or in the terminal, `shared/linkPeek.mjs`) reads only once
the pointer has rested on the link, keeps an answer five minutes, and shows nothing for a link the account cannot read.

The Issues page (same flag) reads the account's open issues. GitHub's come from two more optional operations
(`codeHost/github/issues.cjs`); Linear's and Jira's from the connections in Settings → Connectors
(`platform/trackerIssues.cjs`), which stay the only owners of their keys. Rows carry label colors, a due date (Linear,
Jira), a blocked mark (Linear relations, Jira links, and GitHub dependencies, read for the whole list in one GraphQL call
together with each issue's sub-issue count) and a group (repository, team or project) the list can be narrowed to; the
issue's page adds why an issue closed. Every tracker's page shows its newest 30 comments, oldest first, with a line when
older ones are left out (`platform/issueComments.cjs`), or one line when the connection cannot read them. A list read in
the last minute is not read again when its tab is picked; Refresh always reads. The page reads only. It opens from the
sidebar header menu, the search palette and a pasted issue link in its search (Enter opens it; a pasted GitHub link that
is a pull request opens that pull request's page); a click on a link in a chat opens what it always opened. "Start in new
worktree" turns the new chat's own Worktree switch on for that draft.

| Operation | What it answers |
|---|---|
| `listIssues(run, cwd, scope)` | `{ ok, issues, more }`: the 50 most recently updated open issues `assigned`, `created` or `mentioned` |
| `readIssuePage(run, cwd, url)` | `{ ok, issue }`: one issue with its text and comments, or `{ ok, pullRequest }` when GitHub's answer for the number is a pull request's link |

"Start in new chat" is the branch picker's pick, made from the page: main resolves the issue in the project's folder
(`startSource`), and its text travels quoted with the user's own first message. A GitHub issue needs a project whose
folder is a checkout of its repository.

A refusal is `{ ok: false, reason, error }` with `reason` one of `signed_out`, `no_cli`, `not_found`, `rate_limited`,
`unsupported`, `not_connected` (a tracker) or `failed`. Review threads that can't be read leave the rest of the page, with `threadsError`.

The window sends a link only (`ipc/codePages.cjs`); the reads change nothing, and the actions are the user's click. A page with a running check is read
again every 20 s while the window shows; a merged or closed pull request is not polled. "In new chat" actions name
the pull request by its link and number, never by its title, comments or check names. The page's check and merge
verdicts are copied from Orca (`shared/vendor/orca-pages/`).

## Pull request links

`shared/pullRequest.mjs` owns a pull request's canonical link, which the monitor stores, compares and routes by:

- `githubPullRequestUrl`: `https://github.com/<owner>/<repo>/pull/<n>`, lowercased, exactly as strict as it always was.
  The GitHub provider's modules and the sidebar badge's `gh` reads use only this one.
- `gitlabMergeRequestUrl`: `https://<host>/<group>[/<subgroup>…]/<project>/-/merge_requests/<n>`, lowercased, on a
  host `isGitlabHost` accepts (`gitlab.com` and `gitlab.<domain>`, the same predicate the GitLab provider's
  `matchHost` is). No account, password or port, no page after the number.
- `bitbucketPullRequestUrl`: `https://bitbucket.org/<workspace>/<repo>/pull-requests/<n>`, lowercased, on
  `bitbucket.org` only. No account, password or port, no page (`/diff`) after the number.
- `giteaPullRequestUrl`: `https://<host>/<owner>/<repo>/pulls/<n>`, lowercased, on a host `isGiteaHost` accepts
  (`gitea.com`, `codeberg.org`, `gitea.<domain>`, `forgejo.<domain>`: the Gitea provider's `matchHost`). A Gitea or
  Forgejo instance under another name stays with the fallback, as any unclaimed host does.
- `azurePullRequestUrl`: `https://dev.azure.com/<org>/<project>/_git/<repo>/pullrequest/<n>`, each name lowercased as a
  URL path encodes it (`my%20project`). A legacy `https://<org>.visualstudio.com/[DefaultCollection/]…` link is the same
  pull request, written canonically on dev.azure.com. `azureDevOpsLink` reads a pull request's or a work item's link
  (`…/_workitems/edit/<n>`).
- `pullRequestUrl`: any of them. The monitor, attachments and a message's links use it.
- `pullRequestParts`, `pullRequestHostName` and `pullRequestMark` give the window its words: the repository as written,
  `#12` on GitHub, Bitbucket and Gitea and `!12` on GitLab and Azure DevOps, and the host to open it on (a Gitea-family host is named
  Codeberg, Forgejo or Gitea by its host). `pullRequestAccess` says how the host
  is reached (its CLI, or null for a token in Settings) and the sign-in line the monitor's menu shows.

`shared/startRef.mjs` reads `!12` as a merge request of the folder's project, GitLab merge request, issue and work
item links (with the project's whole path), Bitbucket Cloud and Gitea pull request and issue links, Azure DevOps pull
request and work item links, and says which host a
link is on: a provider refuses a link to another host by name.

## Hosts reached with the user's own token

A host with no standard CLI is reached through its REST API with a token the user pastes in Settings → Connectors →
Apps. A provider says so by exporting a `connection` (`{ host, user, token, help, link, key(host), verify(input) }`,
`help` being the one line on the scopes to choose and `link` the page where a token is made):
`codeHost/connections.cjs` offers every provider that has one, checks the token with the host (`verify`) before it is
kept, and gives the window only the account's key, user, name and the token's last four characters.

- `codeHost/tokens.cjs` keeps one owner-only file per account in `<userData>/code-hosts/`, encrypted with safeStorage
  (`secretFile.cjs`): nothing is written when the keychain cannot encrypt. An account is keyed by what the token
  reaches: a host (`bitbucket.org`) or a host and organization. `ipc/codeHosts.cjs` sets main's store, and a provider
  reads its account with `accountFor(key)`.
- `codeHost/rest.cjs` is the one fetch these providers use: JSON in and out, 30 s per call unless the call says
  otherwise, never retried. A failure is a `HostError` with the host's status (0: no answer) and its own words, never
  the token.
- A provider sends the token only to its own API: a list's next-page link on another host is refused, not followed.
- The PR monitor leaves out a chat whose folder is not on this Mac (its transcript or worktree is gone): it looks for
  the folder again after 1, 2, 4 … and at most 60 minutes, and within a minute after a turn, a changed setting, Retry
  or a harness switch. A Codex chat is looked for at least every 4 minutes, as Codex may only not have answered. Refresh
  reads at once.
- The PR monitor reads every minute, so a provider keeps what does not change between reads in a bounded
  `codeHost/answerCache.cjs` (a head's full hash; for three minutes a diff's conflicts for the same head and
  destination commit, since the destination can move without the pull request changing; and for ten minutes the
  account and a membership, keyed by a hash of the token, so a removed member's comments count for up to ten minutes). A failed answer is never kept. A host's rate limit (429) is
  said by name.

## GitLab

`providers/gitlab.cjs` implements every operation with `glab api` (argv only, 30 s per call, 120 s for a fetch or
push, 60 s for a merge) against the merge request's or origin's host (`--hostname`) and its project's URL-encoded
path. Its modules are in `electron/platform/codeHost/gitlab/`; nothing else spawns `glab`. A merge request is read,
stacked or merged only when the chat's folder is a GitLab project on the link's host: a link alone never sends glab to
a host the folder does not come from.

- **Read** (`read.cjs`): the merge request (`detailed_merge_status`, `has_conflicts`, `head_pipeline`) and its head
  pipeline's jobs, from the project the pipeline ran in (a fork's merge request runs it in the fork; when that project
  cannot be read, the pipeline's own status stands for its jobs). A failed or cancelled job is a failing check (an allowed failure is not), an unfinished one is
  pending, and a failed pipeline with no failing job is the check `pipeline`. GitLab's merge states are mapped to the
  names the shared merge gate reads (`mergeable` → `CLEAN`, `draft_status` → `DRAFT`, `conflict` → `DIRTY`,
  `need_rebase` → `BEHIND`, still checking → `UNKNOWN`, anything else that blocks → `BLOCKED`). With comments on, its
  discussions are read: a note from a project member with the Developer role or above is feedback, and your own note
  is only when it opens a diff thread; system notes and replies from your account are not. A note's event is keyed by
  its text, so an edit is new feedback and resolving its thread is not.
- **Stack**: the walk up target branches and the stacker are the GitHub provider's, over merge requests of the same
  project (a fork's source branch never is a parent). A parent's head pipeline is its one check. A base change is a
  `target_branch` update.
- **Create and merge** (`write.cjs`): the draft is git's, as for GitHub. Create pushes, then opens the merge request
  into the base (the project's default branch when empty); one that already exists for the branch is the answer. The
  merge re-reads the merge request, refuses a moved head and what the gate blocks, then merges with `sha` pinned to
  the head the user saw. It squashes when the project always does, never when it never does, and otherwise as the
  merge request's own squash choice says. An existing merge request is the project's own branch's, never a fork's. What GitLab then says of the merge request is the answer.
- **Start** (`source.cjs`): `!12` and a merge request's link find the merge request, `#12` and an issue's link the
  issue (`#12` falls back to the merge request when there is no such issue, since GitLab numbers them apart). The
  project's own open branch is fetched into its remote-tracking ref; a fork's or a closed one's head
  (`refs/merge-requests/<n>/head`) into the same copy ref as a GitHub fork, worked on as `mr/<n>`.

Refusals name the case in each operation's shape: `glab_auth` (run `glab auth login`), `not_gitlab`, `head_moved`,
`conflicts`, `protected` (GitLab refused: protected branch, approvals, 403/405/406), `glab_failed` with glab's own
words, and the gate's reasons. A 404 on a lookup is the project's "has no merge request !12" / "has no issue #12".

## Bitbucket Cloud

`providers/bitbucket.cjs` implements every operation with Bitbucket's REST API (`https://api.bitbucket.org/2.0`) and
the user's token: an Atlassian API token with its account's email (Basic). An access token cannot read the account or
workspace membership the trust rule needs, so Settings asks for the email. Its modules are in `electron/platform/codeHost/bitbucket/`. A pull request is read, stacked or merged
only when the chat's folder's origin is on `bitbucket.org`. Bitbucket Data Center and Server
(`providers/bitbucketDataCenter.cjs`) has another API and stays detection-only.

- **Read** (`read.cjs`): the pull request, its head's full hash from its own commits (a pull request names it by a
  short one), its build statuses (the pull request's own, newest first, so a private fork the token cannot read
  still has its checks; only statuses that name the head's commit count, and reading stops at an earlier commit's), and for an open one its diffstat. A
  `FAILED` or `STOPPED` build is a failing check, `INPROGRESS` is pending, and checks passed only when there is at least
  one build and all succeeded. A file in `merge conflict`, `local deleted` or `remote deleted` is a conflict (`DIRTY`); a draft is `DRAFT`; a diff larger
  than 1000 files leaves whether it conflicts `UNKNOWN`, so the gate waits. Bitbucket does not report its merge checks
  (approvals, tasks): its merge refuses what they block, by name. With comments on, a comment from a member of the
  repository's workspace is feedback (the counterpart of GitHub's MEMBER and COLLABORATOR), and your own only when it
  opens an inline thread; deleted comments and replies from your account are not. A comment's event is keyed by its
  text.
- **Stack**: the walk and the stacker are the GitHub provider's, over pull requests of the same repository (never a
  fork's). A parent's build statuses are one check. A base change is a `destination` update that sends the title,
  description and reviewers back as they are, since Bitbucket's update clears what it is not sent.
- **Create and merge** (`write.cjs`): create pushes, then opens the pull request into the base (the repository's main
  branch when empty); one already open for the branch is the answer. Bitbucket's merge call takes no commit, so the
  merge re-reads the pull request just before it and refuses a moved head and what the gate blocks. It merges with the
  destination branch's default strategy and the author's choice of closing the source branch, and what Bitbucket then
  says of the pull request is the answer. A push in the moment between that read and the merge goes in too: the
  answer is then merged with words that say commits pushed after the user looked were merged. A merge call that gets
  no answer, with an outcome that cannot be read, is not known yet (`accepted`), never "nothing happened".
- **Start** (`source.cjs`): `#12` is the pull request, else the issue (Bitbucket numbers them apart, and a repository
  without an issue tracker has none). The repository's own open branch is fetched into its remote-tracking ref; any
  other one's branch is fetched from the repository it comes from into the same copy ref as a GitHub fork, worked on as
  `pr/<n>`. Bitbucket keeps no pull request refs, so a pull request whose fork or branch is gone cannot be fetched.

Refusals name the case in each operation's shape: `bitbucket_auth` (not connected, the token was refused, or a 403
says it lacks a scope: connect again in Settings), `not_bitbucket`, `head_moved`, `conflicts`, `protected` (merge checks, branch restrictions or no
write access: 400, 403, 405), `bitbucket_failed` with Bitbucket's own words, and the gate's reasons. A 404 on a lookup
is the repository's "has no pull request #12" / "has no issue #12".

## Gitea, Forgejo and Codeberg

`providers/gitea.cjs` implements every operation with the host's REST API (`https://<host>/api/v1`, the same on
Forgejo) and the access token the user connected for that host (`Authorization: token …`). Its modules are in
`electron/platform/codeHost/gitea/`. A pull request is read, stacked or merged only when the chat's folder's origin is
on the link's host, and only that host's own token is sent, to that host only.

- **Read** (`read.cjs`): the pull request and its head's combined status (the latest of each context, in the base
  repository, where Gitea runs a fork's checks). `failure` and `error` fail, `pending` is pending, `warning` passes,
  as Gitea merges on it, and a state MoPilot does not know is pending (it blocks the merge, never the read). Lists are
  paged by the server's own size (`/settings/api`'s `max_response_items`, at most 50), and a status list ends at its
  `total_count`. Gitea says only whether a pull request can merge, and "not mergeable" is also its answer for a draft
  and while it checks a new head: a draft is never a conflict, a head read as not mergeable once is `UNKNOWN` (the gate
  waits), and the same head read so again is a conflict (`DIRTY`, and a conflict event). A draft, or a title that
  starts with `WIP:` or `[WIP]`, is `DRAFT`. Branch protection (approvals, required checks) is not reported: Gitea's
  merge refuses what it blocks, by name. With comments on, a comment, review or diff comment is feedback from the
  repository's owner, a collaborator or a member of the organization that owns it (404 is no, any other failure
  rejects; an issue's and a review's comments come whole, those endpoints take no pages); your own only when it is a diff comment; pending and dismissed reviews are not. The account and each
  author's trust are kept for ten minutes.
- **Stack**: the walk and the stacker are the GitHub provider's, over pull requests of the same repository. Gitea lists
  pull requests without a head filter, so a parent is found in the whole open list, else among the 50 most recently
  updated closed ones. A parent's statuses are one check. A base change is a `base` update.
- **Create and merge** (`write.cjs`): create pushes, then opens the pull request into the base (the default branch
  when empty); one already open for the branch is the answer (409). The merge re-reads, refuses a moved head and what
  the gate blocks, then merges with `head_commit_id` pinned to the head the user saw, in the repository's default merge
  style when it is allowed, else the first allowed one. What Gitea then says of the pull request is the answer; a merge
  call with no answer and an outcome that cannot be read is not known yet (`accepted`).
- **Start** (`source.cjs`): Gitea numbers issues and pull requests in one series, as GitHub does: `#12` is whichever
  it is, and an issue's number that is a pull request's starts from the pull request. The repository's own open branch
  is fetched into its remote-tracking ref; any other one's head (`refs/pull/<n>/head`) into the copy ref, worked on as
  `pr/<n>`.

Refusals: `gitea_auth` (not connected, the token was refused, or a 403 says it lacks a scope), `not_gitea`,
`head_moved`, `conflicts`, `protected` (403, 405, or no merge style allowed), `gitea_failed` with the host's words (a 409 that names another
cause, such as a hook refusing the push, is its own), and
the gate's reasons. The window says Codeberg, Forgejo or Gitea by the host.

## Azure DevOps

`providers/azureDevOps.cjs` implements every operation with Azure DevOps's REST API (7.1) and a personal access token
connected per organization (`dev.azure.com/<org>`, Basic with no user name). Its modules are in
`electron/platform/codeHost/azureDevOps/`. A remote on `dev.azure.com`, `ssh.dev.azure.com` or a legacy
`<org>.visualstudio.com` (https or ssh) is its repository, and a pull request is read, stacked or merged only from a
folder of the link's organization, with only that organization's token. A remote that leaves the project out
(`…/DefaultCollection/_git/<repo>`, `…/_git/<repo>`) names the repository after its project. Calls ask for a 401
rather than a redirect to the sign-in page (`X-TFS-FedAuthRedirect: Suppress`); a 401, a 203 sign-in page, and a
success that is not JSON are all a refused token.

- **Read** (`read.cjs`): the pull request, its branch policies' evaluations, and the statuses other services post to
  it (the latest of each context, for the pull request's latest iteration: a status posted for an earlier push is not
  this head's). A build or status policy (known by its type id, whatever the organization's language) is a check (`rejected` and `broken` fail, `queued` and
  `running` are pending); any other enabled, blocking policy that is not approved (reviewers, linked work items,
  comment resolution) makes the merge state `BLOCKED`. A posted status that `failed` or ended in `error` fails,
  `pending` is pending. `mergeStatus` gives the rest: `conflicts` is `DIRTY` (and a conflict event), `queued` or unset
  is `UNKNOWN`, `rejectedByPolicy` and `failure` are `BLOCKED`; a draft is `DRAFT`. Auto-complete set, or the
  `merge-on-green` label, is a landing. With comments on, a comment in an active thread is feedback, and your own only
  when it opens a thread on a file. This trust rule is weaker than the other hosts': anyone who can comment on the pull
  request counts (people in the organization, its guests and Stakeholders included), since Azure DevOps offers no
  read of a commenter's role that a project member's token is sure to have; system comments, deleted ones
  and answered threads (fixed, closed, won't fix, by design) are not. The account is kept for ten minutes.
- **Stack**: the walk and the stacker are the GitHub provider's, over pull requests of the same repository. A parent's
  build and status policies and posted statuses are one check. A base change is a `targetRefName` update. A listed
  pull request may have no head commit yet (a new one): lists read it, and only the one pull request the monitor or
  the merge reads needs it.
- **Create and merge** (`write.cjs`): create pushes, then opens the pull request into the base (the repository's
  default branch when empty); one already active for the branch is the answer (409). The description is at most 4,000
  characters, as Azure DevOps allows. The merge re-reads, refuses a moved head and what the gate blocks, then completes
  the pull request with `lastMergeSourceCommit` pinned to the head the user saw, keeping the source branch, with a
  merge commit, or the first strategy the branch's merge-strategy policy allows (an older policy that says only
  `useSquashMerge` squashes when it is true). Completion runs on after the call:
  what Azure DevOps then says is the answer (merged, or still completing), and a call with no answer is not known yet.
- **Start** (`source.cjs`): Azure DevOps writes a pull request `!12` and a work item `#12`, in two series: `#12` is the
  work item, else the pull request. A work item's text (its HTML description) is quoted for the agent; Closed, Done,
  Removed, Resolved, Completed and Cut are closed. The repository's own active branch is fetched into its
  remote-tracking ref; a fork's branch from the fork's clone link (only one on Azure DevOps), and a closed one's
  branch from origin, into the copy ref, worked on as `pr/<n>`.

Refusals: `azure_auth` (not connected for the organization, or the token was refused or lacks a scope), `not_azure`,
`head_moved`, `conflicts`, `protected` (a blocking policy, a strategy the branch does not allow, or no permission: 400,
403), `azure_failed` with Azure DevOps's own words (its `TF…` codes included), and the gate's reasons.

## Watching for events

A provider may also export `watchEvents(run, trigger, { cwd })`, outside `OPERATIONS`, for a scheduled task's trigger
([scheduled triggers](scheduled-triggers.md)). It answers the trigger's events now, newest first:
`{ ok: true, complete, events: [{ key, source, what, title, url, body, at? }] }` (`complete`: every match was read;
`at`: when the event happened, when the host dates it), or `{ ok: false, reason, error }` where `reason` is
`sign-in`, `rate-limited`, `unavailable` or `failed` and `error` is a sentence for the Scheduled page. `key` names the
event for good, so the run ledger runs it once. The GitHub provider's is `shared/triggers/githubEvents.mjs`: `gh
search` for the signed-in account's `@me` (open pull requests and issues, the 100 most recently updated) and, for a
failed check, `gh pr view --json headRefOid,statusCheckRollup` on the 10 most recently updated of my open pull
requests. It is pure over `run`, so a Host can poll with its own `gh`. A provider without `watchEvents` has no
triggers.

## Adding a provider

1. Replace `electron/platform/codeHost/providers/<host>.cjs` (or add a new file) with a full provider. Discovery is by
   folder, so nothing else lists it.
2. Keep every host API call inside the provider and its own modules. Return the shapes above, with sentences for the
   window, never a bare exit status.
3. Add focused tests for its operations against a fake `run`, and extend `tests/codeHost.test.ts` with its remotes.

The renderer's sidebar PR badge and the PR inbox's statuses (`src/session/pullRequestReader.ts`) still read GitHub
directly through `gh:run`. They are not behind this interface yet: a GitLab merge request or a Bitbucket pull request
is never sent to `gh` there, and its badge and inbox row show an unknown state until the reader is moved. The PR
monitor's rows, Auto-fix and merge read it through its provider, and name the host, its mark and how it is reached in
their words (Auto-fix sends the agent to `glab` for GitLab and to the pull request's pages on Bitbucket, since the
token stays in main).
