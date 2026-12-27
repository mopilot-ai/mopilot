// The Changes pane's scope: the one it opens with, the one the person picks (kept per project, a commit excepted), and the fall back when a compared branch is gone.
import { useState } from 'react';
import { useEffectOn } from '../../lib/effects';
import type { ChangesSource } from '../../lib/changesSource';
import { openingScope, refName, rememberedScopes, type PaneScope } from '../../lib/changesScopes';
import { projectForThread } from '../../store/projects';
import { useStore, setPrefs, set as setState } from '../../store/core';

/** The pane requests a pick here wrote, with the project it was made in: it is not a caller's request in another one. */
const pickedIn = new WeakMap<object, string>();

export function useChangesScope(source: ChangesSource, cwd: string, threadId: string | null) {
  const { lastTurn } = source.capabilities;
  const panel = useStore((s) => s.diffPanel);
  // "last turn only" is this Mac's Git-off preference: a source with no Last Turn has nothing to be limited to
  const lastTurnOnly = useStore((s) => s.prefs.changesLastTurnOnly) && lastTurn.on;
  // the project is the chat's (its worktrees share it); a machine's folder, or a folder of no project, is its own
  const project = useStore((s) => {
    const thread = threadId ? s.threads[threadId] : undefined;
    const found = !source.where && thread ? projectForThread(thread, s.savedProjects) : null;
    return found?.id ?? source.key;
  });
  const opening = () => {
    const { prefs } = useStore.getState();
    // a commit asked for belongs to the project it was first shown in: another chat's repository lacks it
    if (panel.scope?.startsWith('commit:') && !pickedIn.has(panel)) pickedIn.set(panel, project);
    const elsewhere = pickedIn.has(panel) && pickedIn.get(panel) !== project;
    return openingScope(
      elsewhere ? {} : panel,
      { changesScope: prefs.changesScope, changesLastTurnOnly: lastTurnOnly },
      prefs.changesScopeByProject?.[project],
      !!threadId,
      lastTurn.on,
    );
  };
  const [scope, setScopeState] = useState<PaneScope>(opening);
  const [gone, setGone] = useState('');

  useEffectOn([panel, threadId, lastTurnOnly, lastTurn.on, project], () => {
    // the remembered scope is read, not subscribed: a pick must not snap the pane back to the caller's scope;
    // "last turn only" is subscribed, so turning it on or off picks the scope again
    const next = opening();
    setScopeState(next);
    // the line about a gone branch speaks of the Branch changes it fell back to
    if (next !== 'branch') setGone('');
  });
  // the pane is shared by the chats: the line is the one chat's and folder's it was said in
  useEffectOn([threadId, project, source.key], () => {
    setGone('');
  });

  const setScope = (next: PaneScope) => {
    setScopeState(next);
    setGone('');
    // one commit is looked at, not chosen: the pane reopens with the scope before it
    if (next.startsWith('commit:')) return;
    const { prefs, diffPanel } = useStore.getState();
    const base = next.startsWith('compare:') ? undefined : (next as 'turn' | 'uncommitted' | 'branch');
    // the request follows the pick (navigation keeps it with the chat); a comparison has no request and is read from what is kept
    const request = {
      ...diffPanel,
      scope: base,
      ...(!base && { turnId: undefined }),
      // a findings walk keeps the pick
      ...(diffPanel.walk && { walk: { ...diffPanel.walk, settled: true } }),
    };
    pickedIn.set(request, project);
    setState({ diffPanel: request });
    setPrefs({
      changesScopeByProject: rememberedScopes(prefs.changesScopeByProject, project, next),
      ...(base && { changesScope: base }),
    });
  };
  /** The compared branch is no longer there: the default scope, and one line that says so. */
  const branchGone = (ref: string) => {
    setScope('branch');
    setGone(`${refName(ref)} is gone. Showing Branch changes.`);
  };
  return { scope, setScope, gone, branchGone, lastTurnOnly };
}
