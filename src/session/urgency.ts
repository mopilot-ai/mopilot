// The most urgent thing a set of chats shows, as a collapsed project heading says it: needs you, then failed, then working, then unread. Reads the same row states as the chat rows (session/chatRowState.ts).
import { nestedTally, type ChatRowState } from './chatRowState';

export type Urgency = 'needs' | 'failed' | 'working' | 'unread';

/** Most urgent first. */
export const URGENCY_ORDER: readonly Urgency[] = ['needs', 'failed', 'working', 'unread'];

const OF = { input: 'needs', failed: 'failed', working: 'working', unread: 'unread' } as const;

/** The most urgent state among the chats' row states, or null when none of them shows one. */
export function mostUrgent(states: readonly ChatRowState[]): Urgency | null {
  const found = new Set<Urgency>();
  for (const state of states) {
    const tally = nestedTally(state);
    if (tally) found.add(OF[tally]);
  }
  return URGENCY_ORDER.find((u) => found.has(u)) ?? null;
}
