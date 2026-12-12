// Copied from Orca (MIT, see LICENSE-ORCA and manifest.json): where a pull request stands on its way to merging, in the order the reasons apply.

/**
 * @param {{ state: string, reviewDecision: string | null, mergeable: string | null, mergeStateStatus: string | null, checksState: string }} item
 */
export function resolveMergeStateKind(item) {
  if (item.state === 'merged') return 'merged';
  if (item.state === 'closed') return 'closed';
  if (item.state === 'draft') return 'draft';
  if (item.reviewDecision === 'REVIEW_REQUIRED') return 'review_required';
  if (item.reviewDecision === 'CHANGES_REQUESTED') return 'changes_requested';
  if (item.mergeable === 'CONFLICTING' || item.mergeStateStatus === 'DIRTY') return 'conflicts';
  if (item.mergeStateStatus === 'BEHIND') return 'behind';
  if (item.mergeStateStatus === 'BLOCKED') return 'blocked';
  if (item.mergeable === 'MERGEABLE' || ['CLEAN', 'UNSTABLE', 'HAS_HOOKS'].includes(item.mergeStateStatus ?? '')) {
    if (item.checksState === 'failure') return 'mergeable_checks_failed';
    if (item.checksState === 'pending') return 'mergeable_checks_pending';
    return item.checksState === 'success' ? 'mergeable_checks_passed' : 'mergeable';
  }
  // mergeability is still being worked out
  return item.checksState === 'success' ? 'checks_passed' : 'checking';
}
