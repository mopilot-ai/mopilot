// App actions that need nothing of the keys or the window they come from: one call each, for the dispatcher (appShortcuts.ts).
import { openClone } from '../store/cloneDialog';
import { reopenClosedTab } from '../store/closedPaneTabs';
import { closeFocusedSplit } from '../store/splitView';

export const PLAIN_ACTIONS: Partial<Record<string, () => unknown>> = {
  'clone-repository': () => openClone(),
  'close-split': closeFocusedSplit,
  'reopen-tab': reopenClosedTab,
};
