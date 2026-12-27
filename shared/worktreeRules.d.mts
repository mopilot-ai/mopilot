// Types of worktreeRules.mjs.
export type WorktreeRules = { merged: boolean; empty: boolean; deletedChat: boolean; unusedDays: number | null };
export type WorktreeRule = 'deletedChat' | 'merged' | 'empty' | 'unused';
export const UNUSED_DAYS: readonly number[];
export const NO_RULES: Readonly<WorktreeRules>;
export function worktreeRules(value: unknown): WorktreeRules;
export function anyRule(rules: WorktreeRules): boolean;
export function rulesInBoth(a: WorktreeRules, b: WorktreeRules): WorktreeRules;
export function ruleReason(rule: WorktreeRule, days: number | null): string;
