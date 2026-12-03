// Each PR's last full answer from GitHub, for the whole window (usePrInbox.ts, the sidebar badge): a read that failed, or
// whose merge-gate words couldn't be read, keeps the last one instead of turning the row grey or "Status unavailable", and
// an inbox that mounts later (a sidebar row scrolled back into view) starts from it instead of from nothing.
import type { ThreadPullRequest } from './threadPullRequest';

export const lastAnswers = new Map<string, ThreadPullRequest>();

/** Each chat's last listed PRs, so a list that mounts later starts from them instead of counting up from nothing. */
export const lastListed = new Map<string, ThreadPullRequest[]>();

/** An answer that says nothing new: GitHub couldn't be read, or the gate's words couldn't. */
const unread = (pr: ThreadPullRequest | null) => !pr || pr.state === 'unknown' || !!pr.details?.gateUnread;

/**
 * The PR to show: this read's answer, or the last full one when this read failed. `remember` false only looks: an answer
 * that is not this window's own read (one an earlier window remembered) must not replace a fresher one.
 */
export function lastGood(
  url: string,
  pr: ThreadPullRequest | null,
  good: Map<string, ThreadPullRequest> = lastAnswers,
  remember = true,
): ThreadPullRequest | null {
  if (!unread(pr)) {
    // what a chat's own reply said stands in for GitHub only when GitHub couldn't be read: it is never kept as an answer
    if (pr!.source !== 'response') {
      if (remember) good.set(url, pr!);
      return pr;
    }
    const kept = good.get(url);
    // GitHub's last answer, with its checks, unless the reply tells of a change since (a merge, which nothing undoes, stays)
    return kept && (kept.state === pr!.state || kept.state === 'merged') ? kept : pr;
  }
  return good.get(url) ?? pr;
}

/**
 * A chat's PR as its sidebar badge shows it: the PR and each of its other PRs (`entries`) through `lastGood`, so a rate
 * limit or dropped connection keeps the badge's last colour and CI dot instead of turning it grey. The window-wide answers
 * hold single PRs: a chat's entries are never kept in them.
 */
export function lastGoodChat(
  pr: ThreadPullRequest | null,
  good: Map<string, ThreadPullRequest> = lastAnswers,
  remember = true,
): ThreadPullRequest | null {
  if (!pr) return pr;
  const { entries, ...primary } = pr;
  const shown = lastGood(pr.url, primary, good, remember)!;
  return entries ? { ...shown, entries: entries.map((entry) => lastGood(entry.url, entry, good, remember)!) } : shown;
}
