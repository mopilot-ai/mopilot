// The app's right-pane lifetime: animate visibility while keeping live browser pages and terminal shells mounted.

import { useLayoutEffect } from 'react';
import { set as setState, useStore } from '../../store/core';
import { sidePaneShown } from '../../store/split';
import { usePresence } from '../ui/Presence';
import { paneExitMs, prefersReducedMotion } from '../../lib/paneMotion';
import { useDocked } from '../../lib/docked';
import { SidePane } from './SidePane';

export function SidePaneSlot({ cwd, threadId }: { cwd: string; threadId: string | null }) {
  const open = useStore((s) => s.diffPanel.open);
  const full = useStore((s) => s.paneFull);
  // docked, the pane is hidden at once, comes back as it was, and its shells and pages go on (heard here, so sidePaneShown is asked again)
  const docked = useDocked();
  const beside = useStore(sidePaneShown);
  const resources = useStore((s) => s.paneTabs.some((tab) => tab.kind === 'browser' || tab.kind === 'terminal'));
  const pane = usePresence(open && beside, docked ? 0 : paneExitMs(full, prefersReducedMotion()));
  useLayoutEffect(() => {
    if (!pane.mounted && full && !docked) setState({ paneFull: false });
  }, [pane.mounted, full, docked]);
  const kept = pane.mounted || resources || (docked && open);
  return kept ? <SidePane cwd={cwd} threadId={threadId} leaving={pane.leaving} hidden={!pane.mounted} /> : null;
}
