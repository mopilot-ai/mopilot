// Which scope the Changes pane shows: a turn, uncommitted, the branch, one commit or a comparison with another branch; what each is called, and which one a pane opens with for its project.
import { changesScope, type ChangesScope } from './turnDiff';

export type PaneScope = ChangesScope | `commit:${string}` | `compare:${string}`;

/** A branch's name from its whole ref. */
export const refName = (ref: string) => ref.replace(/^refs\/(?:heads|remotes)\//, '');

const LABEL: Record<ChangesScope, string> = { turn: 'Last Turn', uncommitted: 'Uncommitted', branch: 'Branch' };

export function scopeLabel(scope: PaneScope): string {
  if (scope.startsWith('commit:')) return `Commit ${scope.slice('commit:'.length, 'commit:'.length + 7)}`;
  if (scope.startsWith('compare:')) return `vs ${refName(scope.slice('compare:'.length))}`;
  return LABEL[scope as ChangesScope];
}

/** How many projects' scopes are kept. */
const KEPT = 200;

/** The kept scopes with this project's added last, the oldest dropped. */
export function rememberedScopes(kept: Record<string, string> | undefined, project: string, scope: string): Record<string, string> {
  const rest = Object.entries(kept ?? {}).filter(([key]) => key !== project);
  return Object.fromEntries([...rest.slice(-(KEPT - 1)), [project, scope]]);
}

/**
 * The scope a pane opens with: what a caller asks for (and "last turn only") as before, else what was last chosen in this project, else anywhere. A source with no Last Turn has Uncommitted in its place.
 */
export function openingScope(
  panel: Parameters<typeof changesScope>[0],
  prefs: NonNullable<Parameters<typeof changesScope>[1]>,
  project: string | undefined,
  inThread: boolean,
  hasLastTurn: boolean,
): PaneScope {
  // one commit a caller asks for (the file view's history) is shown, never kept
  if (panel.scope?.startsWith('commit:')) return panel.scope as PaneScope;
  const asked = !!prefs.changesLastTurnOnly || !!panel.scope || !!panel.turnId;
  if (!asked && project?.startsWith('compare:')) return project as PaneScope;
  const last = project === 'turn' || project === 'uncommitted' || project === 'branch' ? project : prefs.changesScope;
  const next = changesScope(panel, { ...prefs, changesScope: last }, inThread && hasLastTurn);
  return next === 'turn' && !hasLastTurn ? 'uncommitted' : next;
}
