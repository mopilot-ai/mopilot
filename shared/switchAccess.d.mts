export type AccessChoice = { id: string; label: string; rowId: string | null; permission: string | null };
export const MAY: Record<'read-only' | 'default' | 'auto-review' | 'full-access', string>;
export type AccessDecision =
  | { kind: 'carry' | 'plan'; id: string | null; permission: string; lowered: boolean; line: string; note: string | null }
  | { kind: 'ask' | 'blocked'; say: string; line: string; choices: AccessChoice[] };
export function accessRank(permission: unknown): number | null;
export function switchAccess(i: {
  from: string | null | undefined;
  rows: { id: string; permission: string }[];
  planId?: string | null;
  landing?: { permission: string | null } | null;
  label: string;
  fromLabel: string;
}): AccessDecision;
export function resolveAccess(
  decision: AccessDecision,
  tapped: string | null | undefined,
): { go: boolean; id: string | null; permission: string | null };
export function autoAccess(
  decision: AccessDecision,
  o?: { keepFull?: boolean },
): { go: boolean; id: string | null; permission: string | null; held: boolean };
export function accessHeldSay(label: string, say: string): string;
export function isAccessHeld(error: unknown): boolean;
export function loweredFullSay(from: string | null | undefined, to: string | null | undefined): string | null;
