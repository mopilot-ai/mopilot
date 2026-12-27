// Whether a chat is compacting now: the one answer its compaction row, its thinking line and the Compact buttons share.
import { useSessionField } from '../../store/session/useSession';

export const useCompacting = (threadId: string) => useSessionField(threadId, (s) => s.compaction === 'active' || !!s.activeTurn?.compact);
