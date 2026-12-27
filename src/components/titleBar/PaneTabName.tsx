// What a side pane tab says beside its icon: its label, a side chat's title, or the field it is renamed in.

import type { PaneTab } from '../../store/state';
import { PaneTabRename } from './PaneTabMenu';
import { SideChatTitle } from './SideChatTitle';

export function PaneTabName({ tab, label, renaming, onRenamed }: { tab: PaneTab; label: string; renaming: boolean; onRenamed(): void }) {
  if (tab.kind === 'chat' && !tab.readOnly) return <SideChatTitle threadId={tab.threadId} />;
  return renaming ? <PaneTabRename tab={tab} onDone={onRenamed} /> : <span>{label}</span>;
}
