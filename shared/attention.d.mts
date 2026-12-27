// Types of shared/attention.mjs, and of the attention feed's items as the windows get them.

/** `handoff`: a step only the person finishes, a sign-in in a browser tab handed to them; `detail` says which. */
export type AttentionKind = 'approval' | 'question' | 'handoff' | 'failed' | 'finished';

/** One chat in the attention feed. `title` and `detail` may be empty; `machine`: the Host's name for a chat on a machine. */
export interface AttentionItem {
  chatId: string;
  kind: AttentionKind;
  at: number;
  title: string;
  detail: string;
  machine: string | null;
  /** how the Host knows a chat it lists, to open one this Mac does not follow yet */
  host: { machineId: string; chatId: string } | null;
}

export const NEED_KEYS: readonly string[];
export const ASK_METHODS: readonly string[];
export const AWAY_MS: number;
export function needOf(session: unknown): 'approval' | 'question' | null;
export function sortAttention<T extends { kind: string; at: number; chatId: string }>(items: T[]): T[];
