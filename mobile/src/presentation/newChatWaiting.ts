// Why New chat cannot start yet, from the app's own state: the page that waits for the connection says this cause and the one fix that is in reach.
import type { MobileSnapshot } from '../contracts';
import { connectingNow, macLink } from '../macLink';
import { awayLine } from './newChatStatus';

export type WaitingCause =
  | { kind: 'connecting'; line: string }
  | { kind: 'unpaired'; line: string }
  | { kind: 'idle'; line: string; pairId: string }
  | { kind: 'offline'; line: string; pairId: string }
  | { kind: 'error'; line: string; pairId: string }
  | { kind: 'unavailable'; line: string };

/** The real cause New chat is not usable now, or the connection that is still on its way (then the page waits and turns into New chat by itself). */
export function newChatWaiting(state: MobileSnapshot): WaitingCause {
  const pairId = state.selectedPair ?? state.pairs[0]?.pairId ?? null;
  const name = state.pairs.find((p) => p.pairId === pairId)?.name?.trim() || 'your computer';
  if (state.phase === 'online') return { kind: 'unavailable', line: 'Starting a chat is not available on this phone.' };
  if (state.phase === 'loading' || state.phase === 'pairing' || connectingNow(state))
    return { kind: 'connecting', line: 'Connecting to your computer…' };
  if (!pairId) return { kind: 'unpaired', line: 'No computer is paired yet. Pair one to start a chat.' };
  // the app connects the last computer by itself right after it opens: that is still on its way, not "not connected"
  if (state.phase === 'ready' && state.resuming) return { kind: 'connecting', line: 'Connecting to your computer…' };
  if (state.phase === 'ready') return { kind: 'idle', pairId, line: `${name} is paired but not connected.` };
  if (state.phase === 'offline') return { kind: 'offline', pairId, line: awayLine(macLink(state, pairId)) };
  return { kind: 'error', pairId, line: state.error?.trim() || `Could not reach ${name}.` };
}
