// Types of mergeState.mjs.
export type MergeStateKind =
  | 'merged'
  | 'closed'
  | 'draft'
  | 'review_required'
  | 'changes_requested'
  | 'conflicts'
  | 'behind'
  | 'blocked'
  | 'mergeable_checks_failed'
  | 'mergeable_checks_pending'
  | 'mergeable_checks_passed'
  | 'mergeable'
  | 'checks_passed'
  | 'checking';
export function resolveMergeStateKind(item: {
  state: string;
  reviewDecision: string | null;
  mergeable: string | null;
  mergeStateStatus: string | null;
  checksState: string;
}): MergeStateKind;
