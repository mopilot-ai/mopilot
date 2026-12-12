// Types for shared/quickAnswer.mjs: the waiting approvals the menu bar may answer without opening the chat.

export const QUICK_COMMAND_MAX: number;
export function commandText(command: unknown): string;
export function quickAnswerOf(
  approval: { method: string; params?: unknown },
  card: unknown,
  folder?: import('./lockScreenHold.mjs').Folder,
): { command: string; folder: string; allow: string; deny: string } | null;
