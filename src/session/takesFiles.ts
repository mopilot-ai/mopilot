// Whether a chat's message box can take files now, asked while files are dragged over its sidebar row.
import type { HarnessFamily } from '../harness/family';
import { currentNativeId, ownerOf } from '../harness/ownership';
import { isTerminalThread } from '../harness/types';
import { get } from '../store/core';
import { DOWN_NOW } from '../store/downNow';
import type { SessionState } from '../store/session/sessionState';

type Box = Pick<SessionState, 'pendingSwitch' | 'approvals'>;
/** What of the chat's session the answer goes by. */
export const boxState = ({ pendingSwitch, approvals }: SessionState): Box => ({ pendingSwitch, approvals });

/** A basic harness's chat without segments is known by its id's prefix alone. */
const BY_PREFIX: Record<string, string> = { acp: 'acp' };

/** A chat with a message box to take them: no card in its place, not an agent's own terminal, and not one whose next message's harness is down. */
export function takesFiles(chatId: string, { pendingSwitch: next, approvals }: Box) {
  const s = get();
  // the cards that stand where the box is (components/thread/TranscriptView.tsx)
  if (s.pending.some((p) => p.threadId === chatId)) return false;
  if (approvals.some((a) => String(a.method).startsWith('sage/'))) return false;
  const segments = s.segments[chatId];
  const current = currentNativeId(segments, chatId);
  if (isTerminalThread(current)) return false;
  const kind = next?.harness ?? segments?.at(-1)?.harness ?? BY_PREFIX[current.split(':')[0]] ?? ownerOf(chatId);
  // a basic harness's kind names its agent ('acp:kimi'): it has no entry of its own
  const down = DOWN_NOW[kind as HarnessFamily] ?? DOWN_NOW.acp;
  return !down(s);
}
