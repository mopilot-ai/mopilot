export function carryRow(
  permission: string | null | undefined,
  rows: { id: string; permission: string }[],
): { id: string; permission: string; lowered: boolean } | null;
export function loweredNote(permission: string, used: string, label: string): string;
export function cappedNote(permission: string, max: string): string;
export const SHORT: Record<string, string>;
